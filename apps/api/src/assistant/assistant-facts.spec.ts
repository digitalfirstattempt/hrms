import { interviewStartWhere } from '../interviews/schedule-round.js';
import { AssistantFacts, reportWindows } from './assistant-facts.js';

describe('AssistantFacts.focus', () => {
  it('counts as interviews left today only Scheduled rounds that have not started (T-2508)', async () => {
    const now = new Date('2026-12-08T09:00:00Z');
    const count = vi.fn().mockResolvedValue(3);
    const none = {
      count: vi.fn().mockResolvedValue(0),
      findMany: vi.fn().mockResolvedValue([]),
    };
    const db = {
      submission: none,
      requirement: none,
      followUp: none,
      task: none,
      interview: { count },
    };
    const facts = await new AssistantFacts(
      {
        $transaction: (fn: (tx: typeof db) => unknown) => fn(db),
      } as never,
      {} as never,
    ).focus(
      { id: 'u1', role: 'BOSS', agencyId: 'a1', reportsToId: null } as never,
      now,
    );
    expect(facts.interviewsLeftToday).toBe(3);
    const and = count.mock.calls[0]?.[0].where.AND as object[];
    expect(and).toContainEqual({ status: 'SCHEDULED' });
    expect(and).toContainEqual(interviewStartWhere({ gte: now }));
  });
});

describe('reportWindows', () => {
  it('week: Monday to today, against the same days of the week before', () => {
    // 2026-11-01 is a Sunday: its week began Monday 26 Oct.
    expect(reportWindows('WEEK', '2026-11-01')).toEqual({
      window: { from: '2026-10-26', to: '2026-11-01' },
      previousWindow: { from: '2026-10-19', to: '2026-10-25' },
    });
    expect(reportWindows('WEEK', '2026-10-28')).toEqual({
      window: { from: '2026-10-26', to: '2026-10-28' },
      previousWindow: { from: '2026-10-19', to: '2026-10-21' },
    });
  });

  it('month: the 1st to today, against the same number of days of the month before', () => {
    expect(reportWindows('MONTH', '2026-11-10')).toEqual({
      window: { from: '2026-11-01', to: '2026-11-10' },
      previousWindow: { from: '2026-10-01', to: '2026-10-10' },
    });
  });

  it('month: cuts the earlier window to the end of a shorter month', () => {
    expect(reportWindows('MONTH', '2026-03-31').previousWindow).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    });
  });

  it('month: crosses a year', () => {
    expect(reportWindows('MONTH', '2026-01-05')).toEqual({
      window: { from: '2026-01-01', to: '2026-01-05' },
      previousWindow: { from: '2025-12-01', to: '2025-12-05' },
    });
  });
});
