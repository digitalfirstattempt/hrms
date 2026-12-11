import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  REPLACEMENT_NOTICE_TICK_MS,
  ReplacementNoticeRunner,
} from './replacement-notice-runner.js';
import type { DueDateNoticesService } from './due-date-notices.service.js';
import type { IncentiveNoticesService } from './incentive-notices.service.js';
import type { ReplacementNoticesService } from './replacement-notices.service.js';
import type { VendorPayoutNoticesService } from './vendor-payout-notices.service.js';

function runner(
  raiseDue: ReturnType<typeof vi.fn>,
  payoutRaiseDue: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(0),
  incentiveRaiseDue: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(0),
  dueDateRaiseDue: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(0),
) {
  return new ReplacementNoticeRunner(
    { raiseDue } as unknown as ReplacementNoticesService,
    { raiseDue: payoutRaiseDue } as unknown as VendorPayoutNoticesService,
    { raiseDue: incentiveRaiseDue } as unknown as IncentiveNoticesService,
    { raiseDue: dueDateRaiseDue } as unknown as DueDateNoticesService,
  );
}

describe('ReplacementNoticeRunner (T-1719)', () => {
  it('runs raiseDue and returns what it wrote', async () => {
    const raiseDue = vi.fn().mockResolvedValue(3);
    expect(await runner(raiseDue).tick()).toBe(3);
    expect(raiseDue).toHaveBeenCalledTimes(1);
  });

  it('logs a failed run and does not throw, so the next tick tries again', async () => {
    const raiseDue = vi
      .fn()
      .mockRejectedValueOnce(new Error('db down'))
      .mockResolvedValueOnce(1);
    const job = runner(raiseDue);
    expect(await job.tick()).toBe(0);
    expect(await job.tick()).toBe(1);
  });

  it('also runs the vendor payout sweep each tick and adds what it wrote (T-2342)', async () => {
    const payouts = vi.fn().mockResolvedValue(2);
    expect(await runner(vi.fn().mockResolvedValue(3), payouts).tick()).toBe(5);
    expect(payouts).toHaveBeenCalledTimes(1);
  });

  it('runs each sweep in its own try, so one failing never stops the other (T-2342)', async () => {
    const payouts = vi.fn().mockResolvedValue(2);
    expect(
      await runner(vi.fn().mockRejectedValue(new Error('x')), payouts).tick(),
    ).toBe(2);
    expect(payouts).toHaveBeenCalledTimes(1);
    expect(
      await runner(
        vi.fn().mockResolvedValue(3),
        vi.fn().mockRejectedValue(new Error('y')),
      ).tick(),
    ).toBe(3);
  });

  it('also runs the incentive sweep each tick and adds what it wrote (T-2435)', async () => {
    const incentives = vi.fn().mockResolvedValue(4);
    const total = await runner(
      vi.fn().mockResolvedValue(3),
      vi.fn().mockResolvedValue(2),
      incentives,
    ).tick();
    expect(total).toBe(9);
    expect(incentives).toHaveBeenCalledTimes(1);
  });

  it('a rejecting incentive sweep never stops the replacement or payout sweeps, and the reverse (T-2435)', async () => {
    const replacement = vi.fn().mockResolvedValue(3);
    const payouts = vi.fn().mockResolvedValue(2);
    expect(
      await runner(
        replacement,
        payouts,
        vi.fn().mockRejectedValue(new Error('z')),
      ).tick(),
    ).toBe(5);
    expect(replacement).toHaveBeenCalledTimes(1);
    expect(payouts).toHaveBeenCalledTimes(1);

    const incentives = vi.fn().mockResolvedValue(4);
    expect(
      await runner(
        vi.fn().mockRejectedValue(new Error('x')),
        vi.fn().mockRejectedValue(new Error('y')),
        incentives,
      ).tick(),
    ).toBe(4);
    expect(incentives).toHaveBeenCalledTimes(1);
  });

  it('also runs the due-date sweep each tick and adds what it wrote (T-2451)', async () => {
    const dueDates = vi.fn().mockResolvedValue(6);
    const total = await runner(
      vi.fn().mockResolvedValue(3),
      vi.fn().mockResolvedValue(2),
      vi.fn().mockResolvedValue(4),
      dueDates,
    ).tick();
    expect(total).toBe(15);
    expect(dueDates).toHaveBeenCalledTimes(1);
  });

  it('a rejecting due-date sweep never stops the others, and the reverse (T-2451)', async () => {
    const replacement = vi.fn().mockResolvedValue(3);
    expect(
      await runner(
        replacement,
        vi.fn().mockResolvedValue(0),
        vi.fn().mockResolvedValue(0),
        vi.fn().mockRejectedValue(new Error('w')),
      ).tick(),
    ).toBe(3);
    const dueDates = vi.fn().mockResolvedValue(6);
    expect(
      await runner(
        vi.fn().mockRejectedValue(new Error('a')),
        vi.fn().mockRejectedValue(new Error('b')),
        vi.fn().mockRejectedValue(new Error('c')),
        dueDates,
      ).tick(),
    ).toBe(6);
  });

  describe('start()', () => {
    afterEach(() => vi.useRealTimers());

    it('runs at once, then every hour, and a second start adds no second timer', async () => {
      vi.useFakeTimers();
      const raiseDue = vi.fn().mockResolvedValue(0);
      const job = runner(raiseDue);
      job.start();
      job.start();
      expect(raiseDue).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(REPLACEMENT_NOTICE_TICK_MS);
      expect(raiseDue).toHaveBeenCalledTimes(2);
      job.onModuleDestroy();
      await vi.advanceTimersByTimeAsync(REPLACEMENT_NOTICE_TICK_MS * 2);
      expect(raiseDue).toHaveBeenCalledTimes(2);
    });
  });

  it('is started from main.ts', () => {
    const main = readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
    expect(main).toContain('app.get(ReplacementNoticeRunner).start()');
  });
});
