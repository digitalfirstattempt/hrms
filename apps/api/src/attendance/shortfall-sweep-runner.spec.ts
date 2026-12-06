import { Logger } from '@nestjs/common';
import type { AttendanceService } from './attendance.service.js';
import {
  SHORTFALL_SWEEP_TICK_MS,
  ShortfallSweepRunner,
} from './shortfall-sweep-runner.js';

describe('ShortfallSweepRunner (T-2042)', () => {
  let sweep: ReturnType<typeof vi.fn>;
  let runner: ShortfallSweepRunner;
  let logged: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    sweep = vi.fn().mockResolvedValue(2);
    runner = new ShortfallSweepRunner({
      sweepShortfalls: sweep,
    } as unknown as AttendanceService);
    logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    runner.onModuleDestroy();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('ticks every ten minutes', () => {
    expect(SHORTFALL_SWEEP_TICK_MS).toBe(600_000);
  });

  it('start() sweeps once at once and then on every interval', async () => {
    runner.start();
    expect(sweep).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SHORTFALL_SWEEP_TICK_MS - 1);
    expect(sweep).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sweep).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(SHORTFALL_SWEEP_TICK_MS);
    expect(sweep).toHaveBeenCalledTimes(3);
  });

  it('a second start() does not add a second timer', async () => {
    runner.start();
    runner.start();
    expect(sweep).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SHORTFALL_SWEEP_TICK_MS);
    expect(sweep).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(1);
  });

  it('does not hold the process open (the timer is unref-ed)', () => {
    const timer = { unref: vi.fn() } as unknown as NodeJS.Timeout;
    const spy = vi.spyOn(globalThis, 'setInterval').mockReturnValue(timer);
    runner.start();
    expect(timer.unref).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    // the mocked handle is not a real timer: leave the runner clean for afterEach
    vi.spyOn(globalThis, 'clearInterval').mockImplementation(() => {});
  });

  it('onModuleDestroy stops further ticks and clears the handle', async () => {
    runner.start();
    runner.onModuleDestroy();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(SHORTFALL_SWEEP_TICK_MS * 3);
    expect(sweep).toHaveBeenCalledTimes(1);
  });

  it('onModuleDestroy before start() is a no-op', () => {
    const clear = vi.spyOn(globalThis, 'clearInterval');
    expect(() => runner.onModuleDestroy()).not.toThrow();
    expect(clear).not.toHaveBeenCalled();
  });

  it('start() after a destroy starts a fresh timer', async () => {
    runner.start();
    runner.onModuleDestroy();
    runner.start();
    expect(sweep).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(SHORTFALL_SWEEP_TICK_MS);
    expect(sweep).toHaveBeenCalledTimes(3);
  });

  describe('tick', () => {
    it('returns the number of shortfalls raised and logs nothing', async () => {
      sweep.mockResolvedValue(3);
      await expect(runner.tick()).resolves.toBe(3);
      expect(logged).not.toHaveBeenCalled();
    });

    it('returns 0 when nothing was raised', async () => {
      sweep.mockResolvedValue(0);
      await expect(runner.tick()).resolves.toBe(0);
    });

    it('swallows an error, logs only its name (never the message) and returns 0', async () => {
      sweep.mockRejectedValue(new TypeError('secret detail: user 42'));
      await expect(runner.tick()).resolves.toBe(0);
      expect(logged).toHaveBeenCalledTimes(1);
      expect(logged).toHaveBeenCalledWith(
        'Shortfall sweep tick failed: TypeError',
      );
    });

    it('logs "unknown error" for a rejection that is not an Error', async () => {
      sweep.mockRejectedValue('boom');
      await expect(runner.tick()).resolves.toBe(0);
      expect(logged).toHaveBeenCalledWith(
        'Shortfall sweep tick failed: unknown error',
      );
    });

    it('a failed tick does not stop the next scheduled tick', async () => {
      sweep.mockRejectedValueOnce(new Error('db down')).mockResolvedValue(1);
      runner.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(logged).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(SHORTFALL_SWEEP_TICK_MS);
      expect(sweep).toHaveBeenCalledTimes(2);
      await expect(runner.tick()).resolves.toBe(1);
    });
  });
});
