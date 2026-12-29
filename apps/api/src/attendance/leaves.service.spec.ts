import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import type { EmployeeType, LeaveStatus, Role } from '@fa/shared';
import type { ListLeavesQuery } from './dto/list-leaves.query.js';
import type { LeavePolicyService } from '../leave-policy/leave-policy.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  canCancelLeave,
  canDecideLeave,
  leaveAskedMessage,
  calendarDays,
  overBalanceMessage,
  leaveDecidedMessage,
  leaveCancelledMessage,
  LeavesService,
} from './leaves.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OTHER = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const TYPE = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const LEAVE = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const as = (role: Role) => ({
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  name: 'Deepa',
  role,
});

describe('canDecideLeave', () => {
  it('lets the Owner decide anyone’s leave, their own included', () => {
    expect(canDecideLeave(as('BOSS'), { id: OTHER, reportsToId: OTHER })).toBe(
      true,
    );
    expect(canDecideLeave(as('BOSS'), { id: ME, reportsToId: null })).toBe(
      true,
    );
  });

  it.each<Role>(['MANAGER', 'TL'])(
    'lets a %s decide only for a direct report',
    (role) => {
      expect(canDecideLeave(as(role), { id: OTHER, reportsToId: ME })).toBe(
        true,
      );
      expect(canDecideLeave(as(role), { id: OTHER, reportsToId: OTHER })).toBe(
        false,
      );
      expect(canDecideLeave(as(role), { id: ME, reportsToId: OTHER })).toBe(
        false,
      );
    },
  );
});

describe('canCancelLeave', () => {
  const leave = (status: LeaveStatus, startDate = '2026-10-20') => ({
    userId: ME,
    status,
    startDate,
  });

  it('lets the person cancel pending leave, or approved leave before it starts', () => {
    expect(
      canCancelLeave(
        as('RECRUITER'),
        leave('PENDING', '2026-10-01'),
        '2026-10-10',
      ),
    ).toBe(true);
    expect(
      canCancelLeave(as('RECRUITER'), leave('APPROVED'), '2026-10-10'),
    ).toBe(true);
  });

  it('refuses leave that has started, is closed, or is someone else’s', () => {
    expect(
      canCancelLeave(
        as('RECRUITER'),
        leave('APPROVED', '2026-10-10'),
        '2026-10-10',
      ),
    ).toBe(false);
    expect(
      canCancelLeave(as('RECRUITER'), leave('REJECTED'), '2026-10-10'),
    ).toBe(false);
    expect(
      canCancelLeave(as('RECRUITER'), leave('CANCELLED'), '2026-10-10'),
    ).toBe(false);
    expect(
      canCancelLeave(
        as('BOSS'),
        { ...leave('PENDING'), userId: OTHER },
        '2026-10-10',
      ),
    ).toBe(false);
  });
});

describe('calendarDays', () => {
  it('counts both the first and the last day', () => {
    const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
    expect(calendarDays(day('2026-10-20'), day('2026-10-20'))).toBe(1);
    expect(calendarDays(day('2026-10-28'), day('2026-11-03'))).toBe(7);
  });
});

describe('overBalanceMessage (T-419, T-762)', () => {
  const casual = { name: 'Casual', paid: true };

  it('lets a request that fits the allowance through', () => {
    expect(overBalanceMessage(casual, 10, 8, 2, 2026)).toBeNull();
    expect(overBalanceMessage(casual, 10, 0, 10, 2026)).toBeNull();
  });

  it('refuses one over the allowance with what is left', () => {
    expect(overBalanceMessage(casual, 10, 8, 3, 2026)).toBe(
      'You have 2 of 10 days of Casual left for 2026, and this leave needs 3.',
    );
    expect(overBalanceMessage(casual, 10, 12, 1, 2026)).toBe(
      'You have 0 of 10 days of Casual left for 2026, and this leave needs 1.',
    );
  });

  it('counts an allowance with carried-over or pro-rated half days', () => {
    expect(overBalanceMessage(casual, 12.5, 12, 1, 2026)).toBe(
      'You have 0.5 of 12.5 days of Casual left for 2026, and this leave needs 1.',
    );
    expect(overBalanceMessage(casual, 12.5, 12, 0.5, 2026)).toBeNull();
  });

  it('never refuses an unpaid type or a type with no cap', () => {
    expect(
      overBalanceMessage({ ...casual, paid: false }, 10, 99, 99, 2026),
    ).toBeNull();
    expect(overBalanceMessage(casual, null, 99, 99, 2026)).toBeNull();
  });
});

describe('leave notification sentences (T-418)', () => {
  it('tells the approver who asked, for which days and how many', () => {
    expect(leaveAskedMessage('Deepa', '2026-10-20', '2026-10-21', 2)).toBe(
      'Deepa asked for leave: 20 Oct 2026 to 21 Oct 2026 (2 days)',
    );
    expect(leaveAskedMessage('Deepa', '2026-10-20', '2026-10-20', 1)).toBe(
      'Deepa asked for leave: 20 Oct 2026 (1 day)',
    );
  });

  it('tells the person who decided, and the reason when there is one', () => {
    expect(
      leaveDecidedMessage(
        'Deepa',
        'APPROVED',
        '2026-10-20',
        '2026-10-20',
        null,
      ),
    ).toBe('Deepa approved your leave: 20 Oct 2026');
    expect(
      leaveDecidedMessage(
        'Deepa',
        'REJECTED',
        '2026-10-20',
        '2026-10-22',
        'Quarter end',
      ),
    ).toBe(
      'Deepa rejected your leave: 20 Oct 2026 to 22 Oct 2026. Quarter end',
    );
  });
});

describe('LeavesService', () => {
  const row = (status: LeaveStatus, userId = OTHER, reportsToId = ME) => ({
    id: LEAVE,
    code: 1,
    startDate: new Date('2026-10-20T00:00:00.000Z'),
    endDate: new Date('2026-10-21T00:00:00.000Z'),
    reason: 'Family function',
    halfDays: 4,
    startHalf: false,
    endHalf: false,
    leaveType: {
      id: 'type-1',
      name: 'General',
      paid: true,
      yearlyAllowanceDays: null,
      carryForwardDays: 0,
      prorateFirstYear: false,
      appliesToEmployeeTypes: [] as EmployeeType[],
    },
    status,
    createdAt: new Date('2026-10-10T04:00:00.000Z'),
    user: {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: userId,
      name: 'Deepa',
      role: 'RECRUITER',
      reportsToId,
    },
    statusChanges: [],
  });

  function service(found: ReturnType<typeof row> | null) {
    const prisma = {
      leaveRequest: { findFirst: vi.fn().mockResolvedValue(found) },
      $transaction: vi.fn(),
    };
    return {
      leaves: new LeavesService(
        prisma as unknown as PrismaService,
        {} as unknown as LeavePolicyService,
      ),
      prisma,
    };
  }

  it('refuses dates in the wrong order or a request over 31 days (400)', async () => {
    const { leaves, prisma } = service(null);
    await expect(
      leaves.create(as('RECRUITER'), {
        leaveTypeId: TYPE,
        startDate: '2026-10-21',
        endDate: '2026-10-20',
        reason: 'x',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      leaves.create(as('RECRUITER'), {
        leaveTypeId: TYPE,
        startDate: '2026-10-01',
        endDate: '2026-11-01',
        reason: 'x',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a TL deciding their own leave (403)', async () => {
    const { leaves } = service(row('PENDING', ME, OTHER));
    await expect(
      leaves.decide(as('TL'), LEAVE, 'APPROVED', null),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses deciding leave that is no longer pending (409)', async () => {
    const { leaves, prisma } = service(row('APPROVED'));
    await expect(
      leaves.decide(as('TL'), LEAVE, 'REJECTED', 'No'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses cancelling someone else’s leave (403)', async () => {
    const { leaves } = service(row('PENDING'));
    await expect(leaves.cancel(as('TL'), LEAVE, null)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});

describe('leaveCancelledMessage (T-423)', () => {
  it('names the person and the range', () => {
    expect(leaveCancelledMessage('Deepa', '2026-10-20', '2026-10-20')).toBe(
      'Deepa cancelled their leave: 20 Oct 2026',
    );
    expect(leaveCancelledMessage('Deepa', '2026-10-20', '2026-10-22')).toBe(
      'Deepa cancelled their leave: 20 Oct 2026 to 22 Oct 2026',
    );
  });
});

describe('LeavesService flows', () => {
  const NOW = new Date('2026-10-12T05:00:00Z');
  const MANAGER = '11111111-1111-4111-8111-111111111111';
  const leaveType = {
    id: TYPE,
    name: 'Casual',
    paid: true,
    yearlyAllowanceDays: 12 as number | null,
    carryForwardDays: 0,
    prorateFirstYear: false,
    appliesToEmployeeTypes: [] as EmployeeType[],
  };
  const row = (
    status: LeaveStatus,
    over: { userId?: string; reportsToId?: string | null } = {},
  ) => ({
    id: LEAVE,
    code: 7,
    startDate: new Date('2026-10-20T00:00:00.000Z'),
    endDate: new Date('2026-10-21T00:00:00.000Z'),
    reason: 'Family function',
    halfDays: 4,
    startHalf: false,
    endHalf: false,
    leaveType,
    status,
    createdAt: new Date('2026-10-10T04:00:00.000Z'),
    user: {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: over.userId ?? OTHER,
      name: 'Deepa',
      role: 'RECRUITER',
      reportsToId: over.reportsToId === undefined ? ME : over.reportsToId,
    },
    statusChanges: [
      {
        id: 's1',
        fromStatus: null,
        toStatus: 'PENDING',
        note: null,
        createdAt: new Date('2026-10-10T04:00:00.000Z'),
        changedBy: {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: OTHER,
          name: 'Deepa',
          role: 'RECRUITER',
        },
      },
    ],
  });

  function build(found: ReturnType<typeof row> | null) {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      $executeRaw: vi.fn().mockResolvedValue(1),
      leaveType: {
        findFirst: vi.fn().mockResolvedValue(leaveType),
        // what an approval reads again under the lock: by default the rules the row was read with
        findUniqueOrThrow: vi
          .fn()
          .mockResolvedValue(found ? found.leaveType : leaveType),
      },
      leaveRequest: {
        aggregate: vi.fn().mockResolvedValue({ _sum: { halfDays: 0 } }),
        groupBy: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: LEAVE }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      user: {
        findMany: vi.fn().mockResolvedValue([]),
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          employeeType: 'FULL_TIME',
          joiningDate: null,
          reportsTo: { id: MANAGER, archivedAt: null },
        }),
      },
      leaveStatusChange: { create: vi.fn() },
      notification: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const prisma = {
      leaveRequest: {
        findFirst: vi.fn().mockResolvedValue(found),
        findMany: vi.fn().mockReturnValue('rows-query'),
        count: vi.fn().mockReturnValue('count-query'),
        groupBy: vi.fn(),
      },
      leaveType: {
        findMany: vi.fn().mockReturnValue('types-query'),
        count: vi.fn().mockReturnValue('types-count'),
      },
      user: {
        findUnique: vi.fn(),
        findUniqueOrThrow: vi
          .fn()
          .mockResolvedValue({ employeeType: 'FULL_TIME', joiningDate: null }),
      },
      $transaction: vi.fn(),
    };
    prisma.$transaction.mockImplementation((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (c: typeof tx) => Promise<unknown>)(tx)
        : Promise.resolve([]),
    );
    const policy = {
      rules: vi.fn().mockResolvedValue({
        weeklyOffs: [0],
        holidays: new Map<string, string>(),
      }),
    };
    return {
      tx,
      prisma,
      policy,
      leaves: new LeavesService(
        prisma as unknown as PrismaService,
        policy as unknown as LeavePolicyService,
      ),
    };
  }

  const ask = {
    leaveTypeId: TYPE,
    startDate: '2026-10-20',
    endDate: '2026-10-21',
    reason: 'Family function',
  };

  /** A leave type row as the rules select returns it. */
  const rules = (over: Record<string, unknown>) => ({
    id: 'x',
    name: 'X',
    paid: true,
    yearlyAllowanceDays: null,
    carryForwardDays: 0,
    prorateFirstYear: false,
    appliesToEmployeeTypes: [] as EmployeeType[],
    ...over,
  });

  describe('balances', () => {
    it('reports the allowance, approved days used and what is left, null without a cap', async () => {
      const { prisma, leaves } = build(null);
      prisma.$transaction.mockResolvedValueOnce([
        [
          rules({ id: 'a', name: 'Casual', yearlyAllowanceDays: 12 }),
          rules({ id: 'b', name: 'Unpaid', paid: false }),
          rules({ id: 'c', name: 'Over', yearlyAllowanceDays: 3 }),
          rules({ id: 'd', name: 'Free', yearlyAllowanceDays: null }),
        ],
        4,
      ]);
      prisma.leaveRequest.groupBy.mockResolvedValue([
        { leaveTypeId: 'a', _sum: { halfDays: 8 } },
        { leaveTypeId: 'c', _sum: { halfDays: 10 } },
        { leaveTypeId: 'd', _sum: { halfDays: null } },
      ]);
      const res = await leaves.balances(
        as('RECRUITER'),
        { page: 1, pageSize: 20 },
        NOW,
      );
      expect(res.items.map((i) => i.year)).toEqual([2026, 2026, 2026, 2026]);
      expect(
        res.items.map((i) => [i.allowanceDays, i.usedDays, i.remainingDays]),
      ).toEqual([
        [12, 4, 8],
        [null, 0, null],
        [3, 5, 0],
        [null, 0, null],
      ]);
      expect(res).toMatchObject({ total: 4, page: 1, pageSize: 20 });
      expect(prisma.leaveRequest.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            userId: ME,
            status: 'APPROVED',
          }) as unknown,
        }),
      );
    });
  });

  describe('balances with carry-forward and pro-rating (T-762)', () => {
    it('adds last year’s unused days up to the limit and shows the carried part', async () => {
      const { prisma, leaves } = build(null);
      prisma.$transaction.mockResolvedValueOnce([
        [rules({ id: 'a', yearlyAllowanceDays: 12, carryForwardDays: 5 })],
        1,
      ]);
      prisma.user.findUniqueOrThrow.mockResolvedValue({
        employeeType: 'FULL_TIME',
        joiningDate: new Date('2020-01-01T00:00:00.000Z'),
      });
      // this year: 3 days used; last year: 9 days used of 12 -> 3 unused, under the limit of 5
      prisma.leaveRequest.groupBy.mockImplementation(
        (args: { where: { startDate: { gte: Date } } }) =>
          Promise.resolve([
            {
              leaveTypeId: 'a',
              _sum: {
                halfDays:
                  args.where.startDate.gte.getUTCFullYear() === 2026 ? 6 : 18,
              },
            },
          ]),
      );
      const res = await leaves.balances(
        as('RECRUITER'),
        { page: 1, pageSize: 20 },
        NOW,
      );
      expect(res.items[0]).toMatchObject({
        allowanceDays: 15,
        carriedDays: 3,
        usedDays: 3,
        remainingDays: 12,
      });
    });

    it('pro-rates the allowance of a person who joined this year and carries nothing to them', async () => {
      const { prisma, leaves } = build(null);
      prisma.$transaction.mockResolvedValueOnce([
        [
          rules({
            id: 'a',
            yearlyAllowanceDays: 12,
            carryForwardDays: 5,
            prorateFirstYear: true,
          }),
        ],
        1,
      ]);
      prisma.user.findUniqueOrThrow.mockResolvedValue({
        employeeType: 'FULL_TIME',
        joiningDate: new Date('2026-07-15T00:00:00.000Z'),
      });
      prisma.leaveRequest.groupBy.mockResolvedValue([]);
      const res = await leaves.balances(
        as('RECRUITER'),
        { page: 1, pageSize: 20 },
        NOW,
      );
      expect(res.items[0]).toMatchObject({
        allowanceDays: 6,
        carriedDays: 0,
        usedDays: 0,
        remainingDays: 6,
      });
    });

    it('lists only the types open to the caller’s employee type', async () => {
      const { prisma, leaves } = build(null);
      prisma.user.findUniqueOrThrow.mockResolvedValue({
        employeeType: 'INTERN',
        joiningDate: null,
      });
      prisma.$transaction.mockResolvedValueOnce([[], 0]);
      prisma.leaveRequest.groupBy.mockResolvedValue([]);
      await leaves.balances(as('RECRUITER'), { page: 1, pageSize: 20 }, NOW);
      expect(prisma.leaveType.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            agencyId: as('RECRUITER').agencyId,
            active: true,
            OR: [
              { appliesToEmployeeTypes: { isEmpty: true } },
              { appliesToEmployeeTypes: { has: 'INTERN' } },
            ],
          },
        }),
      );
    });
  });

  describe('list', () => {
    const query = (over: Partial<ListLeavesQuery> = {}) =>
      Object.assign({ page: 1, pageSize: 10 }, over) as ListLeavesQuery;

    it('maps rows with the decide and cancel flags and pages them', async () => {
      const { prisma, leaves } = build(null);
      prisma.$transaction.mockResolvedValueOnce([
        [row('PENDING'), row('PENDING', { userId: ME, reportsToId: OTHER })],
        2,
      ]);
      const res = await leaves.list(as('TL'), query(), NOW);
      expect(res.total).toBe(2);
      expect(res.items[0]).toMatchObject({
        id: LEAVE,
        startDate: '2026-10-20',
        endDate: '2026-10-21',
        person: {
          id: OTHER,
          name: 'Deepa',
          role: 'RECRUITER',
        },
        canDecide: true,
        canCancel: false,
        history: [{ id: 's1', createdAt: '2026-10-10T04:00:00.000Z' }],
      });
      // my own pending leave: I may cancel it, I may not decide it
      expect(res.items[1]).toMatchObject({ canDecide: false, canCancel: true });
    });

    it('filters to the pending leave a non-Owner decides, plus status, person and search', async () => {
      const { prisma, leaves } = build(null);
      prisma.$transaction.mockResolvedValueOnce([[], 0]);
      await leaves.list(
        as('MANAGER'),
        query({ toDecide: true, status: 'PENDING', userId: OTHER, q: 'fam' }),
        NOW,
      );
      const args = prisma.leaveRequest.findMany.mock.calls[0]?.[0] as {
        where: { AND: unknown[] };
      };
      expect(args.where.AND).toEqual(
        expect.arrayContaining([
          { status: 'PENDING' },
          { userId: OTHER },
          { user: { reportsToId: ME } },
          {
            OR: [
              { reason: { contains: 'fam', mode: 'insensitive' } },
              { user: { name: { contains: 'fam', mode: 'insensitive' } } },
            ],
          },
        ]),
      );
    });

    it('does not narrow toDecide to direct reports for the Owner', async () => {
      const { prisma, leaves } = build(null);
      prisma.$transaction.mockResolvedValueOnce([[], 0]);
      await leaves.list(as('BOSS'), query({ toDecide: true }), NOW);
      const args = prisma.leaveRequest.findMany.mock.calls[0]?.[0] as {
        where: { AND: unknown[] };
      };
      expect(args.where.AND).not.toContainEqual({
        user: { reportsToId: ME },
      });
    });
  });

  describe('create', () => {
    it('stores the days it uses, writes the first audit row and tells the manager', async () => {
      const { tx, leaves, prisma } = build(row('PENDING', { userId: ME }));
      const res = await leaves.create(as('RECRUITER'), ask, NOW);
      expect(res.id).toBe(LEAVE);
      expect(tx.leaveRequest.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: ME,
          halfDays: 4,
          startHalf: false,
          endHalf: false,
          leaveTypeId: TYPE,
          statusChanges: {
            create: { fromStatus: null, toStatus: 'PENDING', changedById: ME },
          },
        }) as unknown,
        select: { id: true },
      });
      expect(tx.notification.createMany).toHaveBeenCalledWith({
        data: [
          {
            userId: MANAGER,
            kind: 'LEAVE_ASKED',
            message:
              'Deepa asked for leave: 20 Oct 2026 to 21 Oct 2026 (2 days)',
          },
        ],
      });
      expect(prisma.leaveRequest.findFirst).toHaveBeenCalled();
    });

    it('tells nobody when the manager is archived or there is none', async () => {
      const first = build(row('PENDING', { userId: ME }));
      first.tx.user.findUniqueOrThrow.mockResolvedValue({
        reportsTo: { id: MANAGER, archivedAt: new Date() },
      });
      await first.leaves.create(as('RECRUITER'), ask, NOW);
      expect(first.tx.notification.createMany).not.toHaveBeenCalled();
      const second = build(row('PENDING', { userId: ME }));
      second.tx.user.findUniqueOrThrow.mockResolvedValue({ reportsTo: null });
      await second.leaves.create(as('BOSS'), ask, NOW);
      expect(second.tx.notification.createMany).not.toHaveBeenCalled();
    });

    it.each([
      ['before the first day', '2026-10-21', false],
      ['on the first day', '2026-10-20', true],
      ['with no joining date', null, true],
    ])('leave that starts %s (T-2507)', async (_, joined, allowed) => {
      const { tx, leaves } = build(row('PENDING', { userId: ME }));
      tx.user.findUniqueOrThrow.mockResolvedValue({
        employeeType: 'FULL_TIME',
        joiningDate: joined && new Date(`${joined}T00:00:00.000Z`),
        reportsTo: null,
      });
      const asked = leaves.create(as('RECRUITER'), ask, NOW);
      if (allowed) await expect(asked).resolves.toMatchObject({ id: LEAVE });
      else {
        await expect(asked).rejects.toThrow(
          "You joined on 21 Oct 2026. Leave can't start before that.",
        );
        expect(tx.leaveRequest.create).not.toHaveBeenCalled();
      }
    });

    it('refuses a leave type for another employee type (400), before counting anything', async () => {
      const { tx, leaves } = build(null);
      tx.leaveType.findFirst.mockResolvedValue({
        ...leaveType,
        name: 'Study leave',
        appliesToEmployeeTypes: ['INTERN'],
      });
      await expect(leaves.create(as('RECRUITER'), ask, NOW)).rejects.toThrow(
        'Study leave is only for Intern staff. Choose another leave type.',
      );
      expect(tx.leaveRequest.create).not.toHaveBeenCalled();
    });

    it('lets the right employee type ask for a limited leave type', async () => {
      const { tx, leaves } = build(row('PENDING', { userId: ME }));
      tx.leaveType.findFirst.mockResolvedValue({
        ...leaveType,
        appliesToEmployeeTypes: ['INTERN'],
      });
      tx.user.findUniqueOrThrow.mockResolvedValue({
        employeeType: 'INTERN',
        joiningDate: null,
        reportsTo: null,
      });
      await leaves.create(as('RECRUITER'), ask, NOW);
      expect(tx.leaveRequest.create).toHaveBeenCalled();
    });

    it('checks the request against the pro-rated allowance with carry-forward', async () => {
      const { tx, leaves } = build(null);
      // 12 a year, joined 1 Oct 2026: 3 months left -> 3 days; the request needs 2, 2 already used
      tx.leaveType.findFirst.mockResolvedValue({
        ...leaveType,
        prorateFirstYear: true,
      });
      tx.user.findUniqueOrThrow.mockResolvedValue({
        employeeType: 'FULL_TIME',
        joiningDate: new Date('2026-10-01T00:00:00.000Z'),
        reportsTo: null,
      });
      tx.leaveRequest.aggregate.mockResolvedValue({ _sum: { halfDays: 4 } });
      await expect(leaves.create(as('RECRUITER'), ask, NOW)).rejects.toThrow(
        'You have 1 of 3 days of Casual left for 2026, and this leave needs 2.',
      );
    });

    it('refuses leave across New Year (400)', async () => {
      const { leaves, prisma } = build(null);
      await expect(
        leaves.create(
          as('RECRUITER'),
          { ...ask, startDate: '2026-12-30', endDate: '2027-01-02' },
          NOW,
        ),
      ).rejects.toThrow('across New Year');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses an unknown or retired leave type (400)', async () => {
      const { tx, leaves } = build(null);
      tx.leaveType.findFirst.mockResolvedValue(null);
      await expect(
        leaves.create(as('RECRUITER'), ask, NOW),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(tx.leaveRequest.create).not.toHaveBeenCalled();
    });

    it('refuses days that are all weekly offs or holidays (400), one day and a range', async () => {
      const { tx, leaves } = build(null);
      // 2026-10-25 is a Sunday, the weekly off in the mock
      await expect(
        leaves.create(
          as('RECRUITER'),
          { ...ask, startDate: '2026-10-25', endDate: '2026-10-25' },
          NOW,
        ),
      ).rejects.toThrow('is a weekly off or a holiday');
      const other = build(null);
      other.policy.rules.mockResolvedValue({
        weeklyOffs: [0],
        holidays: new Map([['2026-10-26', 'Holiday']]),
      });
      await expect(
        other.leaves.create(
          as('RECRUITER'),
          { ...ask, startDate: '2026-10-25', endDate: '2026-10-26' },
          NOW,
        ),
      ).rejects.toThrow('are all weekly offs or holidays');
      expect(tx.leaveRequest.create).not.toHaveBeenCalled();
      expect(other.tx.leaveRequest.create).not.toHaveBeenCalled();
    });

    it('refuses a request over the yearly allowance (400)', async () => {
      const { tx, leaves } = build(null);
      tx.leaveRequest.aggregate.mockResolvedValue({ _sum: { halfDays: 22 } });
      await expect(leaves.create(as('RECRUITER'), ask, NOW)).rejects.toThrow(
        'You have 1 of 12 days of Casual left for 2026, and this leave needs 2.',
      );
      expect(tx.leaveRequest.create).not.toHaveBeenCalled();
    });

    it('refuses overlap with own pending or approved leave (409)', async () => {
      const { tx, leaves } = build(null);
      tx.leaveRequest.findFirst.mockResolvedValue({ id: 'x' });
      await expect(
        leaves.create(as('RECRUITER'), ask, NOW),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.leaveRequest.create).not.toHaveBeenCalled();
    });
  });

  describe('allowance rules in requests and approvals (T-762)', () => {
    const carryType = {
      ...leaveType,
      yearlyAllowanceDays: 12,
      carryForwardDays: 5,
    };
    const veteran = {
      employeeType: 'FULL_TIME',
      joiningDate: new Date('2020-01-01T00:00:00.000Z'),
      reportsTo: null,
    };
    /** `groupBy` on last year's leave, in half days. */
    const lastYearUsed = (halfDays: number | null) =>
      vi
        .fn()
        .mockResolvedValue(
          halfDays === null ? [] : [{ leaveTypeId: TYPE, _sum: { halfDays } }],
        );
    /** A pending 2-day request (halfDays 4) of someone with the given type and joining date. */
    const pending = (type: typeof carryType, joiningDate: Date | null) => ({
      ...row('PENDING'),
      leaveType: type,
      user: { ...row('PENDING').user, joiningDate },
    });

    it('lets an approval use carried-over days and refuses one past them (409)', async () => {
      // 10 of 12 used last year: 2 unused, under the carry limit of 5, so 14 days this year
      const fits = build(pending(carryType, veteran.joiningDate));
      fits.tx.leaveRequest.groupBy = lastYearUsed(20);
      fits.tx.leaveRequest.aggregate.mockResolvedValue({
        _sum: { halfDays: 24 },
      });
      await fits.leaves.decide(as('TL'), LEAVE, 'APPROVED', null, NOW);
      expect(fits.tx.leaveRequest.updateMany).toHaveBeenCalled();

      const over = build(pending(carryType, veteran.joiningDate));
      over.tx.leaveRequest.groupBy = lastYearUsed(20);
      over.tx.leaveRequest.aggregate.mockResolvedValue({
        _sum: { halfDays: 26 },
      });
      await expect(
        over.leaves.decide(as('TL'), LEAVE, 'APPROVED', null, NOW),
      ).rejects.toThrow(
        'You have 1 of 14 days of Casual left for 2026, and this leave needs 2.',
      );
      expect(over.tx.leaveRequest.updateMany).not.toHaveBeenCalled();
    });

    it('holds an approval to the pro-rated allowance of a person who joined this year', async () => {
      const type = { ...carryType, prorateFirstYear: true };
      // joined 1 Jul 2026: 6 of 12 days; 5 approved + this 2 = 7
      const { tx, leaves } = build(
        pending(type, new Date('2026-07-01T00:00:00.000Z')),
      );
      tx.leaveRequest.aggregate.mockResolvedValue({ _sum: { halfDays: 10 } });
      await expect(
        leaves.decide(as('TL'), LEAVE, 'APPROVED', null, NOW),
      ).rejects.toThrow(
        'You have 1 of 6 days of Casual left for 2026, and this leave needs 2.',
      );
      expect(tx.leaveRequest.updateMany).not.toHaveBeenCalled();
    });

    it('follows the rules as they are when the approval runs, not as they were when the leave was read', async () => {
      // read with 12 days a year; the Owner cut it to 3 (and 2 are used) before the approval's transaction
      const { tx, leaves } = build(pending(carryType, veteran.joiningDate));
      tx.leaveType.findUniqueOrThrow.mockResolvedValue({
        ...carryType,
        yearlyAllowanceDays: 3,
        carryForwardDays: 0,
      });
      tx.leaveRequest.aggregate.mockResolvedValue({ _sum: { halfDays: 4 } });
      await expect(
        leaves.decide(as('TL'), LEAVE, 'APPROVED', null, NOW),
      ).rejects.toThrow(
        'You have 1 of 3 days of Casual left for 2026, and this leave needs 2.',
      );
      expect(tx.leaveRequest.updateMany).not.toHaveBeenCalled();
    });

    it('takes the shared type lock before it reads the rules, in create and in an approval', async () => {
      const made = build(row('PENDING', { userId: ME }));
      await made.leaves.create(as('RECRUITER'), ask, NOW);
      const lockCall = made.tx.$executeRaw.mock.invocationCallOrder[0];
      expect(lockCall).toBeLessThan(
        made.tx.leaveType.findFirst.mock.invocationCallOrder[0],
      );
      expect(String(made.tx.$executeRaw.mock.calls[0][0])).toContain(
        'pg_advisory_xact_lock_shared',
      );

      const decided = build(pending(carryType, veteran.joiningDate));
      await decided.leaves.decide(as('TL'), LEAVE, 'APPROVED', null, NOW);
      expect(decided.tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
        decided.tx.leaveType.findUniqueOrThrow.mock.invocationCallOrder[0],
      );
    });

    it('does not look at the employee type when approving', async () => {
      const type = {
        ...leaveType,
        appliesToEmployeeTypes: ['INTERN' as const],
      };
      const { tx, leaves } = build(pending(type as typeof carryType, null));
      await leaves.decide(as('TL'), LEAVE, 'APPROVED', null, NOW);
      expect(tx.leaveRequest.updateMany).toHaveBeenCalled();
    });

    it('reads the year before the request starts, at the year boundary', async () => {
      const { tx, leaves } = build(row('PENDING', { userId: ME }));
      tx.leaveType.findFirst.mockResolvedValue(carryType);
      tx.user.findUniqueOrThrow.mockResolvedValue(veteran);
      // Monday 28 and Tuesday 29 December 2026: balance year 2026, carried from 2025
      await leaves.create(
        as('RECRUITER'),
        { ...ask, startDate: '2026-12-28', endDate: '2026-12-29' },
        NOW,
      );
      const where = tx.leaveRequest.groupBy.mock.calls[0][0].where;
      expect(where.startDate.gte.toISOString()).toBe(
        '2025-01-01T00:00:00.000Z',
      );
      expect(where.startDate.lte.toISOString()).toBe(
        '2025-12-31T00:00:00.000Z',
      );
      expect(where.leaveTypeId).toEqual({ in: [TYPE] });
      expect(where).toMatchObject({ userId: ME, status: 'APPROVED' });
    });

    it('does not read last year for a type that carries nothing', async () => {
      const { tx, leaves } = build(row('PENDING', { userId: ME }));
      await leaves.create(as('RECRUITER'), ask, NOW);
      expect(tx.leaveRequest.groupBy).not.toHaveBeenCalled();
    });

    it('counts a half day against an allowance that ends in .5', async () => {
      const type = { ...carryType, yearlyAllowanceDays: 12 };
      const make = () => {
        const b = build(row('PENDING', { userId: ME }));
        b.tx.leaveType.findFirst.mockResolvedValue(type);
        b.tx.user.findUniqueOrThrow.mockResolvedValue(veteran);
        // 11.5 of 12 used last year: 0.5 carried, so 12.5 this year, 12 already approved
        b.tx.leaveRequest.groupBy = lastYearUsed(23);
        b.tx.leaveRequest.aggregate.mockResolvedValue({
          _sum: { halfDays: 24 },
        });
        return b;
      };
      const half = make();
      await half.leaves.create(
        as('RECRUITER'),
        {
          ...ask,
          startDate: '2026-10-20',
          endDate: '2026-10-20',
          startHalf: true,
        },
        NOW,
      );
      expect(half.tx.leaveRequest.create).toHaveBeenCalled();
      const whole = make();
      await expect(
        whole.leaves.create(
          as('RECRUITER'),
          { ...ask, startDate: '2026-10-20', endDate: '2026-10-20' },
          NOW,
        ),
      ).rejects.toThrow(
        'You have 0.5 of 12.5 days of Casual left for 2026, and this leave needs 1.',
      );
    });

    it('refuses a last-day half on a one-day request (400) before touching the database', async () => {
      const { prisma, leaves } = build(null);
      await expect(
        leaves.create(
          as('RECRUITER'),
          {
            ...ask,
            startDate: '2026-10-20',
            endDate: '2026-10-20',
            endHalf: true,
          },
          NOW,
        ),
      ).rejects.toThrow(
        'For one day, ask for a half day with "Half day only".',
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('lets a person ask for a type that lists several employee types, their own among them', async () => {
      const { tx, leaves } = build(row('PENDING', { userId: ME }));
      tx.leaveType.findFirst.mockResolvedValue({
        ...leaveType,
        appliesToEmployeeTypes: ['FULL_TIME', 'INTERN'],
      });
      tx.user.findUniqueOrThrow.mockResolvedValue({
        employeeType: 'INTERN',
        joiningDate: null,
        reportsTo: null,
      });
      await leaves.create(as('RECRUITER'), ask, NOW);
      expect(tx.leaveRequest.create).toHaveBeenCalled();
    });

    it('refuses a retired or unknown leave type (400) and writes nothing', async () => {
      const { tx, leaves } = build(null);
      tx.leaveType.findFirst.mockResolvedValue(null);
      await expect(leaves.create(as('RECRUITER'), ask, NOW)).rejects.toThrow(
        'Choose a leave type that is in use.',
      );
      expect(tx.leaveRequest.create).not.toHaveBeenCalled();
    });

    it('never refuses an unpaid type, however much is already used', async () => {
      const { tx, leaves } = build(row('PENDING', { userId: ME }));
      tx.leaveType.findFirst.mockResolvedValue({
        ...leaveType,
        paid: false,
        yearlyAllowanceDays: null,
      });
      tx.leaveRequest.aggregate.mockResolvedValue({ _sum: { halfDays: 400 } });
      await leaves.create(as('RECRUITER'), ask, NOW);
      expect(tx.leaveRequest.create).toHaveBeenCalled();
    });

    it('names every employee type a limited leave type is for', async () => {
      const { tx, leaves } = build(null);
      tx.leaveType.findFirst.mockResolvedValue({
        ...leaveType,
        name: 'Study leave',
        appliesToEmployeeTypes: ['FULL_TIME', 'INTERN'],
      });
      tx.user.findUniqueOrThrow.mockResolvedValue({
        employeeType: 'CONTRACTOR',
        joiningDate: null,
        reportsTo: null,
      });
      await expect(leaves.create(as('RECRUITER'), ask, NOW)).rejects.toThrow(
        'Study leave is only for Full time and Intern staff. Choose another leave type.',
      );
      expect(tx.leaveRequest.create).not.toHaveBeenCalled();
    });
  });

  describe('balances and the joining date (T-762)', () => {
    const types = (...rows: Record<string, unknown>[]) => [
      rows.map((r) => rules(r)),
      rows.length,
    ];

    it('reads last year only for the types that carry, once', async () => {
      const { prisma, leaves } = build(null);
      prisma.$transaction.mockResolvedValueOnce(
        types(
          { id: 'a', yearlyAllowanceDays: 12, carryForwardDays: 5 },
          { id: 'b', yearlyAllowanceDays: 12 },
        ),
      );
      prisma.leaveRequest.groupBy.mockResolvedValue([]);
      await leaves.balances(as('RECRUITER'), { page: 1, pageSize: 20 }, NOW);
      // this year's used days, then last year's for 'a' alone
      expect(prisma.leaveRequest.groupBy).toHaveBeenCalledTimes(2);
      expect(
        prisma.leaveRequest.groupBy.mock.calls[1][0].where.leaveTypeId,
      ).toEqual({ in: ['a'] });
    });

    it('gives a joiner of last 31 December one month of last year to carry from', async () => {
      const { prisma, leaves } = build(null);
      prisma.$transaction.mockResolvedValueOnce(
        types({
          id: 'a',
          yearlyAllowanceDays: 12,
          carryForwardDays: 5,
          prorateFirstYear: true,
        }),
      );
      prisma.user.findUniqueOrThrow.mockResolvedValue({
        employeeType: 'FULL_TIME',
        joiningDate: new Date('2025-12-31T00:00:00.000Z'),
      });
      prisma.leaveRequest.groupBy.mockResolvedValue([]);
      const res = await leaves.balances(
        as('RECRUITER'),
        { page: 1, pageSize: 20 },
        NOW,
      );
      // 2025 allowance was 1 day (December only), none used: 1 carried into 2026's full 12
      expect(res.items[0]).toMatchObject({
        allowanceDays: 13,
        carriedDays: 1,
      });
    });

    it('pro-rates a joiner of 1 January in full and carries nothing to them', async () => {
      const { prisma, leaves } = build(null);
      prisma.$transaction.mockResolvedValueOnce(
        types({
          id: 'a',
          yearlyAllowanceDays: 12,
          carryForwardDays: 5,
          prorateFirstYear: true,
        }),
      );
      prisma.user.findUniqueOrThrow.mockResolvedValue({
        employeeType: 'FULL_TIME',
        joiningDate: new Date('2026-01-01T00:00:00.000Z'),
      });
      prisma.leaveRequest.groupBy.mockResolvedValue([]);
      const res = await leaves.balances(
        as('RECRUITER'),
        { page: 1, pageSize: 20 },
        NOW,
      );
      expect(res.items[0]).toMatchObject({ allowanceDays: 12, carriedDays: 0 });
    });

    it('ignores carry-forward and pro-rating on an unpaid type', async () => {
      const { prisma, leaves } = build(null);
      prisma.$transaction.mockResolvedValueOnce(
        types({
          id: 'u',
          paid: false,
          yearlyAllowanceDays: 12,
          carryForwardDays: 5,
          prorateFirstYear: true,
        }),
      );
      prisma.leaveRequest.groupBy.mockResolvedValue([]);
      const res = await leaves.balances(
        as('RECRUITER'),
        { page: 1, pageSize: 20 },
        NOW,
      );
      expect(res.items[0]).toMatchObject({
        allowanceDays: null,
        carriedDays: 0,
        remainingDays: null,
      });
      // an unpaid type never carries, so there is no read of last year
      expect(prisma.leaveRequest.groupBy).toHaveBeenCalledTimes(1);
    });

    it('counts the year in India: 00:30 on 1 January IST is still 31 December in UTC', async () => {
      const { prisma, leaves } = build(null);
      prisma.$transaction.mockResolvedValueOnce(
        types({ id: 'a', yearlyAllowanceDays: 12, carryForwardDays: 5 }),
      );
      prisma.leaveRequest.groupBy.mockResolvedValue([]);
      const res = await leaves.balances(
        as('RECRUITER'),
        { page: 1, pageSize: 20 },
        new Date('2026-12-31T19:00:00.000Z'),
      );
      expect(res.items[0].year).toBe(2027);
      const [used, lastYear] = prisma.leaveRequest.groupBy.mock.calls.map((c) =>
        c[0].where.startDate.gte.toISOString(),
      );
      expect(used).toBe('2027-01-01T00:00:00.000Z');
      expect(lastYear).toBe('2026-01-01T00:00:00.000Z');
      // and 23:59 IST on 31 December is still the old year
      prisma.$transaction.mockResolvedValueOnce(
        types({ id: 'a', yearlyAllowanceDays: 12, carryForwardDays: 5 }),
      );
      const before = await leaves.balances(
        as('RECRUITER'),
        { page: 1, pageSize: 20 },
        new Date('2026-12-31T18:29:00.000Z'),
      );
      expect(before.items[0].year).toBe(2026);
    });

    it('carries nothing from a year the person used up', async () => {
      const { prisma, leaves } = build(null);
      prisma.$transaction.mockResolvedValueOnce(
        types({ id: 'a', yearlyAllowanceDays: 12, carryForwardDays: 5 }),
      );
      prisma.user.findUniqueOrThrow.mockResolvedValue({
        employeeType: 'FULL_TIME',
        joiningDate: null,
      });
      prisma.leaveRequest.groupBy.mockImplementation(
        (args: { where: { startDate: { gte: Date } } }) =>
          Promise.resolve([
            {
              leaveTypeId: 'a',
              _sum: {
                halfDays:
                  args.where.startDate.gte.getUTCFullYear() === 2026 ? 0 : 30,
              },
            },
          ]),
      );
      const res = await leaves.balances(
        as('RECRUITER'),
        { page: 1, pageSize: 20 },
        NOW,
      );
      expect(res.items[0]).toMatchObject({ allowanceDays: 12, carriedDays: 0 });
    });
  });

  describe('decide', () => {
    it('is a 404 for leave outside the scope', async () => {
      const { leaves, prisma } = build(null);
      await expect(
        leaves.decide(as('TL'), LEAVE, 'APPROVED', null, NOW),
      ).rejects.toThrow('This leave request was not found.');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses a non-manager who can see it (403 with the manager sentence)', async () => {
      const { leaves } = build(row('PENDING', { reportsToId: OTHER }));
      await expect(
        leaves.decide(as('TL'), LEAVE, 'APPROVED', null, NOW),
      ).rejects.toThrow('Only their manager or the Owner');
    });

    it('approves: checks the balance, moves the status, audits and notifies the person', async () => {
      const { tx, leaves } = build(row('PENDING'));
      await leaves.decide(as('TL'), LEAVE, 'APPROVED', 'Enjoy', NOW);
      expect(tx.$queryRaw).toHaveBeenCalled();
      expect(tx.leaveRequest.aggregate).toHaveBeenCalled();
      expect(tx.leaveRequest.updateMany).toHaveBeenCalledWith({
        where: { id: LEAVE, status: 'PENDING' },
        data: { status: 'APPROVED' },
      });
      expect(tx.leaveStatusChange.create).toHaveBeenCalledWith({
        data: {
          leaveRequestId: LEAVE,
          fromStatus: 'PENDING',
          toStatus: 'APPROVED',
          changedById: ME,
          note: 'Enjoy',
        },
      });
      expect(tx.notification.createMany).toHaveBeenCalledWith({
        data: [
          {
            userId: OTHER,
            kind: 'LEAVE_DECIDED',
            message:
              'Deepa approved your leave: 20 Oct 2026 to 21 Oct 2026. Enjoy',
          },
        ],
      });
    });

    it('refuses approval that takes the person over the allowance (409) and writes nothing', async () => {
      const { tx, leaves } = build(row('PENDING'));
      tx.leaveRequest.aggregate.mockResolvedValue({ _sum: { halfDays: 22 } });
      await expect(
        leaves.decide(as('TL'), LEAVE, 'APPROVED', null, NOW),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.leaveRequest.updateMany).not.toHaveBeenCalled();
      expect(tx.notification.createMany).not.toHaveBeenCalled();
    });

    it('rejects without a balance check', async () => {
      const { tx, leaves } = build(row('PENDING'));
      await leaves.decide(as('TL'), LEAVE, 'REJECTED', null, NOW);
      expect(tx.leaveRequest.aggregate).not.toHaveBeenCalled();
      expect(tx.leaveStatusChange.create).toHaveBeenCalled();
    });

    it('lets the Owner decide their own leave and tells nobody', async () => {
      const { tx, leaves } = build(
        row('PENDING', { userId: ME, reportsToId: null }),
      );
      await leaves.decide(as('BOSS'), LEAVE, 'REJECTED', null, NOW);
      expect(tx.notification.createMany).not.toHaveBeenCalled();
    });

    it('is a 409 when two people decide at once', async () => {
      const { tx, leaves } = build(row('PENDING'));
      tx.leaveRequest.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        leaves.decide(as('TL'), LEAVE, 'REJECTED', null, NOW),
      ).rejects.toThrow('Someone else just changed this leave');
      expect(tx.leaveStatusChange.create).not.toHaveBeenCalled();
    });

    it('gives the own-leave sentence to someone deciding their own', async () => {
      const { leaves } = build(
        row('PENDING', { userId: ME, reportsToId: OTHER }),
      );
      await expect(
        leaves.decide(as('TL'), LEAVE, 'APPROVED', null, NOW),
      ).rejects.toThrow("You can't approve or reject your own leave");
    });
  });

  describe('cancel', () => {
    it('cancels own pending leave and tells the direct manager', async () => {
      const { tx, leaves, prisma } = build(
        row('PENDING', { userId: ME, reportsToId: MANAGER }),
      );
      prisma.user.findUnique.mockResolvedValue({
        id: MANAGER,
        archivedAt: null,
      });
      await leaves.cancel(as('RECRUITER'), LEAVE, 'Plans changed', NOW);
      expect(tx.leaveStatusChange.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          toStatus: 'CANCELLED',
          note: 'Plans changed',
        }) as unknown,
      });
      expect(tx.notification.createMany).toHaveBeenCalledWith({
        data: [
          {
            userId: MANAGER,
            kind: 'LEAVE_CANCELLED',
            message: 'Deepa cancelled their leave: 20 Oct 2026 to 21 Oct 2026',
          },
        ],
      });
    });

    it('tells nobody when the manager is archived or the person has none', async () => {
      const archived = build(
        row('PENDING', { userId: ME, reportsToId: MANAGER }),
      );
      archived.prisma.user.findUnique.mockResolvedValue({
        id: MANAGER,
        archivedAt: new Date(),
      });
      await archived.leaves.cancel(as('RECRUITER'), LEAVE, null, NOW);
      expect(archived.tx.notification.createMany).not.toHaveBeenCalled();
      const none = build(row('PENDING', { userId: ME, reportsToId: null }));
      await none.leaves.cancel(as('BOSS'), LEAVE, null, NOW);
      expect(none.prisma.user.findUnique).not.toHaveBeenCalled();
      expect(none.tx.notification.createMany).not.toHaveBeenCalled();
    });

    it('refuses approved leave that has started (409)', async () => {
      const { leaves } = build(row('APPROVED', { userId: ME }));
      await expect(
        leaves.cancel(
          as('RECRUITER'),
          LEAVE,
          null,
          new Date('2026-10-20T05:00:00Z'),
        ),
      ).rejects.toThrow('already started');
    });

    it('refuses leave that is already rejected (409)', async () => {
      const { leaves } = build(row('REJECTED', { userId: ME }));
      await expect(
        leaves.cancel(as('RECRUITER'), LEAVE, null, NOW),
      ).rejects.toThrow('already rejected');
    });
  });

  describe('gaps found by the r2-04 review', () => {
    const aggregateOf = (n: number) => ({ _sum: { halfDays: n } });
    const pageOf = (items: unknown[], total: number) => [items, total];
    const leaveOnly = (rows: Array<ReturnType<typeof row>>) =>
      pageOf(rows, rows.length);

    describe('balances', () => {
      const buildForBalances = () => {
        const built = build(null);
        built.prisma.leaveRequest.groupBy.mockResolvedValue([]);
        return built;
      };

      it('reads the caller’s own employee type and lists only the active types of their agency that fit it', async () => {
        const { prisma, leaves } = buildForBalances();
        prisma.user.findUniqueOrThrow.mockResolvedValue({
          employeeType: 'INTERN',
          joiningDate: null,
        });
        prisma.$transaction.mockResolvedValueOnce([[], 0]);
        await leaves.balances(as('RECRUITER'), { page: 3, pageSize: 5 }, NOW);
        const where = {
          agencyId: '00000000-0000-4000-8000-000000000001',
          active: true,
          OR: [
            { appliesToEmployeeTypes: { isEmpty: true } },
            { appliesToEmployeeTypes: { has: 'INTERN' } },
          ],
        };
        expect(prisma.user.findUniqueOrThrow).toHaveBeenCalledWith({
          where: { id: ME },
          select: { employeeType: true, joiningDate: true },
        });
        expect(prisma.leaveType.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where,
            skip: 10,
            take: 5,
            orderBy: [{ name: 'asc' }, { id: 'asc' }],
          }),
        );
        expect(prisma.leaveType.count).toHaveBeenCalledWith({ where });
      });

      it('counts used leave by approved days that start in the India year of now, for the listed types only', async () => {
        const { prisma, leaves } = buildForBalances();
        prisma.$transaction.mockResolvedValueOnce([
          [rules({ id: 'a', yearlyAllowanceDays: 5 })],
          1,
        ]);
        await leaves.balances(
          as('RECRUITER'),
          { page: 1, pageSize: 20 },
          // 00:30 on 1 Jan 2027 in India is still 31 Dec 2026 in UTC
          new Date('2026-12-31T19:00:00Z'),
        );
        expect(prisma.leaveRequest.groupBy).toHaveBeenCalledWith({
          by: ['leaveTypeId'],
          where: {
            userId: ME,
            status: 'APPROVED',
            leaveTypeId: { in: ['a'] },
            startDate: {
              gte: new Date('2027-01-01T00:00:00.000Z'),
              lte: new Date('2027-12-31T00:00:00.000Z'),
            },
          },
          _sum: { halfDays: true },
        });
      });

      it('shows half days: 5 half days is 2.5 days used and never a negative remainder', async () => {
        const { prisma, leaves } = buildForBalances();
        prisma.$transaction.mockResolvedValueOnce([
          [
            rules({ id: 'a', yearlyAllowanceDays: 3 }),
            rules({ id: 'b', yearlyAllowanceDays: 2 }),
          ],
          2,
        ]);
        prisma.leaveRequest.groupBy.mockResolvedValue([
          { leaveTypeId: 'a', _sum: { halfDays: 5 } },
          { leaveTypeId: 'b', _sum: { halfDays: 9 } },
        ]);
        const res = await leaves.balances(
          as('RECRUITER'),
          { page: 1, pageSize: 20 },
          NOW,
        );
        expect(
          res.items.map((i) => [i.allowanceDays, i.usedDays, i.remainingDays]),
        ).toEqual([
          [3, 2.5, 0.5],
          [2, 4.5, 0],
        ]);
      });

      it('gives a comp-off type the credits earned this year as its allowance, with nothing carried', async () => {
        const { prisma, leaves } = buildForBalances();
        const aggregate = vi
          .fn()
          .mockResolvedValueOnce(aggregateOf(5))
          .mockResolvedValueOnce({ _sum: { halfDays: null } });
        Object.assign(prisma, { compOffCredit: { aggregate } });
        const compOff = rules({
          id: 'co',
          name: 'Comp-off',
          compOff: true,
          yearlyAllowanceDays: 30,
          carryForwardDays: 5,
        });
        prisma.$transaction.mockResolvedValue([[compOff], 1]);
        const first = await leaves.balances(
          as('RECRUITER'),
          { page: 1, pageSize: 20 },
          NOW,
        );
        expect(first.items[0]).toMatchObject({
          allowanceDays: 2.5,
          carriedDays: 0,
          usedDays: 0,
          remainingDays: 2.5,
        });
        expect(aggregate).toHaveBeenCalledWith({
          where: {
            userId: ME,
            day: {
              gte: new Date('2026-01-01T00:00:00.000Z'),
              lte: new Date('2026-12-31T00:00:00.000Z'),
            },
          },
          _sum: { halfDays: true },
        });
        // no credits at all: a cap of zero, not "no cap"
        const second = await leaves.balances(
          as('RECRUITER'),
          { page: 1, pageSize: 20 },
          NOW,
        );
        expect(second.items[0]).toMatchObject({
          allowanceDays: 0,
          remainingDays: 0,
        });
      });

      it('does not read comp-off credits when no listed type is comp-off', async () => {
        const { prisma, leaves } = buildForBalances();
        const aggregate = vi.fn();
        Object.assign(prisma, { compOffCredit: { aggregate } });
        prisma.$transaction.mockResolvedValueOnce([[rules({ id: 'a' })], 1]);
        await leaves.balances(as('RECRUITER'), { page: 1, pageSize: 20 }, NOW);
        expect(aggregate).not.toHaveBeenCalled();
      });
    });

    describe('list', () => {
      const query = (over: Partial<ListLeavesQuery> = {}) =>
        Object.assign({ page: 2, pageSize: 10 }, over) as ListLeavesQuery;

      it('adds the scope and the archive-free person filter alone when only a person is asked for', async () => {
        const { prisma, leaves } = build(null);
        prisma.$transaction.mockResolvedValueOnce([[], 0]);
        await leaves.list(as('MANAGER'), query({ userId: OTHER }), NOW);
        const expected = {
          AND: [
            {
              user: {
                OR: [
                  { id: ME },
                  { reportsToId: ME },
                  { reportsTo: { reportsToId: ME } },
                ],
              },
            },
            { userId: OTHER },
          ],
        };
        expect(prisma.leaveRequest.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expected,
            skip: 10,
            take: 10,
            orderBy: [{ startDate: 'desc' }, { code: 'desc' }],
          }),
        );
        expect(prisma.leaveRequest.count).toHaveBeenCalledWith({
          where: expected,
        });
      });

      it('adds no search term for an empty search, and no status term without a status', async () => {
        const { prisma, leaves } = build(null);
        prisma.$transaction.mockResolvedValueOnce([[], 0]);
        await leaves.list(as('RECRUITER'), query({ q: '' }), NOW);
        const args = prisma.leaveRequest.findMany.mock.calls[0]?.[0] as {
          where: { AND: unknown[] };
        };
        expect(args.where.AND).toEqual([{ user: { id: ME } }]);
      });

      it('scopes the Owner to their agency and adds no reports-to term for toDecide', async () => {
        const { prisma, leaves } = build(null);
        prisma.$transaction.mockResolvedValueOnce([[], 0]);
        await leaves.list(as('BOSS'), query({ toDecide: true }), NOW);
        const args = prisma.leaveRequest.findMany.mock.calls[0]?.[0] as {
          where: { AND: unknown[] };
        };
        expect(args.where.AND).toEqual([
          { user: { agencyId: '00000000-0000-4000-8000-000000000001' } },
          { status: 'PENDING' },
        ]);
        expect(JSON.stringify(args.where)).not.toContain('reportsToId');
      });

      it('reads the cancel flag with today in India: leave starting today can no longer be cancelled', async () => {
        const { prisma, leaves } = build(null);
        const approved = row('APPROVED', { userId: ME });
        prisma.$transaction.mockResolvedValue(leaveOnly([approved]));
        // 19:00Z on 19 Oct is 00:30 on 20 Oct in India: the leave starts today
        const started = await leaves.list(
          as('RECRUITER'),
          query(),
          new Date('2026-10-19T19:00:00Z'),
        );
        expect(started.items[0]?.canCancel).toBe(false);
        // 17:00Z on 19 Oct is 22:30 on 19 Oct in India: it starts tomorrow
        const ahead = await leaves.list(
          as('RECRUITER'),
          query(),
          new Date('2026-10-19T17:00:00Z'),
        );
        expect(ahead.items[0]?.canCancel).toBe(true);
      });
    });

    describe('create', () => {
      it('stores a one-day request with only the first half as half a day', async () => {
        const { tx, leaves } = build(row('PENDING', { userId: ME }));
        await leaves.create(
          as('RECRUITER'),
          {
            ...ask,
            startDate: '2026-10-20',
            endDate: '2026-10-20',
            startHalf: true,
          },
          NOW,
        );
        expect(tx.leaveRequest.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            halfDays: 1,
            startHalf: true,
            endHalf: false,
          }) as unknown,
          select: { id: true },
        });
        expect(tx.notification.createMany).toHaveBeenCalledWith({
          data: [
            expect.objectContaining({
              message: 'Deepa asked for leave: 20 Oct 2026 (0.5 day)',
            }) as unknown,
          ],
        });
      });

      it('words one full day as "1 day"', async () => {
        const { tx, leaves } = build(row('PENDING', { userId: ME }));
        await leaves.create(
          as('RECRUITER'),
          { ...ask, startDate: '2026-10-20', endDate: '2026-10-20' },
          NOW,
        );
        expect(tx.notification.createMany).toHaveBeenCalledWith({
          data: [
            expect.objectContaining({
              message: 'Deepa asked for leave: 20 Oct 2026 (1 day)',
            }) as unknown,
          ],
        });
      });

      it('allows exactly the longest request and refuses one more calendar day', async () => {
        const { tx, leaves } = build(row('PENDING', { userId: ME }));
        tx.leaveType.findFirst.mockResolvedValue({
          ...leaveType,
          yearlyAllowanceDays: null,
        });
        // 1 to 31 January: 31 calendar days, 27 of them working days (four Sundays)
        await leaves.create(
          as('RECRUITER'),
          { ...ask, startDate: '2026-01-01', endDate: '2026-01-31' },
          NOW,
        );
        expect(tx.leaveRequest.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({ halfDays: 54 }) as unknown,
          }),
        );
        const over = build(null);
        await expect(
          over.leaves.create(
            as('RECRUITER'),
            { ...ask, startDate: '2026-01-01', endDate: '2026-02-01' },
            NOW,
          ),
        ).rejects.toThrow('One request can cover at most 31 days.');
        expect(over.prisma.$transaction).not.toHaveBeenCalled();
      });

      it('looks the leave type up in the caller agency, active only', async () => {
        const { tx, leaves } = build(row('PENDING', { userId: ME }));
        await leaves.create(as('RECRUITER'), ask, NOW);
        expect(tx.leaveType.findFirst).toHaveBeenCalledWith({
          where: {
            id: TYPE,
            agencyId: '00000000-0000-4000-8000-000000000001',
            active: true,
          },
          select: expect.objectContaining({
            id: true,
            compOff: true,
          }) as unknown,
        });
      });

      it('locks the caller row, then checks the balance for the year the leave starts in', async () => {
        const { tx, leaves, policy } = build(row('PENDING', { userId: ME }));
        await leaves.create(
          as('RECRUITER'),
          { ...ask, startDate: '2026-12-30', endDate: '2026-12-31' },
          NOW,
        );
        expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
        expect(tx.leaveRequest.aggregate).toHaveBeenCalledWith({
          where: {
            userId: ME,
            leaveTypeId: TYPE,
            status: 'APPROVED',
            startDate: {
              gte: new Date('2026-01-01T00:00:00.000Z'),
              lte: new Date('2026-12-31T00:00:00.000Z'),
            },
          },
          _sum: { halfDays: true },
        });
        expect(policy.rules).toHaveBeenCalledWith(
          '00000000-0000-4000-8000-000000000001',
          '2026-12-30',
          '2026-12-31',
          // Their weekly offs resolve by id, group and department (T-2331a).
          expect.objectContaining({ id: ME, employeeType: 'FULL_TIME' }),
          tx,
        );
      });

      it('checks overlap only against the caller’s own pending and approved leave', async () => {
        const { tx, leaves } = build(row('PENDING', { userId: ME }));
        await leaves.create(as('RECRUITER'), ask, NOW);
        expect(tx.leaveRequest.findFirst).toHaveBeenCalledWith({
          where: {
            userId: ME,
            status: { in: ['PENDING', 'APPROVED'] },
            startDate: { lte: new Date('2026-10-21T00:00:00.000Z') },
            endDate: { gte: new Date('2026-10-20T00:00:00.000Z') },
          },
          select: { id: true },
        });
      });

      it('writes nothing when the request is refused for its balance', async () => {
        const { tx, leaves } = build(null);
        tx.leaveRequest.aggregate.mockResolvedValue(aggregateOf(22));
        await expect(
          leaves.create(as('RECRUITER'), ask, NOW),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(tx.leaveRequest.create).not.toHaveBeenCalled();
        expect(tx.notification.createMany).not.toHaveBeenCalled();
      });
    });

    describe('decide', () => {
      it('refuses a Manager whose person reports to someone else (403) and writes nothing', async () => {
        const { tx, leaves, prisma } = build(
          row('PENDING', { reportsToId: OTHER }),
        );
        await expect(
          leaves.decide(as('MANAGER'), LEAVE, 'APPROVED', null, NOW),
        ).rejects.toThrow(ForbiddenException);
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(tx.leaveRequest.updateMany).not.toHaveBeenCalled();
      });

      it('finds the leave inside the caller’s scope only (404 otherwise, the same sentence)', async () => {
        const { leaves, prisma } = build(null);
        await expect(
          leaves.decide(as('MANAGER'), LEAVE, 'REJECTED', null, NOW),
        ).rejects.toThrow('This leave request was not found.');
        expect(prisma.leaveRequest.findFirst).toHaveBeenCalledWith({
          where: {
            AND: [
              { id: LEAVE },
              {
                user: {
                  OR: [
                    { id: ME },
                    { reportsToId: ME },
                    { reportsTo: { reportsToId: ME } },
                  ],
                },
              },
            ],
          },
          select: expect.objectContaining({ id: true }) as unknown,
        });
      });

      it('a rejection takes no lock and reads no balance', async () => {
        const { tx, leaves } = build(row('PENDING'));
        await leaves.decide(as('TL'), LEAVE, 'REJECTED', null, NOW);
        expect(tx.$queryRaw).not.toHaveBeenCalled();
        expect(tx.leaveType.findUniqueOrThrow).not.toHaveBeenCalled();
        expect(tx.leaveRequest.aggregate).not.toHaveBeenCalled();
        expect(tx.leaveRequest.updateMany).toHaveBeenCalledWith({
          where: { id: LEAVE, status: 'PENDING' },
          data: { status: 'REJECTED' },
        });
      });

      it('tells the person about a rejection without a reason, with no trailing note', async () => {
        const { tx, leaves } = build(row('PENDING'));
        await leaves.decide(as('TL'), LEAVE, 'REJECTED', null, NOW);
        expect(tx.notification.createMany).toHaveBeenCalledWith({
          data: [
            {
              userId: OTHER,
              kind: 'LEAVE_DECIDED',
              message: 'Deepa rejected your leave: 20 Oct 2026 to 21 Oct 2026',
            },
          ],
        });
        expect(tx.leaveStatusChange.create).toHaveBeenCalledWith({
          data: expect.objectContaining({ note: null }) as unknown,
        });
      });

      it('lets the Owner decide anyone’s leave, whoever they report to, and tells the person', async () => {
        const { tx, leaves } = build(row('PENDING', { reportsToId: MANAGER }));
        await leaves.decide(as('BOSS'), LEAVE, 'REJECTED', 'Busy week', NOW);
        expect(tx.notification.createMany).toHaveBeenCalledWith({
          data: [
            expect.objectContaining({
              userId: OTHER,
              message:
                'Deepa rejected your leave: 20 Oct 2026 to 21 Oct 2026. Busy week',
            }) as unknown,
          ],
        });
      });

      it('holds an approval of a comp-off leave to the credits earned: over them is 409, enough is fine', async () => {
        const compOff = rules({
          id: TYPE,
          name: 'Comp-off',
          compOff: true,
          yearlyAllowanceDays: null,
        });
        const short = build(row('PENDING'));
        short.tx.leaveType.findUniqueOrThrow.mockResolvedValue(compOff);
        Object.assign(short.tx, {
          compOffCredit: {
            aggregate: vi.fn().mockResolvedValue(aggregateOf(2)),
          },
        });
        // the leave is 4 half days (2 days); one day of credit was earned
        await expect(
          short.leaves.decide(as('TL'), LEAVE, 'APPROVED', null, NOW),
        ).rejects.toThrow(
          'You have 1 of 1 days of Comp-off left for 2026, and this leave needs 2.',
        );
        expect(short.tx.leaveRequest.updateMany).not.toHaveBeenCalled();

        const enough = build(row('PENDING'));
        enough.tx.leaveType.findUniqueOrThrow.mockResolvedValue(compOff);
        Object.assign(enough.tx, {
          compOffCredit: {
            aggregate: vi.fn().mockResolvedValue(aggregateOf(4)),
          },
        });
        await enough.leaves.decide(as('TL'), LEAVE, 'APPROVED', null, NOW);
        expect(enough.tx.leaveRequest.updateMany).toHaveBeenCalled();
      });

      it('locks the leave person, not the approver, before it reads the balance', async () => {
        const { tx, leaves } = build(row('PENDING'));
        await leaves.decide(as('TL'), LEAVE, 'APPROVED', null, NOW);
        const call = tx.$queryRaw.mock.calls[0] as unknown[];
        expect(call.slice(1)).toEqual([OTHER]);
      });
    });

    describe('cancel', () => {
      it('refuses a Manager cancelling a team member’s leave (403) and writes nothing', async () => {
        const { tx, leaves, prisma } = build(row('PENDING'));
        await expect(
          leaves.cancel(as('MANAGER'), LEAVE, null, NOW),
        ).rejects.toThrow('Only the person on leave can cancel it.');
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(tx.leaveStatusChange.create).not.toHaveBeenCalled();
      });

      it('is a 404 for leave outside the scope', async () => {
        const { leaves } = build(null);
        await expect(
          leaves.cancel(as('RECRUITER'), LEAVE, null, NOW),
        ).rejects.toThrow('This leave request was not found.');
      });

      it('names the status of leave that is already cancelled (409)', async () => {
        const { leaves, prisma } = build(row('CANCELLED', { userId: ME }));
        await expect(
          leaves.cancel(as('RECRUITER'), LEAVE, null, NOW),
        ).rejects.toThrow(ConflictException);
        await expect(
          leaves.cancel(as('RECRUITER'), LEAVE, null, NOW),
        ).rejects.toThrow('This leave is already cancelled.');
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it('cancels approved leave that has not started, guarding the write by that status', async () => {
        const { tx, leaves, prisma } = build(
          row('APPROVED', { userId: ME, reportsToId: MANAGER }),
        );
        prisma.user.findUnique.mockResolvedValue({
          id: MANAGER,
          archivedAt: null,
        });
        await leaves.cancel(as('RECRUITER'), LEAVE, 'Trip off', NOW);
        expect(prisma.user.findUnique).toHaveBeenCalledWith({
          where: { id: MANAGER },
          select: { id: true, archivedAt: true },
        });
        expect(tx.leaveRequest.updateMany).toHaveBeenCalledWith({
          where: { id: LEAVE, status: 'APPROVED' },
          data: { status: 'CANCELLED' },
        });
        expect(tx.leaveStatusChange.create).toHaveBeenCalledWith({
          data: {
            leaveRequestId: LEAVE,
            fromStatus: 'APPROVED',
            toStatus: 'CANCELLED',
            changedById: ME,
            note: 'Trip off',
          },
        });
        // the balance is not read for a cancel
        expect(tx.leaveRequest.aggregate).not.toHaveBeenCalled();
      });

      it('is a 409 with the refresh sentence when the status moved meanwhile, and tells nobody', async () => {
        const { tx, leaves, prisma } = build(
          row('PENDING', { userId: ME, reportsToId: MANAGER }),
        );
        prisma.user.findUnique.mockResolvedValue({
          id: MANAGER,
          archivedAt: null,
        });
        tx.leaveRequest.updateMany.mockResolvedValue({ count: 0 });
        await expect(
          leaves.cancel(as('RECRUITER'), LEAVE, null, NOW),
        ).rejects.toThrow(
          'Someone else just changed this leave. Refresh to see it.',
        );
        expect(tx.leaveStatusChange.create).not.toHaveBeenCalled();
        expect(tx.notification.createMany).not.toHaveBeenCalled();
      });

      it('words the manager’s notice for a single day without a range', async () => {
        const one = {
          ...row('PENDING', { userId: ME, reportsToId: MANAGER }),
          endDate: new Date('2026-10-20T00:00:00.000Z'),
        };
        const { tx, leaves, prisma } = build(one);
        prisma.user.findUnique.mockResolvedValue({
          id: MANAGER,
          archivedAt: null,
        });
        await leaves.cancel(as('RECRUITER'), LEAVE, null, NOW);
        expect(tx.notification.createMany).toHaveBeenCalledWith({
          data: [
            {
              userId: MANAGER,
              kind: 'LEAVE_CANCELLED',
              message: 'Deepa cancelled their leave: 20 Oct 2026',
            },
          ],
        });
      });
    });
  });

  describe('empty sums: a person with no approved leave (r2-04)', () => {
    it('an approval reads a null sum of approved days as zero and goes through', async () => {
      const { tx, leaves } = build(row('PENDING'));
      // Prisma answers a null sum, not 0, when no approved leave row matches
      tx.leaveRequest.aggregate.mockResolvedValue({ _sum: { halfDays: null } });
      await leaves.decide(as('TL'), LEAVE, 'APPROVED', null, NOW);
      expect(tx.leaveRequest.aggregate).toHaveBeenCalledWith({
        where: expect.objectContaining({
          userId: OTHER,
          leaveTypeId: TYPE,
          status: 'APPROVED',
        }),
        _sum: { halfDays: true },
      });
      expect(tx.leaveRequest.updateMany).toHaveBeenCalledWith({
        where: { id: LEAVE, status: 'PENDING' },
        data: { status: 'APPROVED' },
      });
    });

    it('a request is created when the approved sum is null (nothing used yet)', async () => {
      const { tx, leaves } = build(row('PENDING', { userId: ME }));
      tx.leaveRequest.aggregate.mockResolvedValue({ _sum: { halfDays: null } });
      await leaves.create(as('RECRUITER'), ask, NOW);
      expect(tx.leaveRequest.create).toHaveBeenCalled();
    });

    it('carry-forward treats a null sum of last year as nothing used, so the full limit carries', async () => {
      const { prisma, leaves } = build(null);
      prisma.$transaction.mockResolvedValueOnce([
        [rules({ id: 'a', yearlyAllowanceDays: 12, carryForwardDays: 5 })],
        1,
      ]);
      prisma.user.findUniqueOrThrow.mockResolvedValue({
        employeeType: 'FULL_TIME',
        joiningDate: new Date('2020-01-01T00:00:00.000Z'),
      });
      prisma.leaveRequest.groupBy.mockImplementation(
        (args: { where: { startDate: { gte: Date } } }) =>
          Promise.resolve([
            {
              leaveTypeId: 'a',
              _sum: {
                halfDays:
                  args.where.startDate.gte.getUTCFullYear() === 2026 ? 2 : null,
              },
            },
          ]),
      );
      const res = await leaves.balances(
        as('RECRUITER'),
        { page: 1, pageSize: 20 },
        NOW,
      );
      expect(res.items[0]).toMatchObject({
        allowanceDays: 17,
        carriedDays: 5,
        usedDays: 1,
        remainingDays: 16,
      });
    });
  });
});
