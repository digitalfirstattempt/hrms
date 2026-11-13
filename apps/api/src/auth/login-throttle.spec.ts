import { HttpStatus } from '@nestjs/common';
import {
  Clock,
  FAILURE_WINDOW_MS,
  LoginThrottle,
  MAX_FAILURES_PER_EMAIL,
  MAX_FAILURES_PER_IP,
  MAX_TRACKED_KEYS,
  TooManyLoginAttemptsException,
} from './login-throttle.js';

const EMAIL = 'deepa@example.com';
const IP = '203.0.113.7';

/** The 429 `assertAllowed` throws, or undefined when it lets the sign-in through. */
function lockOf(
  throttle: LoginThrottle,
  email: string,
  ip: string,
): TooManyLoginAttemptsException | undefined {
  try {
    throttle.assertAllowed(email, ip);
    return undefined;
  } catch (err) {
    if (err instanceof TooManyLoginAttemptsException) return err;
    throw err;
  }
}

describe('LoginThrottle', () => {
  let now: number;
  let throttle: LoginThrottle;

  function fail(times: number, email = EMAIL, ip = IP) {
    for (let i = 0; i < times; i++) throttle.recordFailure(email, ip);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-09T10:00:00Z'));
    now = Date.now();
    throttle = new LoginThrottle(new Clock());
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('allows an email until it reaches the failure limit', () => {
    fail(MAX_FAILURES_PER_EMAIL - 1);
    expect(lockOf(throttle, EMAIL, IP)).toBeUndefined();

    fail(1);
    const lock = lockOf(throttle, EMAIL, IP);
    expect(lock?.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(lock?.retryAfterSeconds).toBe(FAILURE_WINDOW_MS / 1000);
    expect(lock?.getResponse()).toEqual({
      message: 'Too many failed sign-in attempts. Try again in 15 minutes.',
      error: 'Too Many Requests',
      statusCode: 429,
    });
  });

  it('locks the email from any IP but leaves other emails alone', () => {
    fail(MAX_FAILURES_PER_EMAIL);
    expect(lockOf(throttle, EMAIL, '198.51.100.1')).toBeDefined();
    expect(
      lockOf(throttle, 'other@example.com', '198.51.100.1'),
    ).toBeUndefined();
  });

  it('locks an IP after its limit across many emails', () => {
    for (let i = 0; i < MAX_FAILURES_PER_IP - 1; i++) {
      throttle.recordFailure(`deepa+${i}@example.com`, IP);
    }
    expect(lockOf(throttle, 'fresh@example.com', IP)).toBeUndefined();

    throttle.recordFailure('last@example.com', IP);
    expect(lockOf(throttle, 'fresh@example.com', IP)).toBeDefined();
    expect(
      lockOf(throttle, 'fresh@example.com', '198.51.100.1'),
    ).toBeUndefined();
  });

  it('counts down Retry-After and unlocks when the window ends', () => {
    fail(MAX_FAILURES_PER_EMAIL);

    vi.advanceTimersByTime(FAILURE_WINDOW_MS - 61_000);
    const lock = lockOf(throttle, EMAIL, IP);
    expect(lock?.retryAfterSeconds).toBe(61);
    expect(lock?.message).toBe(
      'Too many failed sign-in attempts. Try again in 2 minutes.',
    );

    vi.advanceTimersByTime(60_500);
    expect(lockOf(throttle, EMAIL, IP)?.message).toBe(
      'Too many failed sign-in attempts. Try again in 1 minute.',
    );

    vi.advanceTimersByTime(500);
    expect(lockOf(throttle, EMAIL, IP)).toBeUndefined();
  });

  it('starts a new window after the old one ends', () => {
    fail(MAX_FAILURES_PER_EMAIL - 1);
    vi.advanceTimersByTime(FAILURE_WINDOW_MS);

    fail(MAX_FAILURES_PER_EMAIL - 1);
    expect(lockOf(throttle, EMAIL, IP)).toBeUndefined();
    fail(1);
    expect(lockOf(throttle, EMAIL, IP)?.retryAfterSeconds).toBe(
      FAILURE_WINDOW_MS / 1000,
    );
  });

  it('a success resets the email counter but not the IP counter', () => {
    for (let i = 0; i < MAX_FAILURES_PER_IP - 1; i++) {
      throttle.recordFailure(EMAIL, IP);
    }
    expect(lockOf(throttle, EMAIL, IP)).toBeDefined();

    throttle.recordSuccess(EMAIL);
    expect(lockOf(throttle, EMAIL, '198.51.100.1')).toBeUndefined();

    throttle.recordFailure('other@example.com', IP);
    expect(lockOf(throttle, 'fresh@example.com', IP)).toBeDefined();
  });

  it('drops expired windows when it records a failure', () => {
    fail(1, 'a@example.com', '198.51.100.1');
    fail(1, 'b@example.com', '198.51.100.2');
    expect(throttle.trackedKeys()).toEqual({ emails: 2, ips: 2 });

    vi.advanceTimersByTime(FAILURE_WINDOW_MS);
    fail(1, 'c@example.com', '198.51.100.3');
    expect(throttle.trackedKeys()).toEqual({ emails: 1, ips: 1 });
  });

  it('keeps at most MAX_TRACKED_KEYS keys, dropping the oldest', () => {
    for (let i = 0; i < MAX_TRACKED_KEYS + 5; i++) {
      throttle.recordFailure(`deepa+${i}@example.com`, IP);
    }
    expect(throttle.trackedKeys()).toEqual({
      emails: MAX_TRACKED_KEYS,
      ips: 1,
    });

    // The newest email is still counted; the first one was dropped.
    const newest = `deepa+${MAX_TRACKED_KEYS + 4}@example.com`;
    fail(MAX_FAILURES_PER_EMAIL - 1, newest, '198.51.100.9');
    expect(lockOf(throttle, newest, '198.51.100.9')).toBeDefined();
    fail(MAX_FAILURES_PER_EMAIL - 1, 'deepa+0@example.com', '198.51.100.9');
    expect(
      lockOf(throttle, 'deepa+0@example.com', '198.51.100.8'),
    ).toBeUndefined();
  });

  it('reads time from the clock it is given', () => {
    const clock = { now: () => now };
    const fixed = new LoginThrottle(clock);
    for (let i = 0; i < MAX_FAILURES_PER_EMAIL; i++)
      fixed.recordFailure(EMAIL, IP);
    now += FAILURE_WINDOW_MS;
    expect(lockOf(fixed, EMAIL, IP)).toBeUndefined();
  });

  describe('reserve (T-709)', () => {
    /** The 429 `reserve` throws, or undefined when it lets the sign-in through. */
    function reserveLock(email = EMAIL, ip = IP) {
      try {
        throttle.reserve(email, ip);
        return undefined;
      } catch (err) {
        if (err instanceof TooManyLoginAttemptsException) return err;
        throw err;
      }
    }

    it('counts attempts still in flight against the email limit, then blocks for 1 second', () => {
      for (let i = 0; i < MAX_FAILURES_PER_EMAIL; i++) {
        expect(reserveLock()).toBeUndefined();
      }
      const lock = reserveLock();
      expect(lock?.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect(lock?.retryAfterSeconds).toBe(1);
      // Other emails are not held by it.
      expect(reserveLock('other@example.com', IP)).toBeUndefined();
    });

    it('counts attempts still in flight against the IP limit', () => {
      for (let i = 0; i < MAX_FAILURES_PER_IP; i++) {
        expect(reserveLock(`deepa+${i}@example.com`)).toBeUndefined();
      }
      expect(reserveLock('deepa+new@example.com')?.retryAfterSeconds).toBe(1);
      expect(
        reserveLock('deepa+new@example.com', '198.51.100.1'),
      ).toBeUndefined();
    });

    it('adds recorded failures to the attempts in flight', () => {
      fail(MAX_FAILURES_PER_EMAIL - 2);
      expect(reserveLock()).toBeUndefined();
      expect(reserveLock()).toBeUndefined();
      expect(reserveLock()?.retryAfterSeconds).toBe(1);
    });

    it('keeps the live window as the wait once the failures alone reach the limit', () => {
      fail(MAX_FAILURES_PER_EMAIL);
      expect(reserveLock()?.retryAfterSeconds).toBe(FAILURE_WINDOW_MS / 1000);
    });

    it('fail() frees the slot and records the failure', () => {
      const attempts = Array.from({ length: MAX_FAILURES_PER_EMAIL }, () =>
        throttle.reserve(EMAIL, IP),
      );
      for (const attempt of attempts) attempt.fail();
      const lock = lockOf(throttle, EMAIL, IP);
      expect(lock?.retryAfterSeconds).toBe(FAILURE_WINDOW_MS / 1000);
      // No slot is left held: after the window the email works again.
      now += FAILURE_WINDOW_MS;
      vi.setSystemTime(now);
      for (let i = 0; i < MAX_FAILURES_PER_EMAIL; i++) {
        expect(reserveLock()).toBeUndefined();
      }
    });

    it('succeed() frees the slot, clears the email counter and keeps the IP counter', () => {
      fail(MAX_FAILURES_PER_EMAIL - 1);
      throttle.reserve(EMAIL, IP).succeed();
      for (let i = 0; i < MAX_FAILURES_PER_EMAIL; i++) {
        expect(reserveLock()).toBeUndefined();
      }
      const ipOnly = new LoginThrottle(new Clock());
      for (let i = 0; i < MAX_FAILURES_PER_IP - 1; i++) {
        ipOnly.recordFailure(`deepa+${i}@example.com`, IP);
      }
      ipOnly.reserve('deepa+ok@example.com', IP).succeed();
      expect(() => ipOnly.reserve('deepa+next@example.com', IP)).not.toThrow();
      expect(() => ipOnly.reserve('deepa+last@example.com', IP)).toThrow(
        TooManyLoginAttemptsException,
      );
    });

    it('release() frees the slot, counts nothing and is safe to call twice', () => {
      const attempts = Array.from({ length: MAX_FAILURES_PER_EMAIL }, () =>
        throttle.reserve(EMAIL, IP),
      );
      expect(reserveLock()).toBeDefined();
      attempts[0]?.release();
      attempts[0]?.release();
      expect(reserveLock()).toBeUndefined();
      // The double release did not free a second slot.
      expect(reserveLock()).toBeDefined();
      expect(lockOf(throttle, EMAIL, IP)).toBeUndefined();
    });

    it('ignores fail() or succeed() after the attempt is settled', () => {
      const attempt = throttle.reserve(EMAIL, IP);
      attempt.release();
      attempt.fail();
      attempt.succeed();
      fail(MAX_FAILURES_PER_EMAIL - 1);
      expect(lockOf(throttle, EMAIL, IP)).toBeUndefined();
    });

    it('a blocked attempt reserves nothing and counts nothing', () => {
      for (let i = 0; i < MAX_FAILURES_PER_EMAIL; i++)
        throttle.reserve(EMAIL, IP);
      const before = throttle.trackedKeys();
      expect(reserveLock()).toBeDefined();
      expect(throttle.trackedKeys()).toEqual(before);
      // Only the 5 real reservations were held on the IP: 15 more other-email attempts fit.
      for (let i = 0; i < MAX_FAILURES_PER_IP - MAX_FAILURES_PER_EMAIL; i++) {
        expect(reserveLock(`deepa+${i}@example.com`)).toBeUndefined();
      }
      expect(reserveLock('deepa+x@example.com')).toBeDefined();
    });
  });
});

{
  class FakeClock extends Clock {
    at = 1_000_000;
    override now(): number {
      return this.at;
    }
  }

  describe('Auth: throttle windows', () => {
    it('locks an email after its failures, counts sign-ins in flight, and frees it when the window ends', () => {
      const clock = new FakeClock();
      const throttle = new LoginThrottle(clock);
      const email = 'deepa@example.test';
      for (let i = 0; i < MAX_FAILURES_PER_EMAIL; i += 1) {
        throttle.reserve(email, '10.0.0.1').fail();
      }
      expect(() => throttle.assertAllowed(email, '10.0.0.2')).toThrow(
        TooManyLoginAttemptsException,
      );
      try {
        throttle.reserve(email, '10.0.0.2');
      } catch (error) {
        expect((error as TooManyLoginAttemptsException).retryAfterSeconds).toBe(
          900,
        );
        expect((error as TooManyLoginAttemptsException).message).toContain(
          '15 minutes',
        );
      }
      clock.at += FAILURE_WINDOW_MS - 30_000;
      try {
        throttle.assertAllowed(email, '10.0.0.2');
      } catch (error) {
        expect((error as TooManyLoginAttemptsException).message).toContain(
          '1 minute.',
        );
      }
      clock.at += 31_000;
      expect(() => throttle.assertAllowed(email, '10.0.0.2')).not.toThrow();
      const attempt = throttle.reserve(email, '10.0.0.2');
      attempt.succeed();
      attempt.fail();
      attempt.release();
      // Sign-ins still being checked count as failures to come.
      const open = Array.from({ length: MAX_FAILURES_PER_EMAIL }, (_, i) =>
        throttle.reserve('other@example.test', `10.1.0.${i}`),
      );
      expect(() => throttle.reserve('other@example.test', '10.1.1.1')).toThrow(
        TooManyLoginAttemptsException,
      );
      for (const a of open) a.release();
      expect(() =>
        throttle.reserve('other@example.test', '10.1.1.1'),
      ).not.toThrow();
      // Two in flight on one key: freeing one keeps the other counted.
      const first = throttle.reserve('pair@example.test', '10.2.0.1');
      const second = throttle.reserve('pair@example.test', '10.2.0.2');
      first.release();
      second.fail();
    });

    it('forgets expired windows and drops the oldest when it holds too many keys', () => {
      const clock = new FakeClock();
      const throttle = new LoginThrottle(clock);
      throttle.reserve('old@example.test', '10.3.0.1').fail();
      clock.at += FAILURE_WINDOW_MS + 1;
      throttle.reserve('new@example.test', '10.3.0.2').fail();
      expect(() =>
        throttle.assertAllowed('old@example.test', '10.3.0.1'),
      ).not.toThrow();
      for (let i = 0; i < MAX_TRACKED_KEYS + 5; i += 1) {
        throttle.reserve(`flood${i}@example.test`, `ip-${i}`).fail();
      }
      expect(() =>
        throttle.assertAllowed('flood0@example.test', 'ip-0'),
      ).not.toThrow();
    });
  });
}
