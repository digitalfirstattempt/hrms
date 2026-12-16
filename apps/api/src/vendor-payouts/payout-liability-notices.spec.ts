import type { Prisma } from '../generated/prisma/client.js';
import {
  liabilitySplit,
  notifyLiabilityClawback,
} from './payout-liability-notices.js';

const { write } = vi.hoisted(() => ({ write: vi.fn() }));
vi.mock('../common/create-notifications.js', async (original) => ({
  ...(await original<typeof import('../common/create-notifications.js')>()),
  createNotifications: write,
}));

const caller = { id: 'actor', role: 'ACCOUNTS' as const, agencyId: 'agy' };

type PayoutMoney = {
  amountPaise: number;
  adjustmentPaise: number;
  paidPaise: number;
};
/** A payout fully paid, so a proposed liability on it is all claw-back. */
const PAID: PayoutMoney = {
  amountPaise: 250_000,
  adjustmentPaise: 0,
  paidPaise: 250_000,
};

function tx(
  manager: { id: string; role: string } | null,
  money: string[],
  payout: PayoutMoney = PAID,
) {
  const users = vi.fn().mockResolvedValue(money.map((id) => ({ id })));
  return {
    db: {
      vendorPayoutLiability: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          reason: 'DROPOUT',
          payout: {
            code: 7,
            ...payout,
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

type Row = { userId: string; message: string };
const messages = () =>
  new Map((write.mock.calls[0][1] as Row[]).map((r) => [r.userId, r.message]));

describe('liabilitySplit (D-352, the approval split)', () => {
  it('holds back what is unpaid and claws back only what was paid', () => {
    expect(
      liabilitySplit(100_000, {
        amountPaise: 100_000,
        adjustmentPaise: 0,
        paidPaise: 0,
      }),
    ).toEqual({ reducedPaise: 100_000, clawbackPaise: 0 });
    expect(
      liabilitySplit(100_000, {
        ...PAID,
        amountPaise: 100_000,
        paidPaise: 100_000,
      }),
    ).toEqual({
      reducedPaise: 0,
      clawbackPaise: 100_000,
    });
    expect(
      liabilitySplit(100_000, {
        amountPaise: 100_000,
        adjustmentPaise: 0,
        paidPaise: 40_000,
      }),
    ).toEqual({ reducedPaise: 60_000, clawbackPaise: 40_000 });
  });
  it('settles no more than the payout stands at, adjustments in', () => {
    expect(
      liabilitySplit(100_000, {
        amountPaise: 100_000,
        adjustmentPaise: -30_000,
        paidPaise: 70_000,
      }),
    ).toEqual({ reducedPaise: 0, clawbackPaise: 70_000 });
  });
  it('gives zero for a zero amount or a payout that stands at nothing', () => {
    expect(liabilitySplit(0, PAID)).toEqual({
      reducedPaise: 0,
      clawbackPaise: 0,
    });
    expect(
      liabilitySplit(100, { amountPaise: 0, adjustmentPaise: 0, paidPaise: 0 }),
    ).toEqual({ reducedPaise: 0, clawbackPaise: 0 });
  });
});

describe('notifyLiabilityClawback, proposed wording by case (T-2320)', () => {
  beforeEach(() => write.mockReset());

  it('says held back, never claw-back, when the payout is unpaid', async () => {
    const { db } = tx({ id: 'mgr', role: 'MANAGER' }, ['boss'], {
      amountPaise: 250_000,
      adjustmentPaise: 0,
      paidPaise: 0,
    });
    await notifyLiabilityClawback(db, caller, 'lia-1', 'PROPOSED', 250_000);
    const text = messages();
    expect(text.get('boss')).toBe(
      'A replacement liability of ₹2,500 (candidate dropped out) on VPY-0007 for Deepa Staffing was proposed. It would be held back from the unpaid payout, with no claw-back. Nothing is deducted until it is approved.',
    );
    expect(text.get('mgr')).toBe(
      'A replacement liability (candidate dropped out) on VPY-0007 for Deepa Staffing was proposed. It would be held back from the unpaid payout, with no claw-back. Nothing is deducted until it is approved.',
    );
  });

  it('says claw-back when the payout is already paid', async () => {
    const { db } = tx({ id: 'mgr', role: 'MANAGER' }, ['boss']);
    await notifyLiabilityClawback(db, caller, 'lia-1', 'PROPOSED', 250_000);
    expect(messages().get('boss')).toBe(
      'A replacement claw-back of ₹2,500 (candidate dropped out) on VPY-0007 for Deepa Staffing was proposed: the payout is already paid. Nothing is deducted until it is approved.',
    );
  });

  it('splits a part-paid payout into held back and clawed back, amounts only for the money roles', async () => {
    const { db } = tx({ id: 'mgr', role: 'MANAGER' }, ['boss'], {
      amountPaise: 250_000,
      adjustmentPaise: 0,
      paidPaise: 100_000,
    });
    await notifyLiabilityClawback(db, caller, 'lia-1', 'PROPOSED', 250_000);
    const text = messages();
    expect(text.get('boss')).toBe(
      'A replacement liability of ₹2,500 (candidate dropped out) on VPY-0007 for Deepa Staffing was proposed: ₹1,500 would be held back from what is unpaid and ₹1,000 clawed back from what was paid. Nothing is deducted until it is approved.',
    );
    expect(text.get('mgr')).not.toMatch(/₹/);
    expect(text.get('mgr')).toContain('part would be held back');
  });

  it('keeps the approved wording a claw-back of the amount passed', async () => {
    const { db } = tx(null, ['boss'], {
      amountPaise: 250_000,
      adjustmentPaise: 0,
      paidPaise: 0,
    });
    await notifyLiabilityClawback(db, caller, 'lia-1', 'APPROVED', 100_000);
    expect(messages().get('boss')).toBe(
      "A replacement claw-back of ₹1,000 (candidate dropped out) on VPY-0007 for Deepa Staffing was approved and is open to recover. Net it against the vendor's next payout or mark it recovered.",
    );
  });

  it('reads the payout money on the liability it notifies', async () => {
    const { db } = tx(null, ['boss']);
    await notifyLiabilityClawback(db, caller, 'lia-1', 'PROPOSED', 1);
    const find = (
      db as unknown as {
        vendorPayoutLiability: { findUniqueOrThrow: ReturnType<typeof vi.fn> };
      }
    ).vendorPayoutLiability.findUniqueOrThrow;
    expect(find.mock.calls[0][0]).toMatchObject({
      where: { id: 'lia-1' },
      select: {
        payout: {
          select: { amountPaise: true, adjustmentPaise: true, paidPaise: true },
        },
      },
    });
  });
});
