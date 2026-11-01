import { reportWindows } from './assistant-facts.js';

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
