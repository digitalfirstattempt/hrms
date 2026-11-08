import { alertMonths } from './funding-alert.js';

describe('alertMonths', () => {
  it('takes the work month whose payout day is inside the window', () => {
    expect(
      alertMonths({ today: '2026-10-03', payoutDay: 7, alertDays: 5 }),
    ).toEqual(['2026-09']);
  });

  it('is empty before the window opens and after the payout day has passed', () => {
    expect(
      alertMonths({ today: '2026-10-01', payoutDay: 7, alertDays: 5 }),
    ).toEqual([]);
    expect(
      alertMonths({ today: '2026-10-08', payoutDay: 7, alertDays: 5 }),
    ).toEqual([]);
  });

  it('includes the payout day itself', () => {
    expect(
      alertMonths({ today: '2026-10-07', payoutDay: 7, alertDays: 1 }),
    ).toEqual(['2026-09']);
  });

  it('crosses a year end', () => {
    expect(
      alertMonths({ today: '2027-01-04', payoutDay: 7, alertDays: 5 }),
    ).toEqual(['2026-12']);
  });

  it('can hold two months with a long window', () => {
    expect(
      alertMonths({ today: '2026-10-05', payoutDay: 7, alertDays: 33 }),
    ).toEqual(['2026-09', '2026-10']);
  });
});
