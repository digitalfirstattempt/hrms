import { Logger } from '@nestjs/common';
import { COVER_TICK_MS } from '../requirements/requirement-cover-runner.js';
import { ClientCoverRunner } from './client-cover-runner.js';
import type { ClientCoversService } from './client-covers.service.js';

function setup(processDue = vi.fn().mockResolvedValue(undefined)) {
  const runner = new ClientCoverRunner({
    processDue,
  } as unknown as ClientCoversService);
  return { runner, processDue };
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

describe('ClientCoverRunner', () => {
  it('runs one tick at start and one on every interval', async () => {
    const { runner, processDue } = setup();
    runner.start();
    expect(processDue).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(COVER_TICK_MS);
    expect(processDue).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(COVER_TICK_MS);
    expect(processDue).toHaveBeenCalledTimes(3);
    runner.onModuleDestroy();
  });

  it('keeps the process free to exit: the timer is unref-ed', () => {
    const unref = vi.fn();
    const spy = vi
      .spyOn(globalThis, 'setInterval')
      .mockReturnValue({ unref } as unknown as NodeJS.Timeout);
    const { runner } = setup();
    runner.start();
    expect(spy).toHaveBeenCalledWith(expect.any(Function), COVER_TICK_MS);
    expect(unref).toHaveBeenCalledTimes(1);
  });

  it('starting twice keeps a single timer and one immediate tick', async () => {
    const { runner, processDue } = setup();
    runner.start();
    runner.start();
    expect(processDue).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(COVER_TICK_MS);
    expect(processDue).toHaveBeenCalledTimes(2);
    runner.onModuleDestroy();
  });

  it('stops ticking on destroy and can be started again', async () => {
    const { runner, processDue } = setup();
    runner.start();
    runner.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(COVER_TICK_MS * 3);
    expect(processDue).toHaveBeenCalledTimes(1);
    runner.start();
    expect(processDue).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(COVER_TICK_MS);
    expect(processDue).toHaveBeenCalledTimes(3);
    runner.onModuleDestroy();
  });

  it('destroy before start is a no-op', () => {
    const clear = vi.spyOn(globalThis, 'clearInterval');
    const { runner } = setup();
    expect(() => runner.onModuleDestroy()).not.toThrow();
    expect(clear).not.toHaveBeenCalled();
  });

  it('logs a failed tick by error name only and keeps ticking', async () => {
    const processDue = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('secret detail'))
      .mockResolvedValue(undefined);
    const { runner } = setup(processDue);
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged).toHaveBeenCalledWith('Client cover tick failed: TypeError');
    await vi.advanceTimersByTimeAsync(COVER_TICK_MS);
    expect(processDue).toHaveBeenCalledTimes(2);
    expect(logged).toHaveBeenCalledTimes(1);
    runner.onModuleDestroy();
  });

  it('logs a rejection that is not an Error as an unknown error', async () => {
    const { runner } = setup(vi.fn().mockRejectedValue('boom'));
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(logged).toHaveBeenCalledWith(
      'Client cover tick failed: unknown error',
    );
    runner.onModuleDestroy();
  });

  it('logs nothing when the tick succeeds', async () => {
    const { runner } = setup();
    runner.start();
    await vi.advanceTimersByTimeAsync(COVER_TICK_MS);
    expect(logged).not.toHaveBeenCalled();
    runner.onModuleDestroy();
  });
});

describe('ClientCoverRunner more cases (r2-06 round 2)', () => {
  it('logs only the error name of a database error, never its message', async () => {
    class PrismaClientKnownRequestError extends Error {
      constructor(message: string) {
        super(message);
        this.name = 'PrismaClientKnownRequestError';
      }
    }
    const { runner } = setup(
      vi
        .fn()
        .mockRejectedValue(
          new PrismaClientKnownRequestError('SELECT * FROM "clients" failed'),
        ),
    );
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged).toHaveBeenCalledWith(
      'Client cover tick failed: PrismaClientKnownRequestError',
    );
    runner.onModuleDestroy();
  });

  it('logs a null rejection as an unknown error', async () => {
    const { runner } = setup(vi.fn().mockRejectedValue(null));
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(logged).toHaveBeenCalledWith(
      'Client cover tick failed: unknown error',
    );
    runner.onModuleDestroy();
  });

  it('runs no tick after destroy even when the interval was about to fire', async () => {
    const { runner, processDue } = setup();
    runner.start();
    await vi.advanceTimersByTimeAsync(COVER_TICK_MS - 1);
    runner.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(COVER_TICK_MS * 2);
    expect(processDue).toHaveBeenCalledTimes(1);
  });

  it('skips a tick while the previous one still runs, and runs again once it ends', async () => {
    let release: () => void = () => {};
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    const processDue = vi
      .fn()
      .mockReturnValueOnce(slow)
      .mockResolvedValue(undefined);
    const { runner } = setup(processDue);
    runner.start();
    await vi.advanceTimersByTimeAsync(COVER_TICK_MS * 2);
    expect(processDue).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(COVER_TICK_MS);
    expect(processDue).toHaveBeenCalledTimes(2);
    runner.onModuleDestroy();
  });

  it('a failed tick frees the guard', async () => {
    const processDue = vi
      .fn()
      .mockRejectedValueOnce(new Error('x'))
      .mockResolvedValue(undefined);
    const { runner } = setup(processDue);
    runner.start();
    await vi.advanceTimersByTimeAsync(COVER_TICK_MS);
    expect(processDue).toHaveBeenCalledTimes(2);
    runner.onModuleDestroy();
  });
});
