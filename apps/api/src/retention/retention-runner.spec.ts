import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RETENTION_TICK_MS, RetentionRunner } from './retention-runner.js';
import type { RetentionService } from './retention.service.js';

describe('RetentionRunner', () => {
  let purge: ReturnType<typeof vi.fn>;
  let runner: RetentionRunner;
  let logError: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    purge = vi.fn().mockResolvedValue([]);
    runner = new RetentionRunner({ purge } as unknown as RetentionService);
    logError = vi.fn();
    (runner as unknown as { logger: { error: unknown } }).logger.error =
      logError;
  });

  afterEach(() => {
    runner.onModuleDestroy();
    vi.useRealTimers();
  });

  it('start() purges once at once and then every hour', async () => {
    const spy = vi.spyOn(globalThis, 'setInterval');
    runner.start();
    expect(purge).toHaveBeenCalledTimes(1);
    expect(purge).toHaveBeenCalledWith('AUTO');
    expect(spy).toHaveBeenCalledWith(expect.any(Function), RETENTION_TICK_MS);
    expect(RETENTION_TICK_MS).toBe(3_600_000);
    await vi.advanceTimersByTimeAsync(RETENTION_TICK_MS);
    expect(purge).toHaveBeenCalledTimes(2);
    expect(purge).toHaveBeenLastCalledWith('AUTO');
    spy.mockRestore();
  });

  it('start() twice schedules one timer', async () => {
    runner.start();
    runner.start();
    await vi.advanceTimersByTimeAsync(RETENTION_TICK_MS);
    expect(purge).toHaveBeenCalledTimes(2);
  });

  it('a failed tick is logged and the next tick still runs', async () => {
    purge.mockRejectedValueOnce(new Error('db'));
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(logError).toHaveBeenCalledWith('Retention tick failed: Error');
    await vi.advanceTimersByTimeAsync(RETENTION_TICK_MS);
    expect(purge).toHaveBeenCalledTimes(2);
  });

  it('a non-Error rejection logs the generic text', async () => {
    purge.mockRejectedValueOnce('boom');
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(logError).toHaveBeenCalledWith(
      'Retention tick failed: unknown error',
    );
  });

  it('onModuleDestroy is safe before start', () => {
    expect(() => runner.onModuleDestroy()).not.toThrow();
    expect(purge).not.toHaveBeenCalled();
  });

  it('onModuleDestroy stops the timer, and start works again after it', async () => {
    runner.start();
    runner.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(RETENTION_TICK_MS * 2);
    expect(purge).toHaveBeenCalledTimes(1);
    runner.start();
    expect(purge).toHaveBeenCalledTimes(2);
  });

  it('unrefs the timer so it never keeps the process alive', () => {
    const unref = vi.fn();
    const spy = vi
      .spyOn(globalThis, 'setInterval')
      .mockReturnValue({ unref } as unknown as NodeJS.Timeout);
    runner.start();
    expect(unref).toHaveBeenCalledOnce();
    spy.mockRestore();
  });

  it('onModuleDestroy during an in-flight tick lets the tick finish and stops the next ones', async () => {
    let finish: (value: unknown[]) => void = () => undefined;
    purge.mockReturnValueOnce(
      new Promise<unknown[]>((resolve) => {
        finish = resolve;
      }),
    );
    runner.start();
    expect(purge).toHaveBeenCalledTimes(1);
    expect(() => runner.onModuleDestroy()).not.toThrow();
    await vi.advanceTimersByTimeAsync(RETENTION_TICK_MS * 2);
    expect(purge).toHaveBeenCalledTimes(1);
    finish([]);
    await vi.advanceTimersByTimeAsync(0);
    expect(logError).not.toHaveBeenCalled();
    expect(purge).toHaveBeenCalledTimes(1);
  });

  it('a string rejection on the first tick is logged and the second tick runs', async () => {
    purge.mockRejectedValueOnce('boom');
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(logError).toHaveBeenCalledTimes(1);
    expect(logError).toHaveBeenCalledWith(
      'Retention tick failed: unknown error',
    );
    await vi.advanceTimersByTimeAsync(RETENTION_TICK_MS);
    expect(purge).toHaveBeenCalledTimes(2);
    expect(purge).toHaveBeenLastCalledWith('AUTO');
    expect(logError).toHaveBeenCalledTimes(1);
  });

  it('skips a tick while the previous purge still runs, and runs again once it ends', async () => {
    let release: () => void = () => {};
    const slow = new Promise<[]>((resolve) => {
      release = () => resolve([]);
    });
    purge.mockReturnValueOnce(slow);
    runner.start();
    await vi.advanceTimersByTimeAsync(RETENTION_TICK_MS * 2);
    expect(purge).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(RETENTION_TICK_MS);
    expect(purge).toHaveBeenCalledTimes(2);
  });

  it('a failed purge frees the guard', async () => {
    purge.mockRejectedValueOnce(new Error('x'));
    runner.start();
    await vi.advanceTimersByTimeAsync(RETENTION_TICK_MS);
    expect(purge).toHaveBeenCalledTimes(2);
  });
});
