import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import { IncentivesService, incentiveSelect } from './incentives.service.js';
import {
  claimSeats,
  expectedIncentivesOf,
  loadExpectedJoiningsWhere,
} from './incentive-expected.js';
import { readsIncentiveOf } from './incentive-price.js';
import { incentiveScope } from '../common/data-scope.js';
import { createNotifications } from '../common/create-notifications.js';
import { applyDropIncentiveRule, COUNTED_JOINING } from './incentive-sync.js';
import { restoreAfterSlab, slabIncentiveIdsOf } from './slab-seat.js';
import { ruledDropOf } from '../vendor-payouts/payout-drop-rule.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn(() => Promise.resolve()),
}));

vi.mock('./slab-seat.js', async (original) => ({
  ...(await original<object>()),
  restoreAfterSlab: vi.fn(() => Promise.resolve([])),
  slabIncentiveIdsOf: vi.fn(() => Promise.resolve(['slab-1'])),
}));
vi.mock('../vendor-payouts/payout-drop-rule.js', async (original) => ({
  ...(await original<object>()),
  ruledDropOf: vi.fn(() => Promise.resolve(null)),
}));
vi.mock('./incentive-sync.js', async (original) => ({
  ...(await original<object>()),
  applyDropIncentiveRule: vi.fn(() => Promise.resolve({})),
}));

vi.mock('./incentive-expected.js', () => ({
  claimSeats: vi.fn(() => Promise.resolve(new Map())),
  expectedIncentivesOf: vi.fn(),
  loadExpectedJoiningsWhere: vi.fn(),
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

  it("refuses pay on the caller's own incentive with the same sentence", async () => {
    await expect(
      service.pay(caller, 'id', {
        paidOn: '2026-11-02',
        method: 'UPI',
      } as never),
    ).rejects.toThrow("You can't decide on your own incentive.");
  });

  it("refuses reverse on the caller's own incentive with the same sentence", async () => {
    await expect(service.reverse(caller, 'id', 'Mistake.')).rejects.toThrow(
      ForbiddenException,
    );
  });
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
      stageChanges: [{ toStage: 'JOINED' }],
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
      service: new IncentivesService(prisma as never, {} as never, {} as never),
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
        where: { id: 'id', status: 'PENDING', heldAt: null },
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
        where: { id: 'id', status: 'APPROVED', heldAt: null },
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

  it('refuses one whose candidate dropped before joining, and counts one who joined and was moved back first (T-2508)', async () => {
    const never = droppedJoining('FULL', ['OPEN']);
    (never.submission as Row).stageChanges = [{ toStage: 'SELECTED' }];
    const refused = setup('APPROVED', never);
    await expect(
      refused.service.pay(caller, 'id', payDto, now),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(refused.tx.incentive.updateMany).not.toHaveBeenCalled();
    const movedBack = droppedJoining('FULL', ['OPEN']);
    (movedBack.submission as Row).stageChanges = [
      { toStage: 'JOINED' },
      { toStage: 'SELECTED' },
      { toStage: 'DROPPED' },
    ];
    const paid = setup('APPROVED', movedBack);
    await paid.service.pay(caller, 'id', payDto, now);
    expect(paid.tx.incentive.updateMany).toHaveBeenCalledTimes(1);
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

describe('IncentivesService, decisions and payment', () => {
  const boss = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: 'boss',
    name: 'Deepa',
    role: 'BOSS',
  } as const;
  const now = new Date('2026-11-25T06:00:00.000Z');
  const approvedAt = new Date('2026-11-12T00:00:00.000Z');
  const reread = {
    id: 'id',
    status: 'APPROVED',
    joining: null,
    month: new Date('2026-11-01T00:00:00.000Z'),
    dueOn: null,
    receiptOn: null,
    paidOn: null,
    createdAt: new Date('2026-11-01T00:00:00.000Z'),
    feePaise: null,
    heldAt: null,
  };

  function setup(
    row: Row | null,
    opts: { current?: Row | null; count?: number } = {},
  ) {
    const tx = {
      joining: { count: vi.fn(() => Promise.resolve(1)) },
      incentive: {
        findFirst: vi.fn(() =>
          Promise.resolve(
            opts.current === undefined ? { status: row?.status } : opts.current,
          ),
        ),
        updateMany: vi.fn(() => Promise.resolve({ count: opts.count ?? 1 })),
      },
      incentiveEvent: { create: vi.fn(() => Promise.resolve({})) },
    };
    const findFirst = vi
      .fn()
      .mockResolvedValueOnce(row)
      .mockResolvedValue(reread);
    const prisma = {
      incentive: { findFirst },
      $transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    };
    return {
      tx,
      findFirst,
      service: new IncentivesService(prisma as never, {} as never, {} as never),
    };
  }
  const pending = { ...found, recipientId: 'rec' };
  const approved = { ...pending, status: 'APPROVED', approvedAt };

  beforeEach(() => vi.mocked(createNotifications).mockClear());

  it('approve writes the status, the event and one notification to the recipient', async () => {
    const { service, tx } = setup(pending);
    await service.approve(boss, 'id', now);
    expect(tx.incentive.updateMany).toHaveBeenCalledWith({
      where: { id: 'id', status: 'PENDING', heldAt: null },
      data: { status: 'APPROVED', approvedById: 'boss', approvedAt: now },
    });
    expect(tx.incentiveEvent.create).toHaveBeenCalledWith({
      data: {
        incentiveId: 'id',
        kind: 'APPROVED',
        fromStatus: 'PENDING',
        toStatus: 'APPROVED',
        note: null,
        byId: 'boss',
      },
      select: { id: true },
    });
    expect(createNotifications).toHaveBeenCalledWith(tx, [
      expect.objectContaining({
        userId: 'rec',
        kind: 'INCENTIVE_APPROVED',
        month: '2026-11',
        message: expect.stringContaining('Deepa approved your incentive'),
      }),
    ]);
  });

  it('approve refuses a non-pending incentive with a 409 and writes nothing', async () => {
    const { service, tx } = setup(approved);
    await expect(service.approve(boss, 'id', now)).rejects.toThrow(
      ConflictException,
    );
    expect(tx.incentive.updateMany).not.toHaveBeenCalled();
    expect(createNotifications).not.toHaveBeenCalled();
  });

  it('reject writes the reason, clears any hold and records the event', async () => {
    const { service, tx } = setup(pending);
    await service.reject(boss, 'id', 'Wrong month.');
    expect(tx.incentive.updateMany).toHaveBeenCalledWith({
      where: { id: 'id', status: 'PENDING' },
      data: {
        status: 'REJECTED',
        reason: 'Wrong month.',
        heldAt: null,
        holdReason: null,
      },
    });
    expect(tx.incentiveEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'REJECTED',
          note: 'Wrong month.',
          toStatus: 'REJECTED',
        }),
      }),
    );
  });

  describe('a slab row that no longer stands (T-2552a)', () => {
    const slab = {
      ...pending,
      kind: 'SLAB',
      rule: { roleScope: 'TL' },
    };
    beforeEach(() => {
      for (const fn of [restoreAfterSlab, ruledDropOf, applyDropIncentiveRule])
        vi.mocked(fn as (...a: never[]) => unknown).mockClear();
    });

    it.each(['reject', 'cancel'] as const)(
      '%s gives the seats it took their incentive back, under the drop rule of who left them',
      async (act) => {
        const { service } = setup(slab);
        vi.mocked(restoreAfterSlab).mockResolvedValueOnce([
          { latest: 'c', earlier: ['a'] },
          { latest: 'f', earlier: ['e'] },
        ]);
        const placement = {
          joiningId: 'f',
          joiningDay: '2026-11-01',
          dropDay: '2026-11-20',
          replacementDays: 90,
        };
        vi.mocked(ruledDropOf)
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({ rule: 'ZERO', placement });
        await service[act](boss, 'id', 'Wrong month.');
        expect(restoreAfterSlab).toHaveBeenCalledWith(
          expect.anything(),
          { recipientId: 'rec', month: found.month, side: 'TL' },
          'boss',
        );
        expect(applyDropIncentiveRule).toHaveBeenCalledTimes(1);
        expect(applyDropIncentiveRule).toHaveBeenCalledWith(expect.anything(), {
          ...placement,
          rule: 'ZERO',
          userId: 'boss',
          earlier: ['e'],
        });
      },
    );

    it.each([
      ['an incentive per joining', { kind: 'PER_JOINING', joiningId: 'j' }],
      ['a job term with a joining', { kind: 'SLAB', joiningId: 'j' }],
      ['a row with no rule', { kind: 'SLAB', rule: null }],
    ])('asks nothing for %s', async (_name, over) => {
      const { service } = setup({ ...slab, ...over } as never);
      await service.reject(boss, 'id', 'No.');
      expect(restoreAfterSlab).not.toHaveBeenCalled();
    });
  });

  it('reject refuses an approved incentive with a 409', async () => {
    const { service, tx } = setup(approved);
    await expect(service.reject(boss, 'id', 'No.')).rejects.toThrow(
      ConflictException,
    );
    expect(tx.incentive.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['PENDING', pending],
    ['APPROVED', approved],
  ] as const)('cancel moves a %s incentive to CANCELLED', async (from, row) => {
    const { service, tx } = setup(row);
    await service.cancel(boss, 'id', 'Left early.');
    expect(tx.incentive.updateMany).toHaveBeenCalledWith({
      where: { id: 'id', status: from },
      data: {
        status: 'CANCELLED',
        reason: 'Left early.',
        heldAt: null,
        holdReason: null,
      },
    });
    expect(tx.incentiveEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'CANCELLED',
          fromStatus: from,
          note: 'Left early.',
        }),
      }),
    );
  });

  it('cancel refuses a paid incentive with a 409', async () => {
    const { service } = setup({ ...approved, status: 'PAID' });
    await expect(service.cancel(boss, 'id', 'x')).rejects.toThrow(
      ConflictException,
    );
  });

  it('pay refuses a date in the future with a 400 before reading the row', async () => {
    const { service, findFirst } = setup(approved);
    await expect(
      service.pay(
        boss,
        'id',
        { paidOn: '2026-11-26', method: 'UPI' } as never,
        now,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('pay refuses a date before the approval day with a 400 and writes nothing', async () => {
    const { service, tx } = setup(approved);
    await expect(
      service.pay(
        boss,
        'id',
        { paidOn: '2026-11-11', method: 'UPI' } as never,
        now,
      ),
    ).rejects.toThrow(/before the day it was approved/);
    expect(tx.incentive.updateMany).not.toHaveBeenCalled();
  });

  it('pay accepts the approval day and today, and stores the reference', async () => {
    const { service, tx } = setup(approved);
    await service.pay(
      boss,
      'id',
      { paidOn: '2026-11-12', method: 'UPI', reference: 'UTR1' } as never,
      now,
    );
    expect(tx.incentive.updateMany).toHaveBeenCalledWith({
      where: { id: 'id', status: 'APPROVED', heldAt: null },
      data: {
        status: 'PAID',
        paidVia: 'DIRECT',
        paidOn: new Date('2026-11-12T00:00:00.000Z'),
        method: 'UPI',
        reference: 'UTR1',
        paidById: 'boss',
      },
    });
  });

  it('reverse refuses a payslip-paid incentive with a 409 and writes nothing', async () => {
    const { service, tx } = setup({
      ...approved,
      status: 'PAID',
      paidVia: 'PAYSLIP',
    });
    await expect(service.reverse(boss, 'id', 'Mistake.')).rejects.toThrow(
      /Void that payslip/,
    );
    expect(tx.incentive.updateMany).not.toHaveBeenCalled();
  });

  it('reverse puts a hand-paid incentive back to approved and clears the payment', async () => {
    const { service, tx } = setup({
      ...approved,
      status: 'PAID',
      paidVia: 'DIRECT',
    });
    await service.reverse(boss, 'id', 'Mistake.');
    expect(tx.incentive.updateMany).toHaveBeenCalledWith({
      where: { id: 'id', status: 'PAID' },
      data: {
        status: 'APPROVED',
        paidVia: null,
        paidOn: null,
        method: null,
        reference: null,
        paidById: null,
      },
    });
    expect(tx.incentiveEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ kind: 'REVERSED', note: 'Mistake.' }),
      }),
    );
  });

  it.each(['approve', 'reject', 'cancel', 'pay', 'reverse'] as const)(
    '%s is a 404 for an id outside the caller scope, reading with the id and the scope',
    async (action) => {
      const { service, findFirst, tx } = setup(null);
      const call = {
        approve: () => service.approve(boss, 'other', now),
        reject: () => service.reject(boss, 'other', 'x'),
        cancel: () => service.cancel(boss, 'other', 'x'),
        pay: () =>
          service.pay(
            boss,
            'other',
            { paidOn: '2026-11-20', method: 'UPI' } as never,
            now,
          ),
        reverse: () => service.reverse(boss, 'other', 'x'),
      }[action];
      await expect(call()).rejects.toThrow(NotFoundException);
      const arg = findFirst.mock.calls[0]?.[0] as { where: { AND: Row[] } };
      const where = arg.where;
      expect(where.AND).toHaveLength(2);
      expect(where.AND[0]).toEqual({ id: 'other' });
      expect(tx.incentive.updateMany).not.toHaveBeenCalled();
    },
  );

  it('guards the update on the status it read, so fromStatus is the real one', async () => {
    const { service, tx } = setup(approved);
    await service.cancel(boss, 'id', 'x');
    const arg = (
      tx.incentive.updateMany.mock.calls as unknown as [{ where: Row }][]
    )[0]?.[0];
    expect(arg?.where).toMatchObject({ id: 'id', status: 'APPROVED' });
    const event = (
      tx.incentiveEvent.create.mock.calls as unknown as [{ data: Row }][]
    )[0]?.[0];
    expect(event?.data).toMatchObject({
      fromStatus: 'APPROVED',
      toStatus: 'CANCELLED',
    });
  });

  it.each([
    ['the status changed under it', { count: 0 }],
    ['the row is gone', { current: null }],
  ] as const)(
    'move is a 409 when %s (lost race), with no event',
    async (_n, opts) => {
      const { service, tx } = setup(pending, opts);
      await expect(service.reject(boss, 'id', 'x')).rejects.toThrow(
        ConflictException,
      );
      expect(tx.incentiveEvent.create).not.toHaveBeenCalled();
    },
  );
});

describe('IncentivesService, list raises for the caller agency only', () => {
  const agencyId = '00000000-0000-4000-8000-000000000001';
  function setupWith(raise: ReturnType<typeof vi.fn>) {
    const prisma = {
      $transaction: () => Promise.resolve([[], 0, []]),
      incentive: {
        findMany: vi.fn(() => Promise.resolve([])),
        count: vi.fn(() => Promise.resolve(0)),
        groupBy: vi.fn(() => Promise.resolve([])),
        aggregate: vi.fn(() =>
          Promise.resolve({ _sum: { amountPaise: null } }),
        ),
      },
    };
    const forecastOnReceipts = vi.fn(() => Promise.resolve());
    const service = new IncentivesService(
      prisma as never,
      { raise, forecastOnReceipts } as never,
      {} as never,
    );
    const error = vi.fn();
    (service as unknown as { logger: { error: () => void } }).logger.error =
      error;
    return { service, prisma, error, forecastOnReceipts };
  }
  function setup(raise: ReturnType<typeof vi.fn>) {
    return setupWith(raise).service;
  }
  const query = { page: 1, pageSize: 20 } as never;
  const now = new Date('2026-11-25T06:00:00.000Z');

  it.each(['BOSS', 'MANAGER'] as const)(
    '%s list sweeps with the agency id',
    async (role) => {
      const raise = vi.fn().mockResolvedValue({ raised: 0, noFee: 0 });
      await setup(raise).list(
        { agencyId, id: 'u', name: 'Deepa', role },
        query,
        now,
      );
      // The whole agency: no recipient filter.
      expect(raise).toHaveBeenCalledWith(agencyId, now);
      expect(raise.mock.calls[0]).toHaveLength(2);
    },
  );

  // T-2497, D-22497: a Team Lead's or Recruiter's own read raises their own matured rows, so nothing waits for an approver.
  it.each(['RECRUITER', 'TL'] as const)(
    '%s list raises only its own rows, once per read',
    async (role) => {
      const raise = vi.fn().mockResolvedValue({ raised: 1, noFee: 0 });
      const service = setup(raise);
      const me = { agencyId, id: 'me', name: 'Deepa', role };
      await service.list(me, query, now);
      expect(raise).toHaveBeenCalledTimes(1);
      expect(raise).toHaveBeenCalledWith(agencyId, now, {
        recipient: { id: 'me', role },
      });
      // The raiser is idempotent, so a second read simply sweeps again and raises nothing twice.
      await service.list(me, query, now);
      expect(raise).toHaveBeenCalledTimes(2);
      expect(raise).toHaveBeenLastCalledWith(agencyId, now, {
        recipient: { id: 'me', role },
      });
    },
  );

  it.each(['RECRUITER', 'TL'] as const)(
    '%s earnings raises only its own rows, once per read',
    async (role) => {
      const raise = vi.fn().mockResolvedValue({ raised: 1, noFee: 0 });
      const { service, prisma } = setupWith(raise);
      const me = { agencyId, id: 'me', role };
      await service.earnings(me, now);
      expect(raise).toHaveBeenCalledTimes(1);
      expect(raise).toHaveBeenCalledWith(agencyId, now, {
        recipient: { id: 'me', role },
      });
      // The raise runs before the read, so the summary counts the rows it just wrote.
      const raiseOrder = raise.mock.invocationCallOrder[0] ?? 0;
      const readOrder = prisma.incentive.findMany.mock.invocationCallOrder[0];
      expect(readOrder).toBeGreaterThan(raiseOrder);
      expect(prisma.incentive.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ recipientId: 'me' }) as unknown,
        }),
      );
      await service.earnings(me, now);
      expect(raise).toHaveBeenCalledTimes(2);
    },
  );

  it('Accounts list raises nothing', async () => {
    const raise = vi.fn();
    await setup(raise).list(
      { agencyId, id: 'u', name: 'Deepa', role: 'ACCOUNTS' },
      query,
      now,
    );
    expect(raise).not.toHaveBeenCalled();
  });

  it.each(['BOSS', 'MANAGER', 'ACCOUNTS'] as const)(
    '%s earnings raises nothing (an approver sweeps on the list, Accounts never)',
    async (role) => {
      const raise = vi.fn();
      const summary = await setupWith(raise).service.earnings(
        { agencyId, id: 'u', role },
        now,
      );
      expect(raise).not.toHaveBeenCalled();
      expect(summary.asOf).toBe('2026-11-25');
    },
  );

  it.each(['RECRUITER', 'TL', 'MANAGER'] as const)(
    '%s list never raises for another agency',
    async (role) => {
      const raise = vi.fn().mockResolvedValue({ raised: 0, noFee: 0 });
      await setup(raise).list(
        { agencyId, id: 'me', name: 'Deepa', role },
        query,
        now,
      );
      for (const call of raise.mock.calls as unknown[][]) {
        expect(call[0]).toBe(agencyId);
      }
    },
  );

  it('a failing own-row raise does not fail a Recruiter list, and is logged', async () => {
    const raise = vi.fn().mockRejectedValue(new TypeError('boom'));
    const { service, error } = setupWith(raise);
    const page = await service.list(
      { agencyId, id: 'me', name: 'Deepa', role: 'RECRUITER' },
      query,
      now,
    );
    expect(page).toMatchObject({ items: [], total: 0, page: 1, pageSize: 20 });
    expect(error).toHaveBeenCalledWith('Incentive raise failed: TypeError');
  });

  it('a failing own-row raise does not fail TL earnings, and is logged', async () => {
    const raise = vi.fn().mockRejectedValue(new Error('boom'));
    const { service, error, forecastOnReceipts } = setupWith(raise);
    const summary = await service.earnings(
      { agencyId, id: 'me', role: 'TL' },
      now,
    );
    expect(summary).toMatchObject({ asOf: '2026-11-25', adjustedPaise: -0 });
    expect(forecastOnReceipts).toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith('Incentive raise failed: Error');
  });

  it('a raise rejecting with a non-Error is logged as unknown', async () => {
    const raise = vi.fn().mockRejectedValue('boom');
    const { service, error } = setupWith(raise);
    await service.earnings({ agencyId, id: 'me', role: 'RECRUITER' }, now);
    expect(error).toHaveBeenCalledWith('Incentive raise failed: unknown');
  });

  it('a failing sweep does not fail the list', async () => {
    const raise = vi.fn().mockRejectedValue(new Error('boom'));
    const page = await setup(raise).list(
      { agencyId, id: 'u', name: 'Deepa', role: 'BOSS' },
      query,
      now,
    );
    expect(page.items).toEqual([]);
  });

  /** A raise held open until `release` is called, so reads can overlap it. */
  function heldRaise() {
    const waiting: (() => void)[] = [];
    const raise = vi.fn(
      () =>
        new Promise<{ raised: number; noFee: number }>((resolve) => {
          waiting.push(() => resolve({ raised: 1, noFee: 0 }));
        }),
    );
    return { raise, release: () => waiting.splice(0).forEach((r) => r()) };
  }

  // The incentives tab fires the list and earnings together: one sweep serves both (T-2497).
  it.each(['RECRUITER', 'TL'] as const)(
    '%s list and earnings fired together share one sweep, and both read after it',
    async (role) => {
      const { raise, release } = heldRaise();
      const { service, prisma } = setupWith(raise);
      const me = { agencyId, id: 'me', name: 'Deepa', role };
      const list = service.list(me, query, now);
      const earnings = service.earnings(me, now);
      await Promise.resolve();
      expect(raise).toHaveBeenCalledTimes(1);
      // Neither read runs before the sweep it waits on has finished.
      expect(prisma.incentive.findMany).not.toHaveBeenCalled();
      release();
      await Promise.all([list, earnings]);
      expect(raise).toHaveBeenCalledTimes(1);
      expect(raise).toHaveBeenCalledWith(agencyId, now, {
        recipient: { id: 'me', role },
      });
      expect(prisma.incentive.findMany).toHaveBeenCalled();
      // Once it has finished, the next read starts a fresh sweep.
      const next = service.earnings(me, now);
      expect(raise).toHaveBeenCalledTimes(2);
      release();
      await next;
    },
  );

  it('two recipients of the same agency, or an approver, never share a sweep', async () => {
    const { raise, release } = heldRaise();
    const { service } = setupWith(raise);
    const reads = Promise.all([
      service.earnings({ agencyId, id: 'me', role: 'RECRUITER' }, now),
      service.earnings({ agencyId, id: 'other', role: 'RECRUITER' }, now),
      service.list(
        { agencyId, id: 'u', name: 'Deepa', role: 'BOSS' },
        query,
        now,
      ),
    ]);
    expect(raise).toHaveBeenCalledTimes(3);
    release();
    await reads;
    expect(raise.mock.calls).toEqual([
      [agencyId, now, { recipient: { id: 'me', role: 'RECRUITER' } }],
      [agencyId, now, { recipient: { id: 'other', role: 'RECRUITER' } }],
      [agencyId, now],
    ]);
  });

  it('two approvers of the same agency share one agency sweep', async () => {
    const { raise, release } = heldRaise();
    const { service } = setupWith(raise);
    const reads = Promise.all([
      service.list(
        { agencyId, id: 'a', name: 'Deepa', role: 'BOSS' },
        query,
        now,
      ),
      service.list(
        { agencyId, id: 'b', name: 'Deepa', role: 'MANAGER' },
        query,
        now,
      ),
    ]);
    await Promise.resolve();
    release();
    await reads;
    expect(raise).toHaveBeenCalledTimes(1);
    expect(raise).toHaveBeenCalledWith(agencyId, now);
  });

  it('a failed shared sweep is logged once, fails neither read and is not kept', async () => {
    const raise = vi.fn().mockRejectedValue(new Error('boom'));
    const { service, error } = setupWith(raise);
    const me = {
      agencyId,
      id: 'me',
      name: 'Deepa',
      role: 'RECRUITER',
    } as const;
    const [page, summary] = await Promise.all([
      service.list(me, query, now),
      service.earnings(me, now),
    ]);
    expect(page.items).toEqual([]);
    expect(summary.asOf).toBe('2026-11-25');
    expect(raise).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(1);
    // The failure is not cached: the next read tries again.
    raise.mockResolvedValue({ raised: 0, noFee: 0 });
    await service.list(me, query, now);
    expect(raise).toHaveBeenCalledTimes(2);
  });

  it('refresh sweeps with the caller agency id', async () => {
    const result = { raised: 2, noFee: 1 };
    const raise = vi.fn().mockResolvedValue(result);
    expect(await setup(raise).refresh({ agencyId }, now)).toBe(result);
    expect(raise).toHaveBeenCalledWith(agencyId, now);
  });
});

describe('IncentivesService.expected (T-2514, D-22514)', () => {
  const caller = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: 'rec',
    name: 'Deepa',
    role: 'RECRUITER',
  } as const;
  const now = new Date('2026-12-16T06:00:00.000Z');
  const SCOPE = { id: { in: ['scope'] } };
  const LINE = { ruleName: 'Flat rule', amountPaise: 100_000 };

  function setup(ids: string[], total = ids.length) {
    const order: string[] = [];
    const findMany = vi.fn(() => {
      order.push('read');
      return Promise.resolve(
        ids.map((id) => ({
          id,
          joiningDate: new Date('2026-12-05T00:00:00.000Z'),
          submission: { candidate: { id: `c-${id}`, code: 7, name: 'Deepa' } },
        })),
      );
    });
    const count = vi.fn(() => Promise.resolve(total));
    const raise = vi.fn(() => {
      order.push('raise');
      return Promise.resolve(0);
    });
    const prisma = {
      joining: { findMany, count },
      $transaction: (reads: Promise<unknown>[]) => Promise.all(reads),
    };
    const revisions = {};
    vi.mocked(loadExpectedJoiningsWhere)
      .mockReset()
      .mockResolvedValue(SCOPE as never);
    vi.mocked(expectedIncentivesOf)
      .mockReset()
      .mockResolvedValue(new Map([['j-1', [LINE as never]]]));
    const service = new IncentivesService(
      prisma as never,
      { raise } as never,
      revisions as never,
    );
    return { service, prisma, revisions, findMany, count, order };
  }

  it('raises what fell due first, then pages the joinings and prices only that page', async () => {
    const m = setup(['j-1', 'j-2'], 45);
    const res = await m.service.expected(
      caller,
      { page: 2, pageSize: 20 },
      now,
    );
    expect(m.order).toEqual(['raise', 'read']);
    expect(loadExpectedJoiningsWhere).toHaveBeenCalledWith(
      m.prisma,
      m.revisions,
      caller,
      now,
    );
    expect(m.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [SCOPE] },
        orderBy: [{ joiningDate: 'asc' }, { id: 'asc' }],
        skip: 20,
        take: 20,
      }),
    );
    expect(m.count).toHaveBeenCalledWith({ where: { AND: [SCOPE] } });
    expect(expectedIncentivesOf).toHaveBeenCalledTimes(1);
    expect(expectedIncentivesOf).toHaveBeenCalledWith(
      m.prisma,
      m.revisions,
      caller,
      ['j-1', 'j-2'],
      now,
      readsIncentiveOf,
    );
    expect(res).toEqual({
      items: [
        {
          joiningId: 'j-1',
          candidate: { id: 'c-j-1', code: 7, name: 'Deepa' },
          joiningDate: '2026-12-05',
          lines: [LINE],
        },
        expect.objectContaining({ joiningId: 'j-2', lines: [] }),
      ],
      total: 45,
      page: 2,
      pageSize: 20,
    });
  });

  it('searches the candidate, the Recruiter and the Team Lead, inside the scope', async () => {
    const m = setup([]);
    const res = await m.service.expected(
      caller,
      { page: 1, pageSize: 20, q: 'deep' },
      now,
    );
    const name = { contains: 'deep', mode: 'insensitive' };
    const where = {
      AND: [
        SCOPE,
        {
          OR: [
            { submission: { candidate: { name } } },
            { submission: { owner: { name } } },
            { submission: { owner: { reportsTo: { name } } } },
          ],
        },
      ],
    };
    expect(m.findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
    expect(m.count).toHaveBeenCalledWith({ where });
    expect(res).toEqual({ items: [], total: 0, page: 1, pageSize: 20 });
  });
});

describe('IncentivesService.list, when each row is paid (T-2563)', () => {
  const agencyId = '00000000-0000-4000-8000-000000000001';
  const now = new Date('2026-11-25T06:00:00.000Z');
  const line = (settledPaise: number) => ({
    invoice: { totalPaise: 1_000, settledPaise, offsetPaise: 0 },
  });
  const joining = (invoiceLines: unknown[], replacementCases: Row[] = []) => ({
    joiningDate: new Date('2026-10-01T00:00:00.000Z'),
    activeSince: null,
    droppedOn: null,
    invoiceLines,
    replacementCases,
    submission: {
      invoiceLines: [],
      candidate: { id: 'c', code: 1, name: 'Deepa' },
    },
  });
  const base = {
    id: 'id',
    status: 'PENDING',
    amountPaise: 100,
    joining: joining([]) as Row | null,
    month: new Date('2026-10-01T00:00:00.000Z'),
    dueOn: new Date('2026-12-01T00:00:00.000Z'),
    receiptOn: null,
    paidOn: null,
    payslip: null,
    heldAt: null,
    createdAt: now,
  };
  async function listOne(over: Row, role: 'RECRUITER' | 'TL' = 'RECRUITER') {
    const findMany = vi.fn((_args: { select: unknown; where: unknown }) =>
      Promise.resolve([{ ...base, ...over }]),
    );
    const tx = {
      incentive: {
        findMany,
        count: () => Promise.resolve(1),
        groupBy: () => Promise.resolve([]),
      },
    };
    const service = new IncentivesService(
      {
        $transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
      } as never,
      { raise: () => Promise.resolve({ raised: 0, noFee: 0 }) } as never,
      {} as never,
    );
    const caller = { agencyId, id: 'me', name: 'Deepa', role };
    const page = await service.list(
      caller,
      { page: 1, pageSize: 20 } as never,
      now,
    );
    return { item: page.items[0], args: findMany.mock.calls[0]?.[0] };
  }

  const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
  it.each<[string, Row, string | null]>([
    ['the client is not invoiced', {}, 'EXPECTED'],
    [
      'the client has paid only a part',
      { status: 'APPROVED', joining: joining([line(999)]) },
      'EXPECTED',
    ],
    [
      'the client has not paid and the terms day has passed',
      { dueOn: day('2026-11-01') },
      'EXPECTED',
    ],
    ['the client has paid', { joining: joining([line(1_000)]) }, 'DUE'],
    [
      'it falls due today',
      { joining: joining([line(1_000)]), dueOn: day('2026-11-25') },
      'DUE',
    ],
    [
      'the client has paid and the due day has passed',
      { joining: joining([line(1_000)]), dueOn: day('2026-11-24') },
      'OVERDUE',
    ],
    [
      'the client paid for the replacement in the seat',
      {
        joining: joining(
          [],
          [{ replacementJoining: joining([line(1_000)]) } as Row],
        ),
      },
      'DUE',
    ],
    [
      'it is released by a client receipt',
      { receiptOn: day('2026-11-20') },
      'DUE',
    ],
    ['it is a monthly slab row', { joining: null }, 'DUE'],
    ['it is on hold', { heldAt: now }, 'HELD'],
    ['it is paid', { status: 'PAID' }, 'RECEIVED'],
    ['it is rejected', { status: 'REJECTED' }, null],
    ['it is cancelled', { status: 'CANCELLED' }, null],
    ['it is lapsed', { status: 'LAPSED' }, null],
  ])('payoutBucket when %s', async (_name, over, bucket) => {
    expect((await listOne(over)).item?.payoutBucket).toBe(bucket);
  });

  it('sends the payslip with its bank day, and never the invoice or disbursement rows', async () => {
    const { item, args } = await listOne({
      status: 'PAID',
      payslip: {
        id: 'slip',
        code: 4,
        archivedAt: null,
        disbursementState: 'PAID',
        disbursements: [{ paidOn: day('2026-11-20') }],
      },
    });
    expect(item?.payslip).toEqual({
      id: 'slip',
      code: 4,
      state: 'PAID',
      paidOn: '2026-11-20',
    });
    expect(item?.paidOn).toBeNull();
    expect(item).not.toHaveProperty('joining');
    // Only live lines of issued invoices say whether the client has paid.
    expect(args?.select).toMatchObject({
      joining: {
        select: {
          invoiceLines: {
            where: { archivedAt: null, invoice: { status: 'ISSUED' } },
          },
          replacementCases: { where: { status: 'FULFILLED' } },
        },
      },
    });
  });

  it('keeps the scope of the caller: a Recruiter reads their own rows only', async () => {
    const { args } = await listOne({});
    expect(args?.where).toEqual({ AND: [{ recipientId: 'me' }] });
  });

  it('keeps the hand payment day and no payslip on a row paid by hand', async () => {
    const { item } = await listOne({
      status: 'PAID',
      paidOn: day('2026-11-18'),
    });
    expect(item).toMatchObject({ paidOn: '2026-11-18', payslip: null });
  });
});

describe('IncentivesService.list for one candidate (T-2138)', () => {
  const agencyId = '00000000-0000-4000-8000-000000000001';
  const now = new Date('2026-11-24T19:00:00.000Z');
  async function listFor(role: Role, candidateId?: string) {
    vi.mocked(slabIncentiveIdsOf).mockClear();
    const findMany = vi.fn((_args: { where: unknown }) => Promise.resolve([]));
    const count = vi.fn((_args: { where: unknown }) => Promise.resolve(0));
    const tx = {
      incentive: { findMany, count, groupBy: () => Promise.resolve([]) },
    };
    const prisma = {
      $transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    };
    const revisions = {};
    const caller = {
      agencyId,
      id: 'me',
      name: 'Deepa',
      role,
      reportsToId: null,
    };
    await new IncentivesService(
      prisma as never,
      { raise: () => Promise.resolve({ raised: 0, noFee: 0 }) } as never,
      revisions as never,
    ).list(caller, { page: 1, pageSize: 20, candidateId } as never, now);
    expect(count.mock.calls[0]?.[0].where).toEqual(
      findMany.mock.calls[0]?.[0].where,
    );
    return {
      caller,
      prisma,
      revisions,
      where: findMany.mock.calls[0]?.[0].where,
    };
  }

  it.each(ROLES)(
    'reads the joinings’ and the slabs’ rows inside the scope of %s',
    async (role) => {
      const { caller, prisma, where } = await listFor(role, 'cand');
      expect(where).toEqual({
        AND: [
          incentiveScope(caller),
          {
            OR: [
              { joining: { submission: { candidateId: 'cand' } } },
              { id: { in: ['slab-1'] } },
            ],
          },
        ],
      });
      expect(slabIncentiveIdsOf).toHaveBeenCalledExactlyOnceWith(
        prisma,
        { id: 'cand', agencyId },
        expect.any(Function),
      );
    },
  );

  it('settles the seats with the claims of the agency on the India day', async () => {
    const { prisma, revisions } = await listFor('BOSS', 'cand');
    const linked = new Map();
    await vi.mocked(slabIncentiveIdsOf).mock.calls[0]?.[2](linked);
    expect(claimSeats).toHaveBeenLastCalledWith(
      prisma,
      revisions,
      agencyId,
      linked,
      '2026-11-25',
    );
  });

  it('looks for no slab rows without a candidate', async () => {
    const { caller, where } = await listFor('BOSS');
    expect(where).toEqual({ AND: [incentiveScope(caller)] });
    expect(slabIncentiveIdsOf).not.toHaveBeenCalled();
  });
});
