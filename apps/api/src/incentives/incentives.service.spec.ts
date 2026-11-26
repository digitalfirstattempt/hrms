import { ConflictException, ForbiddenException } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import { IncentivesService, incentiveSelect } from './incentives.service.js';
import { COUNTED_JOINING } from './incentive-sync.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn(() => Promise.resolve()),
}));

const found = {
  status: 'PENDING',
  recipientId: 'person',
  joiningId: null,
  month: new Date('2026-11-01T00:00:00.000Z'),
  ruleName: 'Rule',
  amountPaise: 100_000,
  approvedAt: null,
  paidVia: null,
  heldAt: null,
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

describe('IncentivesService, held by a drop (T-1748)', () => {
  const held = {
    ...found,
    status: 'APPROVED',
    approvedAt: new Date('2026-11-05T00:00:00.000Z'),
    heldAt: new Date('2026-11-10T00:00:00.000Z'),
  };
  const service = new IncentivesService(
    { incentive: { findFirst: () => Promise.resolve(held) } } as never,
    {} as never,
  );
  const caller = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: 'boss',
    name: 'Deepa',
    role: 'BOSS',
  } as const;

  it('refuses to pay a held incentive with a 409 naming the hold', async () => {
    await expect(
      service.pay(caller, 'id', {
        paidOn: '2026-11-01',
        method: 'UPI',
      } as never),
    ).rejects.toThrow(ConflictException);
  });

  it('refuses to approve a held incentive with a 409', async () => {
    const pending = new IncentivesService(
      {
        incentive: {
          findFirst: () => Promise.resolve({ ...found, heldAt: held.heldAt }),
        },
      } as never,
      {} as never,
    );
    await expect(pending.approve(caller, 'id')).rejects.toThrow(/on hold/);
  });
});

/**
 * A small evaluator of the Prisma `where` subset `COUNTED_JOINING` uses (AND, OR, NOT, relations, `some`, `is`, `in`,
 * `not`), so a fake joining row decides what the guard's `joining.count` returns, the way the database would.
 */
type Row = Record<string, unknown>;
const OPERATORS = new Set(['in', 'not', 'some', 'is']);
function matches(row: Row | null | undefined, where: Row): boolean {
  if (!row) return false;
  return Object.entries(where).every(([key, cond]) => {
    if (key === 'AND') return (cond as Row[]).every((w) => matches(row, w));
    if (key === 'OR') return (cond as Row[]).some((w) => matches(row, w));
    if (key === 'NOT') {
      const list = Array.isArray(cond) ? (cond as Row[]) : [cond as Row];
      return !list.some((w) => matches(row, w));
    }
    const value = row[key] ?? null;
    if (cond === null || typeof cond !== 'object') return value === cond;
    const ops = cond as Row;
    const keys = Object.keys(ops);
    if (keys.length > 0 && keys.every((k) => OPERATORS.has(k))) {
      if ('in' in ops && !(ops.in as unknown[]).includes(value)) return false;
      if ('not' in ops && value === ops.not) return false;
      if ('some' in ops) {
        const items = (value ?? []) as Row[];
        if (!items.some((item) => matches(item, ops.some as Row))) {
          return false;
        }
      }
      if ('is' in ops && !matches(value as Row | null, ops.is as Row)) {
        return false;
      }
      return true;
    }
    return matches(value as Row | null, ops);
  });
}

/** A joining dropped after joining under the client's drop payout rule, with the given replacement cases. */
function droppedJoining(
  rule: 'PRO_RATA' | 'FULL' | 'ZERO',
  cases: string[],
): Row {
  return {
    id: 'joining',
    droppedOn: new Date('2026-11-10T00:00:00.000Z'),
    submission: {
      archivedAt: null,
      stage: 'DROPPED',
      candidate: { archivedAt: null },
      requirement: {
        archivedAt: null,
        client: { dropPayoutRule: rule },
      },
    },
    replacementCases: cases.map((status) => ({ status })),
  };
}

describe('IncentivesService, a dropped joining whose replacement case was cancelled (T-2367aaa, D-22367a)', () => {
  const caller = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: 'boss',
    name: 'Deepa',
    role: 'BOSS',
  } as const;
  const reread = {
    id: 'id',
    status: 'PAID',
    joining: null,
    month: new Date('2026-11-01T00:00:00.000Z'),
    dueOn: null,
    receiptOn: null,
    paidOn: null,
    createdAt: new Date('2026-11-01T00:00:00.000Z'),
    feePaise: null,
    heldAt: null,
  };

  function setup(status: 'PENDING' | 'APPROVED', joining: Row) {
    const row = {
      ...found,
      status,
      joiningId: 'joining',
      approvedAt:
        status === 'APPROVED' ? new Date('2026-11-12T00:00:00.000Z') : null,
    };
    const tx = {
      joining: {
        count: vi.fn(({ where }: { where: Row }) =>
          Promise.resolve(matches(joining, where) ? 1 : 0),
        ),
      },
      incentive: {
        findFirst: vi.fn(() => Promise.resolve({ status })),
        updateMany: vi.fn(() => Promise.resolve({ count: 1 })),
      },
      incentiveEvent: { create: vi.fn(() => Promise.resolve({})) },
    };
    const findFirst = vi
      .fn()
      .mockResolvedValueOnce(row)
      .mockResolvedValueOnce(reread);
    const prisma = {
      incentive: { findFirst },
      $transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    };
    return {
      tx,
      service: new IncentivesService(prisma as never, {} as never),
    };
  }
  const payDto = { paidOn: '2026-11-20', method: 'UPI' } as never;
  const now = new Date('2026-11-25T06:00:00.000Z');

  it('guards on the joining id and COUNTED_JOINING', async () => {
    const { service, tx } = setup(
      'PENDING',
      droppedJoining('PRO_RATA', ['CANCELLED']),
    );
    await service.approve(caller, 'id', now);
    expect(tx.joining.count).toHaveBeenCalledWith({
      where: { AND: [{ id: 'joining' }, COUNTED_JOINING] },
    });
  });

  it.each(['PRO_RATA', 'FULL'] as const)(
    'approves a %s incentive whose only case is cancelled',
    async (rule) => {
      const { service, tx } = setup(
        'PENDING',
        droppedJoining(rule, ['CANCELLED']),
      );
      await service.approve(caller, 'id', now);
      expect(tx.incentive.updateMany).toHaveBeenCalledWith({
        where: { id: 'id', status: { in: ['PENDING'] }, heldAt: null },
        data: { status: 'APPROVED', approvedById: 'boss', approvedAt: now },
      });
      expect(tx.incentiveEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            kind: 'APPROVED',
            fromStatus: 'PENDING',
            toStatus: 'APPROVED',
          }),
        }),
      );
    },
  );

  it.each(['PRO_RATA', 'FULL'] as const)(
    'pays a %s incentive whose only case is cancelled',
    async (rule) => {
      const { service, tx } = setup(
        'APPROVED',
        droppedJoining(rule, ['CANCELLED']),
      );
      await service.pay(caller, 'id', payDto, now);
      expect(tx.incentive.updateMany).toHaveBeenCalledWith({
        where: { id: 'id', status: { in: ['APPROVED'] }, heldAt: null },
        data: expect.objectContaining({
          status: 'PAID',
          paidVia: 'DIRECT',
          method: 'UPI',
          paidById: 'boss',
        }),
      });
    },
  );

  it('still pays one whose case is open, and one whose cancelled case was followed by a new open one', async () => {
    for (const cases of [['OPEN'], ['CANCELLED', 'OPEN']]) {
      const { service, tx } = setup(
        'APPROVED',
        droppedJoining('PRO_RATA', cases),
      );
      await service.pay(caller, 'id', payDto, now);
      expect(tx.incentive.updateMany).toHaveBeenCalledTimes(1);
    }
  });

  it('pays one whose case was fulfilled, whatever the rule (the replacement path)', async () => {
    const { service, tx } = setup(
      'APPROVED',
      droppedJoining('ZERO', ['FULFILLED']),
    );
    await service.pay(caller, 'id', payDto, now);
    expect(tx.incentive.updateMany).toHaveBeenCalledTimes(1);
  });

  it.each([['CANCELLED'], ['OPEN'], []])(
    'refuses a Zero client with a 409 (cases: %j) and writes nothing',
    async (...cases) => {
      const approve = setup('PENDING', droppedJoining('ZERO', cases));
      await expect(approve.service.approve(caller, 'id', now)).rejects.toThrow(
        /no longer at Joined/,
      );
      expect(approve.tx.incentive.updateMany).not.toHaveBeenCalled();
      const pay = setup('APPROVED', droppedJoining('ZERO', cases));
      await expect(
        pay.service.pay(caller, 'id', payDto, now),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(pay.tx.incentive.updateMany).not.toHaveBeenCalled();
    },
  );

  it('refuses a dropped joining with no case (outside the period) and an archived submission', async () => {
    const noCase = setup('APPROVED', droppedJoining('FULL', []));
    await expect(noCase.service.pay(caller, 'id', payDto, now)).rejects.toThrow(
      ConflictException,
    );
    const archived = droppedJoining('FULL', ['CANCELLED']);
    (archived.submission as Row).archivedAt = new Date();
    const gone = setup('APPROVED', archived);
    await expect(gone.service.pay(caller, 'id', payDto, now)).rejects.toThrow(
      ConflictException,
    );
  });
});
