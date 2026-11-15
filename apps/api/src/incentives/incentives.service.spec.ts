import { ForbiddenException } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import { IncentivesService, incentiveSelect } from './incentives.service.js';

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

describe('incentiveSelect (T-1730)', () => {
  it.each([...ROLES])(
    'selects the fee a percent incentive was worked out from only for Owner, Manager and Accounts: %s',
    (role) => {
      const select = incentiveSelect({
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: 'x',
        name: 'Deepa',
        role,
      });
      expect('feePaise' in select).toBe(
        ['BOSS', 'MANAGER', 'ACCOUNTS'].includes(role),
      );
    },
  );
});
