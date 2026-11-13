import type { PrismaService } from '../prisma/prisma.service.js';
import { DeductionComponentsService } from './deduction-components.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const owner = { id: 'boss', role: 'BOSS' as const, agencyId: AGENCY };
const NOW = new Date('2026-11-13T06:00:00Z');

describe('changes', () => {
  it("reads only the caller agency's audit rows, newest first, and fills the keys old rows lack with defaults", async () => {
    const db = {
      $transaction: vi.fn(async (arg: Promise<unknown>[]) => Promise.all(arg)),
      deductionComponentChange: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'c1', action: 'CREATED', fromValue: null, toValue: { name: 'PF', kind: 'PERCENT_OF_GROSS', value: 1200 }, changedBy: { id: 'boss', name: 'Owner' }, createdAt: NOW },
          {
            id: 'c2', action: 'UPDATED', fromValue: { name: 'PF', yearlyCapPaise: 5, category: 'EMPLOYEE_PF', appliesToRoles: ['TL'], appliesToEmployeeTypes: ['FULL_TIME'] },
            toValue: {}, changedBy: { id: 'boss', name: 'Owner' }, createdAt: NOW,
          },
        ]),
        count: vi.fn().mockResolvedValue(2),
      },
    };
    const service = new DeductionComponentsService(db as unknown as PrismaService);
    const out = await service.changes(owner, { page: 1, pageSize: 10 } as never);
    expect(db.deductionComponentChange.findMany.mock.calls[0][0].where).toEqual({ agencyId: AGENCY });
    expect(out.items[0].from).toBeNull();
    expect(out.items[0].to).toMatchObject({ name: 'PF', yearlyCapPaise: null, category: 'OTHER', appliesToRoles: [], appliesToEmployeeTypes: [] });
    expect(out.items[1].from).toMatchObject({ yearlyCapPaise: 5, category: 'EMPLOYEE_PF', appliesToRoles: ['TL'], appliesToEmployeeTypes: ['FULL_TIME'] });
    expect(out.items[0].createdAt).toBe(NOW.toISOString());
    expect(out.total).toBe(2);
  });
});
