import type { ExecutionContext } from '@nestjs/common';
import type { IntakeThrottle } from '../client-onboarding/intake-throttle.js';
import { TooManyIntakeRequestsException } from '../client-onboarding/intake-throttle.js';
import { JobApplyThrottleGuard } from './job-apply-throttle.guard.js';

function setup(opts: {
  method: string;
  multipart?: boolean;
  ip?: string | undefined;
  hit?: () => void;
}) {
  const hitJob = vi.fn(opts.hit ?? (() => undefined));
  const setHeader = vi.fn();
  const req = {
    method: opts.method,
    ip: opts.ip,
    is: vi.fn((type: string) =>
      type === 'multipart/form-data' && opts.multipart ? type : false,
    ),
  };
  const context = {
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => ({ setHeader }),
    }),
  } as unknown as ExecutionContext;
  const guard = new JobApplyThrottleGuard({
    hitJob,
  } as unknown as IntakeThrottle);
  return { guard, context, hitJob, setHeader };
}

describe('JobApplyThrottleGuard', () => {
  it('counts a GET as a plain page request and allows it', () => {
    const { guard, context, hitJob, setHeader } = setup({
      method: 'GET',
      ip: '10.0.0.1',
    });
    expect(guard.canActivate(context)).toBe(true);
    expect(hitJob).toHaveBeenCalledTimes(1);
    expect(hitJob).toHaveBeenCalledWith('10.0.0.1', 'request');
    expect(setHeader).not.toHaveBeenCalled();
  });

  it('counts a multipart POST as an upload', () => {
    const { guard, context, hitJob } = setup({
      method: 'POST',
      multipart: true,
      ip: '10.0.0.2',
    });
    expect(guard.canActivate(context)).toBe(true);
    expect(hitJob).toHaveBeenCalledWith('10.0.0.2', 'upload');
  });

  it('counts a JSON or urlencoded POST as a submit', () => {
    const { guard, context, hitJob } = setup({
      method: 'POST',
      multipart: false,
      ip: '10.0.0.3',
    });
    expect(guard.canActivate(context)).toBe(true);
    expect(hitJob).toHaveBeenCalledWith('10.0.0.3', 'submit');
  });

  it.each(['PUT', 'PATCH', 'DELETE'])(
    'counts a %s as a plain request, never a submit',
    (method) => {
      const { guard, context, hitJob } = setup({
        method,
        multipart: true,
        ip: '10.0.0.4',
      });
      guard.canActivate(context);
      expect(hitJob).toHaveBeenCalledWith('10.0.0.4', 'request');
    },
  );

  it('counts a request with no address under the empty key', () => {
    const { guard, context, hitJob } = setup({ method: 'GET', ip: undefined });
    guard.canActivate(context);
    expect(hitJob).toHaveBeenCalledWith('', 'request');
  });

  it('sets Retry-After from the refusal and rethrows the same exception', () => {
    const refusal = new TooManyIntakeRequestsException(42);
    const { guard, context, setHeader } = setup({
      method: 'GET',
      ip: '10.0.0.5',
      hit: () => {
        throw refusal;
      },
    });
    expect(() => guard.canActivate(context)).toThrow(refusal);
    expect(setHeader).toHaveBeenCalledWith('Retry-After', '42');
  });

  it('sends a Retry-After of 0 as the string "0"', () => {
    const { guard, context, setHeader } = setup({
      method: 'GET',
      hit: () => {
        throw new TooManyIntakeRequestsException(0);
      },
    });
    expect(() => guard.canActivate(context)).toThrow(
      TooManyIntakeRequestsException,
    );
    expect(setHeader).toHaveBeenCalledWith('Retry-After', '0');
  });

  it('rethrows any other error without a Retry-After header', () => {
    const boom = new Error('boom');
    const { guard, context, setHeader } = setup({
      method: 'GET',
      hit: () => {
        throw boom;
      },
    });
    expect(() => guard.canActivate(context)).toThrow(boom);
    expect(setHeader).not.toHaveBeenCalled();
  });
});
