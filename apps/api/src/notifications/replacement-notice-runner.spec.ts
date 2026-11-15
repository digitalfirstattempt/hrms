import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  REPLACEMENT_NOTICE_TICK_MS,
  ReplacementNoticeRunner,
} from './replacement-notice-runner.js';
import type { ReplacementNoticesService } from './replacement-notices.service.js';

describe('ReplacementNoticeRunner (T-1719)', () => {
  it('runs raiseDue and returns what it wrote', async () => {
    const raiseDue = vi.fn().mockResolvedValue(3);
    const runner = new ReplacementNoticeRunner({
      raiseDue,
    } as unknown as ReplacementNoticesService);
    expect(await runner.tick()).toBe(3);
    expect(raiseDue).toHaveBeenCalledTimes(1);
  });

  it('logs a failed run and does not throw, so the next tick tries again', async () => {
    const raiseDue = vi
      .fn()
      .mockRejectedValueOnce(new Error('db down'))
      .mockResolvedValueOnce(1);
    const runner = new ReplacementNoticeRunner({
      raiseDue,
    } as unknown as ReplacementNoticesService);
    expect(await runner.tick()).toBe(0);
    expect(await runner.tick()).toBe(1);
  });

  describe('start()', () => {
    afterEach(() => vi.useRealTimers());

    it('runs at once, then every hour, and a second start adds no second timer', async () => {
      vi.useFakeTimers();
      const raiseDue = vi.fn().mockResolvedValue(0);
      const runner = new ReplacementNoticeRunner({
        raiseDue,
      } as unknown as ReplacementNoticesService);
      runner.start();
      runner.start();
      expect(raiseDue).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(REPLACEMENT_NOTICE_TICK_MS);
      expect(raiseDue).toHaveBeenCalledTimes(2);
      runner.onModuleDestroy();
      await vi.advanceTimersByTimeAsync(REPLACEMENT_NOTICE_TICK_MS * 2);
      expect(raiseDue).toHaveBeenCalledTimes(2);
    });
  });

  it('is started from main.ts', () => {
    const main = readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
    expect(main).toContain('app.get(ReplacementNoticeRunner).start()');
  });
});
