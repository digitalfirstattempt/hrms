import { Logger } from '@nestjs/common';
import { COVER_TICK_MS } from '../requirements/requirement-cover-runner.js';
import { VendorCoverRunner } from './vendor-cover-runner.js';
import type { VendorCoversService } from './vendor-covers.service.js';

// T-2315: starts and ends vendor covers on a ten-minute tick.
describe('VendorCoverRunner', () => {
  const processDue = vi.fn();
  let runner: VendorCoverRunner;
  let logError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    processDue.mockResolvedValue(undefined);
    logError = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    runner = new VendorCoverRunner({
      processDue,
    } as unknown as VendorCoversService);
  });

  afterEach(() => {
    runner.onModuleDestroy();
    logError.mockRestore();
    vi.useRealTimers();
  });

  it('runs one tick at once and then one every ten minutes', async () => {
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(processDue).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(COVER_TICK_MS - 1);
    expect(processDue).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(processDue).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(COVER_TICK_MS);
    expect(processDue).toHaveBeenCalledTimes(3);
  });

  it('a second start does nothing: one interval, one immediate tick', async () => {
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    runner.start();
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(setIntervalSpy).toHaveBeenCalledTimes(1);
    expect(setIntervalSpy).toHaveBeenCalledWith(
      expect.any(Function),
      COVER_TICK_MS,
    );
    expect(processDue).toHaveBeenCalledTimes(1);
    setIntervalSpy.mockRestore();
  });

  it('does not hold the process open (the timer is unref-ed)', () => {
    const unref = vi.fn();
    const setIntervalSpy = vi
      .spyOn(globalThis, 'setInterval')
      .mockReturnValue({ unref } as unknown as NodeJS.Timeout);
    runner.start();
    expect(unref).toHaveBeenCalledTimes(1);
    setIntervalSpy.mockRestore();
  });

  it('onModuleDestroy stops the ticks and allows a later start', async () => {
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    runner.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(COVER_TICK_MS * 3);
    expect(processDue).toHaveBeenCalledTimes(1);
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(processDue).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(COVER_TICK_MS);
    expect(processDue).toHaveBeenCalledTimes(3);
  });

  it('onModuleDestroy before any start clears nothing and does not throw', () => {
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');
    expect(() => runner.onModuleDestroy()).not.toThrow();
    expect(clearIntervalSpy).not.toHaveBeenCalled();
    clearIntervalSpy.mockRestore();
  });

  it('a failing tick is logged by error name only and the next tick still runs', async () => {
    processDue.mockRejectedValueOnce(
      new TypeError('select * from vendors where secret = 1'),
    );
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(logError).toHaveBeenCalledTimes(1);
    expect(logError).toHaveBeenCalledWith(
      'Vendor cover tick failed: TypeError',
    );
    expect(JSON.stringify(logError.mock.calls)).not.toContain('secret');
    await vi.advanceTimersByTimeAsync(COVER_TICK_MS);
    expect(processDue).toHaveBeenCalledTimes(2);
    expect(logError).toHaveBeenCalledTimes(1);
  });

  it('a rejection that is not an Error is logged as an unknown error', async () => {
    processDue.mockRejectedValueOnce('boom');
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(logError).toHaveBeenCalledWith(
      'Vendor cover tick failed: unknown error',
    );
  });

  it('a tick that succeeds logs nothing', async () => {
    runner.start();
    await vi.advanceTimersByTimeAsync(COVER_TICK_MS);
    expect(logError).not.toHaveBeenCalled();
  });
});
