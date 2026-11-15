import { describe, expect, it, vi } from 'vitest';
import { ReplacementNoticeRunner } from './replacement-notice-runner.js';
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
});
