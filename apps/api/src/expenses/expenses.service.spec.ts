import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { ExpenseStatus, Role } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { canDecideExpense, ExpensesService } from './expenses.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OTHER = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const EXPENSE = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const as = (role: Role) => ({
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role,
  name: 'Deepa',
  reportsToId: null as string | null,
});

describe('canDecideExpense', () => {
  it('lets the Owner decide any expense, their own included', () => {
    expect(canDecideExpense(as('BOSS'), { id: OTHER, reportsToId: null })).toBe(
      true,
    );
    expect(canDecideExpense(as('BOSS'), { id: ME, reportsToId: null })).toBe(
      true,
    );
  });

  it("lets a Manager decide a direct report's expense", () => {
    expect(
      canDecideExpense(as('MANAGER'), { id: OTHER, reportsToId: ME }),
    ).toBe(true);
  });

  it('never lets a Manager decide their own expense', () => {
    expect(
      canDecideExpense(as('MANAGER'), { id: ME, reportsToId: OTHER }),
    ).toBe(false);
  });

  it('does not let a Manager decide for someone outside their reports', () => {
    expect(
      canDecideExpense(as('MANAGER'), { id: OTHER, reportsToId: OTHER }),
    ).toBe(false);
  });

  it.each<Role>(['ACCOUNTS', 'TL', 'RECRUITER'])(
    'never lets a %s decide',
    (role) => {
      expect(canDecideExpense(as(role), { id: OTHER, reportsToId: ME })).toBe(
        false,
      );
    },
  );
});

describe('ExpensesService', () => {
  const CREATED = new Date('2026-10-09T10:00:00Z');
  /** An expense logged by a direct report of ME (so a Manager ME may decide it). */
  const row = (
    over: { status?: ExpenseStatus; submittedById?: string } = {},
  ) => ({
    id: EXPENSE,
    code: 7,
    title: 'Cab to the client',
    category: 'TRAVEL',
    amountPaise: 45_000,
    spentOn: new Date('2026-10-08T00:00:00.000Z'),
    notes: null,
    status: over.status ?? 'PENDING',
    createdAt: CREATED,
    submittedBy: {
      id: over.submittedById ?? OTHER,
      name: 'Deepa',
      role: 'ACCOUNTS',
      reportsToId: over.submittedById === ME ? OTHER : ME,
    },
    statusChanges: [
      {
        id: OTHER,
        fromStatus: null,
        toStatus: 'PENDING',
        note: null,
        createdAt: CREATED,
        changedBy: {
          id: OTHER,
          name: 'Deepa',
          role: 'ACCOUNTS',
        },
      },
    ],
  });
  /** `expenseScope` for a Manager: expenses by themselves and their direct reports. */
  const managerScope = {
    submittedBy: { OR: [{ id: ME }, { reportsToId: ME }] },
  };

  let prisma: {
    expense: Record<
      'findMany' | 'count' | 'aggregate' | 'findFirst',
      ReturnType<typeof vi.fn>
    >;
    $transaction: ReturnType<typeof vi.fn>;
  };
  let tx: {
    expense: Record<'updateMany' | 'create', ReturnType<typeof vi.fn>>;
    expenseStatusChange: { create: ReturnType<typeof vi.fn> };
    user: Record<'findFirst' | 'findMany', ReturnType<typeof vi.fn>>;
    notification: { createMany: ReturnType<typeof vi.fn> };
    platformNotificationEvent: { findMany: ReturnType<typeof vi.fn> };
    notificationEventSetting: { findMany: ReturnType<typeof vi.fn> };
  };
  let service: ExpensesService;

  beforeEach(() => {
    tx = {
      expense: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        create: vi.fn().mockResolvedValue(row({ submittedById: ME })),
      },
      expenseStatusChange: { create: vi.fn() },
      user: {
        findFirst: vi.fn().mockResolvedValue({
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: OTHER,
          role: 'MANAGER',
        }),
        findMany: vi.fn().mockResolvedValue([]),
      },
      notification: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
    };
    prisma = {
      expense: {
        findMany: vi.fn().mockResolvedValue([row()]),
        count: vi.fn().mockResolvedValue(1),
        aggregate: vi.fn().mockResolvedValue({ _sum: { amountPaise: 45_000 } }),
        findFirst: vi.fn(),
      },
      $transaction: vi.fn((arg: unknown) =>
        Array.isArray(arg)
          ? Promise.all(arg)
          : (arg as (client: typeof tx) => Promise<unknown>)(tx),
      ),
    };
    service = new ExpensesService(prisma as unknown as PrismaService);
  });

  describe('list', () => {
    it('pages expenses in scope with their total, newest first', async () => {
      const page = await service.list(as('MANAGER'), {
        page: 2,
        pageSize: 10,
      });
      const where = { AND: [managerScope, { archivedAt: null }] };
      expect(prisma.expense.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where,
          orderBy: [{ spentOn: 'desc' }, { code: 'desc' }],
          skip: 10,
          take: 10,
        }),
      );
      expect(prisma.expense.count).toHaveBeenCalledWith({ where });
      // No status filter: rejected expenses stay out of the total (D-063).
      expect(prisma.expense.aggregate).toHaveBeenCalledWith({
        where: { AND: [where, { status: { not: 'REJECTED' } }] },
        _sum: { amountPaise: true },
      });
      expect(page).toEqual({
        items: [
          {
            id: EXPENSE,
            code: 7,
            title: 'Cab to the client',
            category: 'TRAVEL',
            amountPaise: 45_000,
            spentOn: '2026-10-08',
            notes: null,
            status: 'PENDING',
            createdAt: CREATED.toISOString(),
            submittedBy: {
              id: OTHER,
              name: 'Deepa',
              role: 'ACCOUNTS',
            },
            history: [
              {
                id: OTHER,
                fromStatus: null,
                toStatus: 'PENDING',
                note: null,
                createdAt: CREATED.toISOString(),
                changedBy: {
                  id: OTHER,
                  name: 'Deepa',
                  role: 'ACCOUNTS',
                },
              },
            ],
            canDecide: true,
          },
        ],
        total: 1,
        page: 2,
        pageSize: 10,
        totalAmountPaise: 45_000,
      });
    });

    it('applies every filter and shows a zero total when empty', async () => {
      prisma.expense.findMany.mockResolvedValueOnce([]);
      prisma.expense.count.mockResolvedValueOnce(0);
      prisma.expense.aggregate.mockResolvedValueOnce({
        _sum: { amountPaise: null },
      });
      const page = await service.list(as('ACCOUNTS'), {
        status: 'APPROVED',
        category: 'TRAVEL',
        from: '2026-10-01',
        to: '2026-10-31',
        q: 'cab',
        page: 1,
        pageSize: 20,
      });
      const contains = { contains: 'cab', mode: 'insensitive' };
      expect(prisma.expense.count).toHaveBeenCalledWith({
        where: {
          AND: [
            {
              submittedBy: { agencyId: '00000000-0000-4000-8000-000000000001' },
            },
            { archivedAt: null },
            { status: 'APPROVED' },
            { category: 'TRAVEL' },
            { spentOn: { gte: new Date('2026-10-01T00:00:00.000Z') } },
            { spentOn: { lte: new Date('2026-10-31T00:00:00.000Z') } },
            { OR: [{ title: contains }, { notes: contains }] },
          ],
        },
      });
      expect(page.totalAmountPaise).toBe(0);
      // A status filter is the caller's choice, so the total follows it as it is.
      const countWhere = prisma.expense.count.mock.calls.at(-1)?.[0].where;
      expect(prisma.expense.aggregate).toHaveBeenLastCalledWith({
        where: countWhere,
        _sum: { amountPaise: true },
      });
    });

    it('still sums rejected expenses when the list is filtered to rejected', async () => {
      await service.list(as('MANAGER'), {
        status: 'REJECTED',
        page: 1,
        pageSize: 20,
      });
      const where = {
        AND: [managerScope, { archivedAt: null }, { status: 'REJECTED' }],
      };
      expect(prisma.expense.aggregate).toHaveBeenCalledWith({
        where,
        _sum: { amountPaise: true },
      });
    });

    it.each<Role>(['TL', 'RECRUITER'])(
      'a %s sees no expenses',
      async (role) => {
        await service.list(as(role), { page: 1, pageSize: 20 });
        expect(prisma.expense.count).toHaveBeenCalledWith({
          where: { AND: [{ id: { in: [] } }, { archivedAt: null }] },
        });
      },
    );

    it('Accounts may read but not decide', async () => {
      const page = await service.list(as('ACCOUNTS'), {
        page: 1,
        pageSize: 20,
      });
      expect(page.items[0].canDecide).toBe(false);
    });
  });

  describe('findOne', () => {
    it('an expense outside the scope is a 404', async () => {
      prisma.expense.findFirst.mockResolvedValueOnce(null);
      await expect(service.findOne(as('MANAGER'), EXPENSE)).rejects.toThrow(
        new NotFoundException('This expense was not found.'),
      );
      expect(prisma.expense.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [{ id: EXPENSE }, managerScope, { archivedAt: null }],
          },
        }),
      );
    });

    it('a decided expense cannot be decided again', async () => {
      prisma.expense.findFirst.mockResolvedValueOnce(
        row({ status: 'APPROVED' }),
      );
      const res = await service.findOne(as('MANAGER'), EXPENSE);
      expect(res.canDecide).toBe(false);
    });
  });

  describe('create', () => {
    const dto = {
      title: 'Cab to the client',
      category: 'TRAVEL' as const,
      amountPaise: 45_000,
      spentOn: '2026-10-08',
    };
    /** Accounts (ME) report to the Manager OTHER, who decides their expenses. */
    const accounts = { ...as('ACCOUNTS'), reportsToId: OTHER };

    it('refuses a day after today in India, and accepts today (T-2507)', async () => {
      // 19:00 UTC on 8 October is already 9 October in India.
      const now = new Date('2026-10-08T19:00:00.000Z');
      await expect(
        service.create(accounts, { ...dto, spentOn: '2026-10-10' }, now),
      ).rejects.toThrow("The date spent can't be in the future.");
      expect(tx.expense.create).not.toHaveBeenCalled();
      await service.create(accounts, { ...dto, spentOn: '2026-10-09' }, now);
      expect(tx.expense.create).toHaveBeenCalledTimes(1);
    });

    it('logs an expense as pending for the caller with its first audit row', async () => {
      const res = await service.create(accounts, dto);
      expect(tx.expense.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            title: 'Cab to the client',
            category: 'TRAVEL',
            amountPaise: 45_000,
            spentOn: new Date('2026-10-08T00:00:00.000Z'),
            notes: null,
            submittedById: ME,
            statusChanges: {
              create: {
                fromStatus: null,
                toStatus: 'PENDING',
                changedById: ME,
              },
            },
          },
        }),
      );
      expect(res.spentOn).toBe('2026-10-08');
    });

    it("asks the submitter's manager to approve it, in the same transaction (T-804)", async () => {
      await service.create(accounts, dto);
      expect(tx.user.findFirst).toHaveBeenCalledWith({
        where: { id: OTHER, archivedAt: null },
        select: { id: true, role: true, agencyId: true },
      });
      expect(tx.notification.createMany).toHaveBeenCalledWith({
        data: [
          {
            userId: OTHER,
            kind: 'EXPENSE_ASKED',
            message:
              'Deepa logged an expense for your approval: Cab to the client, ₹450.',
          },
        ],
        skipDuplicates: undefined,
      });
    });

    it('tells nobody when the submitter has no manager, as the Owner', async () => {
      await service.create(as('BOSS'), dto);
      expect(tx.user.findFirst).not.toHaveBeenCalled();
      expect(tx.notification.createMany).not.toHaveBeenCalled();
    });

    it('tells nobody when the manager is archived', async () => {
      tx.user.findFirst.mockResolvedValue(null);
      await service.create(accounts, dto);
      expect(tx.notification.createMany).not.toHaveBeenCalled();
    });

    it('tells nobody when the person above cannot decide it (a Team Lead)', async () => {
      tx.user.findFirst.mockResolvedValue({
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: OTHER,
        role: 'TL',
      });
      await service.create(accounts, dto);
      expect(tx.notification.createMany).not.toHaveBeenCalled();
    });
  });

  describe('decide', () => {
    it('an expense outside the scope is a 404', async () => {
      prisma.expense.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.decide(as('MANAGER'), EXPENSE, 'APPROVED', null),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('a Manager may not decide their own expense', async () => {
      prisma.expense.findFirst.mockResolvedValueOnce(
        row({ submittedById: ME }),
      );
      await expect(
        service.decide(as('MANAGER'), EXPENSE, 'APPROVED', null),
      ).rejects.toThrow(
        new ForbiddenException(
          "You can't approve or reject your own expense. The Owner decides it.",
        ),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("Accounts may see but not decide someone else's expense", async () => {
      prisma.expense.findFirst.mockResolvedValueOnce(row());
      await expect(
        service.decide(as('ACCOUNTS'), EXPENSE, 'REJECTED', null),
      ).rejects.toThrow(
        new ForbiddenException(
          "Only the submitter's manager or the Owner can approve or reject this expense.",
        ),
      );
    });

    it('a decided expense is a 409', async () => {
      prisma.expense.findFirst.mockResolvedValueOnce(
        row({ status: 'REJECTED' }),
      );
      await expect(
        service.decide(as('MANAGER'), EXPENSE, 'APPROVED', null),
      ).rejects.toThrow(
        new ConflictException('This expense is already rejected.'),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('losing a race to another decision is a 409 with no audit row', async () => {
      prisma.expense.findFirst.mockResolvedValueOnce(row());
      tx.expense.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(
        service.decide(as('MANAGER'), EXPENSE, 'APPROVED', null),
      ).rejects.toThrow(
        new ConflictException(
          'Someone else just decided this expense. Refresh to see it.',
        ),
      );
      expect(tx.expenseStatusChange.create).not.toHaveBeenCalled();
    });

    it('changes a pending expense and logs who, from, to and why together', async () => {
      prisma.expense.findFirst
        .mockResolvedValueOnce(row())
        .mockResolvedValueOnce(row({ status: 'APPROVED' }));
      const res = await service.decide(
        as('MANAGER'),
        EXPENSE,
        'APPROVED',
        'Within policy',
      );
      expect(tx.expense.updateMany).toHaveBeenCalledWith({
        where: { id: EXPENSE, status: 'PENDING' },
        data: { status: 'APPROVED' },
      });
      expect(tx.expenseStatusChange.create).toHaveBeenCalledWith({
        data: {
          expenseId: EXPENSE,
          fromStatus: 'PENDING',
          toStatus: 'APPROVED',
          changedById: ME,
          note: 'Within policy',
        },
      });
      expect(res.status).toBe('APPROVED');
      expect(res.canDecide).toBe(false);
    });

    it('tells the submitter the decision in the same transaction (T-804)', async () => {
      prisma.expense.findFirst
        .mockResolvedValueOnce(row())
        .mockResolvedValueOnce(row({ status: 'REJECTED' }));
      await service.decide(as('MANAGER'), EXPENSE, 'REJECTED', null);
      expect(tx.notification.createMany).toHaveBeenCalledWith({
        data: [
          {
            userId: OTHER,
            kind: 'EXPENSE_DECIDED',
            message: 'Deepa rejected your expense: Cab to the client.',
          },
        ],
        skipDuplicates: undefined,
      });
    });

    it('tells nobody when the Owner decides their own expense', async () => {
      prisma.expense.findFirst
        .mockResolvedValueOnce(row({ submittedById: ME }))
        .mockResolvedValueOnce(row({ submittedById: ME, status: 'APPROVED' }));
      await service.decide(as('BOSS'), EXPENSE, 'APPROVED', null);
      expect(tx.notification.createMany).not.toHaveBeenCalled();
    });
  });
});
