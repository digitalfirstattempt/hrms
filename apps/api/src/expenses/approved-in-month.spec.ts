import { approvedInMonthWhere } from './approved-in-month.js';

describe('approvedInMonthWhere', () => {
  it('takes the approvals of the India month, from its first midnight to the next', () => {
    expect(approvedInMonthWhere('2026-12')).toEqual({
      status: 'APPROVED',
      statusChanges: {
        some: {
          toStatus: 'APPROVED',
          createdAt: {
            gte: new Date('2026-11-30T18:30:00.000Z'),
            lt: new Date('2026-12-31T18:30:00.000Z'),
          },
        },
      },
    });
  });
});
