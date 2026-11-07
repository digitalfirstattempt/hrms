import { ForbiddenException } from '@nestjs/common';
import { IncentivesService } from './incentives.service.js';

const found = {
  status: 'PENDING',
  recipientId: 'person',
  joiningId: null,
  month: new Date('2026-11-01T00:00:00.000Z'),
  ruleName: 'Rule',
  amountPaise: 100_000,
  approvedAt: null,
  paidVia: null,
};

/** No approver ever earns an incentive today (rules are for Recruiters and Team Leads), but the check stays: nobody decides on their own. */
describe('IncentivesService', () => {
  const service = new IncentivesService(
    { incentive: { findFirst: () => Promise.resolve(found) } } as never,
    {} as never,
  );
  const caller = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: 'person',
    name: 'Deepa',
    role: 'MANAGER',
  } as const;

  it.each(['approve', 'reject', 'cancel'] as const)(
    "refuses %s on the caller's own incentive",
    async (action) => {
      const call =
        action === 'approve'
          ? service.approve(caller, 'id')
          : service[action](caller, 'id', 'No.');
      await expect(call).rejects.toThrow(ForbiddenException);
    },
  );
});
