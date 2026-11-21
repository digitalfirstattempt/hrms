import type { Prisma } from '../generated/prisma/client.js';
import { notifyLiabilityClawback } from './payout-liability-notices.js';

const { write } = vi.hoisted(() => ({ write: vi.fn() }));
vi.mock('../common/create-notifications.js', async (original) => ({
  ...(await original<typeof import('../common/create-notifications.js')>()),
  createNotifications: write,
}));

const caller = { id: 'actor', role: 'ACCOUNTS' as const, agencyId: 'agy' };

function tx(manager: { id: string; role: string } | null, money: string[]) {
  const users = vi.fn().mockResolvedValue(money.map((id) => ({ id })));
  return {
    db: {
      vendorPayoutLiability: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          reason: 'DROPOUT',
          payout: {
            code: 7,
            vendor: { name: 'Deepa Staffing', ownerId: 'mgr', agencyId: 'agy' },
          },
        }),
      },
      user: {
        findFirst: vi.fn().mockResolvedValue(manager),
        findMany: users,
      },
    } as unknown as Prisma.TransactionClient,
    users,
  };
}

describe('notifyLiabilityClawback (T-2320, D-22320)', () => {
  beforeEach(() => write.mockReset());

  it('tells the vendor Manager, Owner and Accounts with the amount, never a vendor', async () => {
    const { db, users } = tx({ id: 'mgr', role: 'MANAGER' }, ['boss', 'acct']);
    await notifyLiabilityClawback(db, caller, 'lia-1', 'PROPOSED', 250_000);
    const rows = write.mock.calls[0][1] as {
      userId: string;
      kind: string;
      documentKey: string;
      message: string;
    }[];
    expect(rows.map((r) => r.userId).sort()).toEqual(['acct', 'boss', 'mgr']);
    expect(rows.every((r) => r.kind === 'VENDOR_CLAWBACK_PROPOSED')).toBe(true);
    expect(rows[0].documentKey).toBe('liability-proposed:lia-1');
    const text = (id: string) => rows.find((r) => r.userId === id)!.message;
    expect(text('boss')).toMatch(/2,500/);
    expect(text('acct')).toMatch(/2,500/);
    // A Manager is not a money role: told of the step, with no amount.
    expect(text('mgr')).not.toMatch(/2,500|₹/);
    expect(text('mgr')).toContain('VPY-0007');
    expect(write.mock.calls[0][2]).toEqual({ skipDuplicates: true });
    expect(users.mock.calls[0][0].where.AND[0]).toEqual({
      role: { in: ['BOSS', 'ACCOUNTS'] },
    });
  });

  it('skips an archived Manager and the person acting, and uses the approved kind', async () => {
    const { db } = tx(null, ['boss']);
    await notifyLiabilityClawback(db, caller, 'lia-1', 'APPROVED', 100_000);
    const rows = write.mock.calls[0][1] as { userId: string; kind: string }[];
    expect(rows.map((r) => r.userId)).toEqual(['boss']);
    expect(rows[0].kind).toBe('VENDOR_CLAWBACK_APPROVED');
  });

  it('writes nothing when nobody is left to tell', async () => {
    const { db } = tx(null, []);
    await notifyLiabilityClawback(db, caller, 'lia-1', 'PROPOSED', 100);
    expect(write).not.toHaveBeenCalled();
  });
});
