import { partMonthOf, type LoggedDeployment } from './part-month.js';

const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
const deployment = (
  over: Partial<LoggedDeployment> = {},
): LoggedDeployment => ({
  startsOn: day('2026-12-01'),
  endsOn: null,
  status: 'ACTIVE',
  changes: [{ toStatus: 'ACTIVE', createdAt: day('2026-12-01') }],
  ...over,
});
const part = (
  deployments: LoggedDeployment[],
  over: Partial<Parameters<typeof partMonthOf>[0]> = {},
) =>
  partMonthOf({
    lastSettledOn: '2026-12-10',
    writtenAt: day('2026-12-31'),
    joiningDate: day('2026-01-01'),
    deployments,
    rules: { weeklyOffs: [0], holidays: new Map() },
    monthStart: '2026-12-01',
    monthEnd: '2026-12-31',
    ...over,
  });

describe('partMonthOf (T-2508, D-22508b)', () => {
  it('is null when no settlement paid the start of the month', () => {
    expect(part([deployment()], { lastSettledOn: null })).toBeNull();
  });

  it('is null when no day after the settled ones is paid', () => {
    expect(part([deployment({ status: 'ON_HOLD', changes: [] })])).toBeNull();
  });

  it('counts the working days from the new deployment to the month end', () => {
    // 14 to 31 December 2026 less two Sundays; the month has four.
    expect(part([deployment({ startsOn: day('2026-12-14') })])).toEqual({
      from: '2026-12-14',
      to: '2026-12-31',
      paidDays: 16,
      workingDays: 27,
    });
  });

  it('leaves out a deployment added after the payslip was written', () => {
    expect(
      part([
        deployment({
          startsOn: day('2026-12-14'),
          changes: [{ toStatus: 'ACTIVE', createdAt: day('2027-01-02') }],
        }),
      ]),
    ).toBeNull();
  });

  it('keeps the days of one that ended after the payslip was written', () => {
    expect(
      part([
        deployment({
          startsOn: day('2026-12-14'),
          endsOn: day('2026-12-20'),
          status: 'ENDED',
          changes: [
            { toStatus: 'ACTIVE', createdAt: day('2026-12-14') },
            { toStatus: 'ENDED', createdAt: day('2027-01-02') },
          ],
        }),
      ])?.to,
    ).toBe('2026-12-31');
  });
});
