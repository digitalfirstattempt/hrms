import { Logger } from '@nestjs/common';
import {
  COVER_TICK_MS,
  RequirementCoverRunner,
} from './requirement-cover-runner.js';
import type { RequirementCoversService } from './requirement-covers.service.js';

describe('RequirementCoverRunner', () => {
  const processDue = vi.fn();
  let runner: RequirementCoverRunner;
  let errorLog: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    processDue.mockReset();
    processDue.mockResolvedValue(undefined);
    errorLog = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    runner = new RequirementCoverRunner({
      processDue,
    } as unknown as RequirementCoversService);
  });

  afterEach(() => {
    runner.onModuleDestroy();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('ticks now and then every ten minutes', async () => {
    runner.start();
    expect(processDue).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(COVER_TICK_MS - 1);
    expect(processDue).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(processDue).toHaveBeenCalledTimes(2);
    expect(COVER_TICK_MS).toBe(600_000);
  });

  it('unrefs the timer so it never holds the process open', () => {
    const unref = vi.fn();
    const setIntervalSpy = vi
      .spyOn(globalThis, 'setInterval')
      .mockReturnValue({ unref } as unknown as NodeJS.Timeout);
    runner.start();
    expect(unref).toHaveBeenCalledTimes(1);
    setIntervalSpy.mockRestore();
    // the mocked timer is cleared by afterEach through clearInterval on a fake object
    runner.onModuleDestroy();
  });

  it('is a no-op on a second start', () => {
    const spy = vi.spyOn(globalThis, 'setInterval');
    runner.start();
    runner.start();
    expect(processDue).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('stops on destroy and starts again afterwards', async () => {
    runner.start();
    runner.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(COVER_TICK_MS * 2);
    expect(processDue).toHaveBeenCalledTimes(1);
    runner.start();
    expect(processDue).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(COVER_TICK_MS);
    expect(processDue).toHaveBeenCalledTimes(3);
  });

  it('does nothing and does not throw when destroyed before start', () => {
    const spy = vi.spyOn(globalThis, 'clearInterval');
    expect(() => runner.onModuleDestroy()).not.toThrow();
    expect(spy).not.toHaveBeenCalled();
  });

  it('logs a failed tick by error name only and keeps ticking', async () => {
    processDue.mockRejectedValueOnce(new TypeError('secret query args'));
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(errorLog).toHaveBeenCalledTimes(1);
    const text = String(errorLog.mock.calls[0]?.[0]);
    expect(text).toBe('Requirement cover tick failed: TypeError');
    expect(text).not.toContain('secret query args');
    await vi.advanceTimersByTimeAsync(COVER_TICK_MS);
    expect(processDue).toHaveBeenCalledTimes(2);
  });

  it('logs unknown error for a non-Error rejection', async () => {
    processDue.mockRejectedValueOnce('boom');
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(errorLog).toHaveBeenCalledWith(
      'Requirement cover tick failed: unknown error',
    );
  });
});
