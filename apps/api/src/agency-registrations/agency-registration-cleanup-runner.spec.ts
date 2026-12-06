import type { AgencyRegistrationNoticesService } from './agency-registration-notices.service.js';
import {
  AgencyRegistrationCleanupRunner,
  REGISTRATION_CLEANUP_TICK_MS,
} from './agency-registration-cleanup-runner.js';

function setup() {
  const purge = vi.fn().mockResolvedValue(0);
  const runner = new AgencyRegistrationCleanupRunner({
    purgeUnconfirmed: purge,
  } as unknown as AgencyRegistrationNoticesService);
  const error = vi
    .spyOn(
      (runner as unknown as { logger: { error: () => void } }).logger,
      'error',
    )
    .mockImplementation(() => undefined);
  return { runner, purge, error };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('AgencyRegistrationCleanupRunner', () => {
  it('ticks hourly', () => {
    expect(REGISTRATION_CLEANUP_TICK_MS).toBe(3_600_000);
  });

  it('start purges once at once and then every hour', async () => {
    const { runner, purge } = setup();
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(purge).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(REGISTRATION_CLEANUP_TICK_MS);
    expect(purge).toHaveBeenCalledTimes(2);
    runner.onModuleDestroy();
  });

  it('start twice adds no second interval', async () => {
    const { runner, purge } = setup();
    const spy = vi.spyOn(globalThis, 'setInterval');
    runner.start();
    runner.start();
    expect(spy).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(REGISTRATION_CLEANUP_TICK_MS);
    expect(purge).toHaveBeenCalledTimes(2);
    runner.onModuleDestroy();
  });

  it('does not keep the process alive', () => {
    const { runner } = setup();
    const timer = { unref: vi.fn() } as unknown as NodeJS.Timeout;
    vi.spyOn(globalThis, 'setInterval').mockReturnValue(timer);
    runner.start();
    expect(timer.unref).toHaveBeenCalledTimes(1);
  });

  it('logs the error class of a failed purge and keeps ticking', async () => {
    const { runner, purge, error } = setup();
    purge.mockRejectedValueOnce(new TypeError('secret detail'));
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(error).toHaveBeenCalledWith(
      'Registration cleanup failed: TypeError',
    );
    await vi.advanceTimersByTimeAsync(REGISTRATION_CLEANUP_TICK_MS);
    expect(purge).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledTimes(1);
    runner.onModuleDestroy();
  });

  it('says "unknown error" for a rejection that is not an Error', async () => {
    const { runner, purge, error } = setup();
    purge.mockRejectedValueOnce('x');
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(error).toHaveBeenCalledWith(
      'Registration cleanup failed: unknown error',
    );
    runner.onModuleDestroy();
  });

  it('onModuleDestroy stops later ticks', async () => {
    const { runner, purge } = setup();
    const clear = vi.spyOn(globalThis, 'clearInterval');
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    runner.onModuleDestroy();
    expect(clear).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2 * REGISTRATION_CLEANUP_TICK_MS);
    expect(purge).toHaveBeenCalledTimes(1);
  });

  it('onModuleDestroy before start is a no-op', () => {
    const { runner } = setup();
    const clear = vi.spyOn(globalThis, 'clearInterval');
    expect(() => runner.onModuleDestroy()).not.toThrow();
    expect(clear).not.toHaveBeenCalled();
  });

  it('start after destroy schedules again', async () => {
    const { runner, purge } = setup();
    const spy = vi.spyOn(globalThis, 'setInterval');
    runner.start();
    runner.onModuleDestroy();
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(purge).toHaveBeenCalledTimes(2);
    runner.onModuleDestroy();
  });
});
