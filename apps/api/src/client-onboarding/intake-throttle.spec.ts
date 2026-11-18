import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Clock } from '../auth/login-throttle.js';
import {
  INTAKE_HOUR_MS,
  INTAKE_MAX_KEYS,
  INTAKE_REQUESTS_PER_IP,
  INTAKE_SUBMITS_PER_IP,
  INTAKE_UPLOADS_PER_IP,
  INTAKE_WINDOW_MS,
  IntakeThrottle,
  JOB_SUBMITS_PER_IP,
  JOB_UPLOADS_PER_IP,
  intakeClientKey,
  intakeSubmitsPerIp,
  TooManyIntakeRequestsException,
} from './intake-throttle.js';
import { IntakeThrottleGuard } from './intake-throttle.guard.js';

const configWith = (value: string | undefined) =>
  ({
    getOrThrow: () => {
      if (value === undefined) throw new Error('missing');
      return value;
    },
  }) as unknown as ConfigService;

function setup(submits = String(INTAKE_SUBMITS_PER_IP)) {
  let now = 1_000_000;
  const clock = { now: () => now } as Clock;
  return {
    throttle: new IntakeThrottle(clock, configWith(submits)),
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('IntakeThrottle', () => {
  it('reads the submission cap from the environment (T-1475)', () => {
    const { throttle } = setup('7');
    for (let i = 0; i < 7; i++) throttle.hit('a', 'submit');
    expect(() => throttle.hit('a', 'submit')).toThrow(
      TooManyIntakeRequestsException,
    );
    expect(intakeSubmitsPerIp(configWith('5'))).toBe(5);
    for (const bad of ['0', '-1', 'x', '2.5', '']) {
      expect(() => intakeSubmitsPerIp(configWith(bad))).toThrow();
    }
    expect(() => intakeSubmitsPerIp(configWith(undefined))).toThrow();
  });

  it('allows the request limit, then refuses with the wait', () => {
    const { throttle, advance } = setup();
    for (let i = 0; i < INTAKE_REQUESTS_PER_IP; i++) throttle.hit('1.1.1.1');
    advance(60_000);
    let error: unknown;
    try {
      throttle.hit('1.1.1.1');
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(TooManyIntakeRequestsException);
    expect((error as TooManyIntakeRequestsException).retryAfterSeconds).toBe(
      (INTAKE_WINDOW_MS - 60_000) / 1000,
    );
    // Another address is unaffected, and the window reopens.
    throttle.hit('2.2.2.2');
    advance(INTAKE_WINDOW_MS);
    throttle.hit('1.1.1.1');
  });

  it('caps submissions and uploads on their own hourly counts', () => {
    const { throttle } = setup();
    for (let i = 0; i < INTAKE_SUBMITS_PER_IP; i++) throttle.hit('a', 'submit');
    expect(() => throttle.hit('a', 'submit')).toThrow(
      TooManyIntakeRequestsException,
    );
    // The form's cap does not close uploads or reads.
    throttle.hit('a', 'upload');
    throttle.hit('a');
    const other = setup().throttle;
    for (let i = 0; i < INTAKE_UPLOADS_PER_IP; i++) other.hit('b', 'upload');
    expect(() => other.hit('b', 'upload')).toThrow(
      TooManyIntakeRequestsException,
    );
  });

  it('words the wait in minutes', () => {
    const e = new TooManyIntakeRequestsException(30);
    expect(JSON.stringify(e.getResponse())).toContain('1 minute');
    expect(
      JSON.stringify(new TooManyIntakeRequestsException(300).getResponse()),
    ).toContain('5 minutes');
  });

  it('counts an IPv6 client by its /64, and IPv4 (also mapped) as it is', () => {
    expect(intakeClientKey('2001:db8:1:2:aaaa::1')).toBe(
      intakeClientKey('2001:DB8:1:2:bbbb:cccc:dddd:eeee'),
    );
    expect(intakeClientKey('2001:db8:1:2::1')).not.toBe(
      intakeClientKey('2001:db8:1:3::1'),
    );
    expect(intakeClientKey('::ffff:10.1.2.3')).toBe('10.1.2.3');
    expect(intakeClientKey('10.1.2.3')).toBe('10.1.2.3');
    expect(intakeClientKey('fe80::1%en0')).toBe(intakeClientKey('fe80::2'));
    expect(intakeClientKey('::1')).toBe('0000:0000:0000:0000::/64');
    for (const odd of ['', 'nope', '1::2::3', '1:2:3:4:5:6:7', 'g::1']) {
      expect(intakeClientKey(odd)).toBe(odd);
    }
    const { throttle } = setup();
    for (let i = 0; i < INTAKE_REQUESTS_PER_IP; i++) {
      throttle.hit(`2001:db8:1:2::${i.toString(16)}`);
    }
    expect(() => throttle.hit('2001:db8:1:2:ffff::9')).toThrow(
      TooManyIntakeRequestsException,
    );
    throttle.hit('2001:db8:1:3::1');
  });

  it('refuses new clients when full of live windows, keeping live counters', () => {
    const { throttle, advance } = setup();
    const windows = (throttle as unknown as { windows: Map<string, unknown> })
      .windows;
    throttle.hit('victim');
    for (let i = 1; i < INTAKE_MAX_KEYS; i++) throttle.hit(`ip-${i}`);
    expect(windows.size).toBe(INTAKE_MAX_KEYS);
    let error: unknown;
    try {
      throttle.hit('newcomer');
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(TooManyIntakeRequestsException);
    expect((error as TooManyIntakeRequestsException).retryAfterSeconds).toBe(
      INTAKE_WINDOW_MS / 1000,
    );
    expect(windows.size).toBe(INTAKE_MAX_KEYS);
    // The victim's counter survived and still counts.
    for (let i = 1; i < INTAKE_REQUESTS_PER_IP; i++) throttle.hit('victim');
    expect(() => throttle.hit('victim')).toThrow(
      TooManyIntakeRequestsException,
    );
    // Once the windows end, new clients are admitted again.
    advance(INTAKE_WINDOW_MS);
    throttle.hit('newcomer');
    expect(windows.size).toBe(1);
  });

  it('forgets old windows of every kind', () => {
    const { throttle, advance } = setup();
    const windows = (throttle as unknown as { windows: Map<string, unknown> })
      .windows;
    throttle.hit('a', 'submit');
    advance(INTAKE_HOUR_MS + 1);
    throttle.hit('fresh');
    expect(windows.size).toBe(1);
  });
});

describe('IntakeThrottleGuard', () => {
  function context(method: string, path: string) {
    const headers: Record<string, string> = {};
    const req = { method, path, ip: '9.9.9.9' };
    const res = { setHeader: (k: string, v: string) => (headers[k] = v) };
    return {
      headers,
      ctx: {
        switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
      } as unknown as ExecutionContext,
    };
  }

  it('counts a GET, a form post and an upload as their own kinds', () => {
    const throttle = { hit: vi.fn() } as unknown as IntakeThrottle;
    const guard = new IntakeThrottleGuard(throttle);
    expect(guard.canActivate(context('GET', '/x/public/t').ctx)).toBe(true);
    guard.canActivate(context('POST', '/x/public/t').ctx);
    guard.canActivate(context('POST', '/x/public/t/documents').ctx);
    expect((throttle.hit as ReturnType<typeof vi.fn>).mock.calls).toEqual([
      ['9.9.9.9', 'request'],
      ['9.9.9.9', 'submit'],
      ['9.9.9.9', 'upload'],
    ]);
  });

  it('sets Retry-After on a refusal and rethrows other errors', () => {
    const refuse = {
      hit: () => {
        throw new TooManyIntakeRequestsException(42);
      },
    } as unknown as IntakeThrottle;
    const { ctx, headers } = context('GET', '/x');
    expect(() => new IntakeThrottleGuard(refuse).canActivate(ctx)).toThrow(
      TooManyIntakeRequestsException,
    );
    expect(headers['Retry-After']).toBe('42');
    const broken = {
      hit: () => {
        throw new Error('boom');
      },
    } as unknown as IntakeThrottle;
    expect(() =>
      new IntakeThrottleGuard(broken).canActivate(context('GET', '/x').ctx),
    ).toThrow('boom');
  });
});

describe('IntakeThrottle.hitJob (T-1712, a shared office address)', () => {
  it('lets far more forms through from one address than the client intake, then refuses', () => {
    const { throttle, advance } = setup();
    for (let i = 0; i < JOB_SUBMITS_PER_IP; i++) {
      throttle.hitJob('10.0.0.1', 'submit');
      // Spread over the hour so the 15-minute request window never trips first.
      advance(Math.floor(INTAKE_HOUR_MS / (JOB_SUBMITS_PER_IP + 1)));
    }
    expect(() => throttle.hitJob('10.0.0.1', 'submit')).toThrow(
      TooManyIntakeRequestsException,
    );
    // The client intake keeps its own counters.
    expect(() => throttle.hit('10.0.0.1', 'submit')).not.toThrow();
  });

  it('caps forms with a resume on their own counter', () => {
    const { throttle } = setup();
    for (let i = 0; i < JOB_UPLOADS_PER_IP; i++) {
      throttle.hitJob('10.0.0.2', 'upload');
    }
    expect(() => throttle.hitJob('10.0.0.2', 'upload')).toThrow(
      TooManyIntakeRequestsException,
    );
    expect(() => throttle.hitJob('10.0.0.2', 'submit')).not.toThrow();
  });
});
