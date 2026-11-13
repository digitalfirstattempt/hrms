import { Logger } from '@nestjs/common';
import { FEE_REVISION_SYNC_TICK_MS, FeeRevisionSyncRunner } from './fee-revision-sync-runner.js';
import type { FeeRevisionsService } from './fee-revisions.service.js';
import { RATE_ESCALATION_NOTICE_TICK_MS, RateEscalationNoticeRunner } from './rate-escalation-notice-runner.js';
import type { RateEscalationNoticesService } from './rate-escalation-notices.service.js';

// 13 Nov 2026 05:00 UTC = 10:30 India; 13 Nov 19:00 UTC is already 14 Nov in India.
const MORNING = new Date('2026-11-13T05:00:00Z');
const HOUR = 60 * 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(MORNING);
  vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('FeeRevisionSyncRunner', () => {
  it('syncs at start with a full pass, then only the catch-up window for the rest of the India day, and a full pass again on the next day', async () => {
    const syncDue = vi.fn().mockResolvedValue(undefined);
    const runner = new FeeRevisionSyncRunner({ syncDue } as unknown as FeeRevisionsService);
    runner.start();
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(syncDue).toHaveBeenCalledTimes(1);
    expect(syncDue.mock.calls[0][1]).toEqual({ full: true });
    await vi.advanceTimersByTimeAsync(FEE_REVISION_SYNC_TICK_MS);
    expect(syncDue.mock.calls[1][1]).toEqual({ full: false });
    // 14 hours later it is the next day in India
    await vi.advanceTimersByTimeAsync(14 * HOUR);
    const fulls = syncDue.mock.calls.filter((c) => c[1].full).map((c) => c[0] as Date);
    expect(fulls).toHaveLength(2);
    // the second full pass is the first tick after India midnight (18:30 UTC)
    expect(fulls[1].toISOString()).toBe('2026-11-13T19:00:00.000Z');
    runner.onModuleDestroy();
  });

  it('logs a failed tick by error name only, tries a full pass again next time and stops on destroy', async () => {
    const syncDue = vi.fn().mockRejectedValueOnce(new TypeError('secret detail')).mockRejectedValueOnce('plain').mockResolvedValue(undefined);
    const runner = new FeeRevisionSyncRunner({ syncDue } as unknown as FeeRevisionsService);
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(String(vi.mocked(Logger.prototype.error).mock.calls[0][0])).toContain('TypeError');
    expect(String(vi.mocked(Logger.prototype.error).mock.calls[0][0])).not.toContain('secret detail');
    await vi.advanceTimersByTimeAsync(FEE_REVISION_SYNC_TICK_MS);
    expect(String(vi.mocked(Logger.prototype.error).mock.calls[1][0])).toContain('unknown error');
    await vi.advanceTimersByTimeAsync(FEE_REVISION_SYNC_TICK_MS);
    expect(syncDue.mock.calls[2][1]).toEqual({ full: true });
    runner.onModuleDestroy();
    const calls = syncDue.mock.calls.length;
    await vi.advanceTimersByTimeAsync(FEE_REVISION_SYNC_TICK_MS * 3);
    expect(syncDue).toHaveBeenCalledTimes(calls);
    runner.onModuleDestroy();
  });
});

describe('RateEscalationNoticeRunner', () => {
  it('raises the due schedule notices and the agreement notices at start and every hour, starting once', async () => {
    const notices = { raiseDue: vi.fn().mockResolvedValue(0), raiseAgreementsDue: vi.fn().mockResolvedValue(0) };
    const runner = new RateEscalationNoticeRunner(notices as unknown as RateEscalationNoticesService);
    runner.start();
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(notices.raiseDue).toHaveBeenCalledTimes(1);
    expect(notices.raiseAgreementsDue).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(RATE_ESCALATION_NOTICE_TICK_MS);
    expect(notices.raiseDue).toHaveBeenCalledTimes(2);
    runner.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(RATE_ESCALATION_NOTICE_TICK_MS * 2);
    expect(notices.raiseDue).toHaveBeenCalledTimes(2);
    runner.onModuleDestroy();
  });

  it('logs a failed tick by error name only and keeps ticking', async () => {
    const notices = { raiseDue: vi.fn().mockRejectedValueOnce(new RangeError('private')).mockRejectedValueOnce('x').mockResolvedValue(0), raiseAgreementsDue: vi.fn() };
    const runner = new RateEscalationNoticeRunner(notices as unknown as RateEscalationNoticesService);
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(String(vi.mocked(Logger.prototype.error).mock.calls[0][0])).toContain('RangeError');
    expect(String(vi.mocked(Logger.prototype.error).mock.calls[0][0])).not.toContain('private');
    await vi.advanceTimersByTimeAsync(RATE_ESCALATION_NOTICE_TICK_MS);
    expect(String(vi.mocked(Logger.prototype.error).mock.calls[1][0])).toContain('unknown error');
    expect(notices.raiseAgreementsDue).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(RATE_ESCALATION_NOTICE_TICK_MS);
    expect(notices.raiseAgreementsDue).toHaveBeenCalledTimes(1);
    runner.onModuleDestroy();
  });
});
