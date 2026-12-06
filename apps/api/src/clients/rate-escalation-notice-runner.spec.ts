import { Logger } from '@nestjs/common';
import {
  RATE_ESCALATION_NOTICE_TICK_MS,
  RateEscalationNoticeRunner,
} from './rate-escalation-notice-runner.js';
import type { RateEscalationNoticesService } from './rate-escalation-notices.service.js';

function setup(
  raiseDue = vi.fn().mockResolvedValue(0),
  raiseAgreementsDue = vi.fn().mockResolvedValue(0),
) {
  const runner = new RateEscalationNoticeRunner({
    raiseDue,
    raiseAgreementsDue,
  } as unknown as RateEscalationNoticesService);
  return { runner, raiseDue, raiseAgreementsDue };
}

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers();
  logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('RateEscalationNoticeRunner', () => {
  it('raises the schedule notices, then the agreement notices, on a tick', async () => {
    const { runner, raiseDue, raiseAgreementsDue } = setup();
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(raiseDue).toHaveBeenCalledTimes(1);
    expect(raiseAgreementsDue).toHaveBeenCalledTimes(1);
    expect(raiseDue.mock.invocationCallOrder[0]).toBeLessThan(
      raiseAgreementsDue.mock.invocationCallOrder[0] ?? 0,
    );
    expect(logged).not.toHaveBeenCalled();
    runner.onModuleDestroy();
  });

  it('a failing schedule job does not stop the agreement job in the same tick', async () => {
    const { runner, raiseAgreementsDue } = setup(
      vi.fn().mockRejectedValue(new Error('x')),
    );
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(raiseAgreementsDue).toHaveBeenCalledTimes(1);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged).toHaveBeenCalledWith(
      'Rate escalation notice tick failed: Error',
    );
    runner.onModuleDestroy();
  });

  it('retries the schedule job on the next tick after it failed', async () => {
    const raiseDue = vi
      .fn()
      .mockRejectedValueOnce(new Error('x'))
      .mockResolvedValue(0);
    const { runner } = setup(raiseDue);
    runner.start();
    await vi.advanceTimersByTimeAsync(RATE_ESCALATION_NOTICE_TICK_MS);
    expect(raiseDue).toHaveBeenCalledTimes(2);
    expect(logged).toHaveBeenCalledTimes(1);
    runner.onModuleDestroy();
  });

  it('logs an agreement job failure by error name only, without rethrowing', async () => {
    const { runner, raiseDue } = setup(
      undefined,
      vi.fn().mockRejectedValue(new TypeError('secret detail')),
    );
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(raiseDue).toHaveBeenCalledTimes(1);
    expect(logged).toHaveBeenCalledWith(
      'Rate escalation notice tick failed: TypeError',
    );
    runner.onModuleDestroy();
  });

  it('logs a rejection that is not an Error as an unknown error', async () => {
    const { runner } = setup(undefined, vi.fn().mockRejectedValue('boom'));
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(logged).toHaveBeenCalledWith(
      'Rate escalation notice tick failed: unknown error',
    );
    runner.onModuleDestroy();
  });

  it('starts one immediate tick and one hourly timer, however often start is called', async () => {
    const { runner, raiseDue } = setup();
    runner.start();
    runner.start();
    expect(raiseDue).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(RATE_ESCALATION_NOTICE_TICK_MS);
    expect(raiseDue).toHaveBeenCalledTimes(2);
    expect(RATE_ESCALATION_NOTICE_TICK_MS).toBe(3_600_000);
    runner.onModuleDestroy();
  });

  it('stops on destroy, a destroy before start is a no-op, and start works again after', async () => {
    const { runner, raiseDue } = setup();
    expect(() => runner.onModuleDestroy()).not.toThrow();
    runner.start();
    runner.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(RATE_ESCALATION_NOTICE_TICK_MS * 3);
    expect(raiseDue).toHaveBeenCalledTimes(1);
    runner.start();
    expect(raiseDue).toHaveBeenCalledTimes(2);
    runner.onModuleDestroy();
  });
});

describe('RateEscalationNoticeRunner more cases (r2-06 round 2)', () => {
  it('logs one line per job when both fail, and the tick still resolves', async () => {
    const { runner, raiseDue, raiseAgreementsDue } = setup(
      vi.fn().mockRejectedValue(new TypeError('a')),
      vi.fn().mockRejectedValue(new RangeError('b')),
    );
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(raiseDue).toHaveBeenCalledTimes(1);
    expect(raiseAgreementsDue).toHaveBeenCalledTimes(1);
    expect(logged).toHaveBeenCalledTimes(2);
    expect(logged).toHaveBeenNthCalledWith(
      1,
      'Rate escalation notice tick failed: TypeError',
    );
    expect(logged).toHaveBeenNthCalledWith(
      2,
      'Rate escalation notice tick failed: RangeError',
    );
    runner.onModuleDestroy();
  });

  it('runs the agreement job after a failing schedule job, in that order', async () => {
    const { runner, raiseDue, raiseAgreementsDue } = setup(
      vi.fn().mockRejectedValue(new TypeError('x')),
    );
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(raiseDue.mock.invocationCallOrder[0]).toBeLessThan(
      raiseAgreementsDue.mock.invocationCallOrder[0] ?? 0,
    );
    expect(logged).toHaveBeenCalledWith(
      'Rate escalation notice tick failed: TypeError',
    );
    runner.onModuleDestroy();
  });

  it('logs a null rejection of the agreement job as an unknown error', async () => {
    const { runner } = setup(undefined, vi.fn().mockRejectedValue(null));
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(logged).toHaveBeenCalledWith(
      'Rate escalation notice tick failed: unknown error',
    );
    runner.onModuleDestroy();
  });

  it('writes no notice after destroy: neither job runs again in three hours', async () => {
    const { runner, raiseDue, raiseAgreementsDue } = setup();
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    runner.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(RATE_ESCALATION_NOTICE_TICK_MS * 3);
    expect(raiseDue).toHaveBeenCalledTimes(1);
    expect(raiseAgreementsDue).toHaveBeenCalledTimes(1);
  });
});
