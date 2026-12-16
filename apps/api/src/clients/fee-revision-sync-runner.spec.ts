import { Logger } from '@nestjs/common';
import {
  FEE_REVISION_SYNC_TICK_MS,
  FeeRevisionSyncRunner,
} from './fee-revision-sync-runner.js';
import type { FeeRevisionsService } from './fee-revisions.service.js';

function setup(syncDue = vi.fn().mockResolvedValue(undefined)) {
  const runner = new FeeRevisionSyncRunner({
    syncDue,
  } as unknown as FeeRevisionsService);
  return { runner, syncDue };
}

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-06T04:30:00Z'));
  logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('FeeRevisionSyncRunner', () => {
  it('runs a full pass on the first tick', () => {
    const { runner, syncDue } = setup();
    runner.start();
    expect(syncDue).toHaveBeenCalledTimes(1);
    expect(syncDue).toHaveBeenCalledWith(new Date('2026-12-06T04:30:00Z'), {
      full: true,
    });
    runner.onModuleDestroy();
  });

  it('runs only the window pass on later ticks of the same India day', async () => {
    const { runner, syncDue } = setup();
    runner.start();
    await vi.advanceTimersByTimeAsync(FEE_REVISION_SYNC_TICK_MS);
    await vi.advanceTimersByTimeAsync(FEE_REVISION_SYNC_TICK_MS);
    expect(syncDue.mock.calls.map((c) => c[1])).toEqual([
      { full: true },
      { full: false },
      { full: false },
    ]);
    runner.onModuleDestroy();
  });

  it('runs a full pass again on the first tick after midnight in India, not UTC', async () => {
    // 23:50 IST on 6 Dec; the next hourly tick is 00:50 IST on 7 Dec (19:20 UTC, still 6 Dec).
    vi.setSystemTime(new Date('2026-12-06T18:20:00Z'));
    const { runner, syncDue } = setup();
    runner.start();
    await vi.advanceTimersByTimeAsync(FEE_REVISION_SYNC_TICK_MS);
    expect(syncDue.mock.calls.map((c) => c[1])).toEqual([
      { full: true },
      { full: true },
    ]);
    runner.onModuleDestroy();
  });

  it('does not run a second full pass inside one India day that crosses UTC midnight', async () => {
    // 05:30 IST (00:00 UTC) is one hour before the 06:30 IST tick: both are 7 Dec in India.
    vi.setSystemTime(new Date('2026-12-06T23:30:00Z'));
    const { runner, syncDue } = setup();
    runner.start();
    await vi.advanceTimersByTimeAsync(FEE_REVISION_SYNC_TICK_MS);
    expect(syncDue.mock.calls.map((c) => c[1])).toEqual([
      { full: true },
      { full: false },
    ]);
    runner.onModuleDestroy();
  });

  it('retries a failed full pass as a full pass and logs only the error name', async () => {
    const syncDue = vi
      .fn()
      .mockRejectedValueOnce(new RangeError('secret detail'))
      .mockResolvedValue(undefined);
    const { runner } = setup(syncDue);
    runner.start();
    await vi.advanceTimersByTimeAsync(FEE_REVISION_SYNC_TICK_MS);
    await vi.advanceTimersByTimeAsync(FEE_REVISION_SYNC_TICK_MS);
    expect(syncDue.mock.calls.map((c) => c[1])).toEqual([
      { full: true },
      { full: true },
      { full: false },
    ]);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged).toHaveBeenCalledWith(
      'Fee revision sync tick failed: RangeError',
    );
    runner.onModuleDestroy();
  });

  it('keeps the day of the last full pass when a later window pass fails', async () => {
    const syncDue = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('x'))
      .mockResolvedValue(undefined);
    const { runner } = setup(syncDue);
    runner.start();
    await vi.advanceTimersByTimeAsync(FEE_REVISION_SYNC_TICK_MS);
    await vi.advanceTimersByTimeAsync(FEE_REVISION_SYNC_TICK_MS);
    expect(syncDue.mock.calls.map((c) => c[1])).toEqual([
      { full: true },
      { full: false },
      { full: false },
    ]);
    runner.onModuleDestroy();
  });

  it('logs a rejection that is not an Error as an unknown error', async () => {
    const { runner } = setup(vi.fn().mockRejectedValue('boom'));
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(logged).toHaveBeenCalledWith(
      'Fee revision sync tick failed: unknown error',
    );
    runner.onModuleDestroy();
  });

  it('starting twice keeps one timer; destroy stops it and a second destroy is a no-op', async () => {
    const { runner, syncDue } = setup();
    runner.start();
    runner.start();
    expect(syncDue).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(FEE_REVISION_SYNC_TICK_MS);
    expect(syncDue).toHaveBeenCalledTimes(2);
    runner.onModuleDestroy();
    runner.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(FEE_REVISION_SYNC_TICK_MS * 3);
    expect(syncDue).toHaveBeenCalledTimes(2);
  });

  it('ticks every hour', () => {
    expect(FEE_REVISION_SYNC_TICK_MS).toBe(3_600_000);
  });
});

describe('FeeRevisionSyncRunner more cases (r2-06 round 2)', () => {
  it('turns the India day at 18:30 UTC: the first tick is a full pass and the tick an hour later, on the next India day, is one too', async () => {
    vi.setSystemTime(new Date('2026-12-05T18:29:59.999Z'));
    const { runner, syncDue } = setup();
    runner.start();
    expect(syncDue).toHaveBeenLastCalledWith(
      new Date('2026-12-05T18:29:59.999Z'),
      { full: true },
    );
    await vi.advanceTimersByTimeAsync(FEE_REVISION_SYNC_TICK_MS);
    expect(syncDue.mock.calls.map((c) => c[1])).toEqual([
      { full: true },
      { full: true },
    ]);
    runner.onModuleDestroy();
  });

  it('stays on one India day at 18:29 UTC and a second tick before 18:30 is only a window pass', async () => {
    vi.setSystemTime(new Date('2026-12-05T17:20:00Z'));
    const { runner, syncDue } = setup();
    runner.start();
    await vi.advanceTimersByTimeAsync(FEE_REVISION_SYNC_TICK_MS);
    // 18:20 UTC is 23:50 IST on 5 Dec: still the same India day.
    expect(syncDue.mock.calls.map((c) => c[1])).toEqual([
      { full: true },
      { full: false },
    ]);
    runner.onModuleDestroy();
  });

  it('keeps the day of the last good full pass when a window pass fails, so the next tick stays a window pass', async () => {
    const syncDue = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('x'))
      .mockResolvedValue(undefined);
    const { runner } = setup(syncDue);
    runner.start();
    await vi.advanceTimersByTimeAsync(FEE_REVISION_SYNC_TICK_MS * 2);
    expect(syncDue.mock.calls.map((c) => c[1].full)).toEqual([
      true,
      false,
      false,
    ]);
    expect(logged).toHaveBeenCalledTimes(1);
    runner.onModuleDestroy();
  });

  it('does not leak the message of a failure, only its name', async () => {
    class DbDown extends Error {
      constructor() {
        super('password=hunter2 host=db');
        this.name = 'DbDown';
      }
    }
    const { runner } = setup(vi.fn().mockRejectedValue(new DbDown()));
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(logged).toHaveBeenCalledWith(
      'Fee revision sync tick failed: DbDown',
    );
    runner.onModuleDestroy();
  });

  it('skips a tick while the previous one still runs, and runs again once it ends', async () => {
    let release: () => void = () => {};
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { runner, syncDue } = setup(
      vi.fn().mockReturnValueOnce(slow).mockResolvedValue(undefined),
    );
    runner.start();
    await vi.advanceTimersByTimeAsync(FEE_REVISION_SYNC_TICK_MS * 2);
    expect(syncDue).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(FEE_REVISION_SYNC_TICK_MS);
    expect(syncDue).toHaveBeenCalledTimes(2);
    expect(logged).not.toHaveBeenCalled();
    runner.onModuleDestroy();
  });

  it('a failed tick frees the guard', async () => {
    const { runner, syncDue } = setup(
      vi
        .fn()
        .mockRejectedValueOnce(new Error('x'))
        .mockResolvedValue(undefined),
    );
    runner.start();
    await vi.advanceTimersByTimeAsync(FEE_REVISION_SYNC_TICK_MS);
    expect(syncDue).toHaveBeenCalledTimes(2);
    runner.onModuleDestroy();
  });
});
