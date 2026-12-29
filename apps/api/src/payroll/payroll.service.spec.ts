import type { EmployeeIdentityService } from '../employees/employee-identity.service.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  EARNING_COMPONENTS_MAX,
  EARNING_VERSIONS_MAX,
  type Role,
} from '@fa/shared';
import {
  BULK_WRITE_TRANSACTION,
  READ_TRANSACTION,
} from '../common/transaction-options.js';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { AttendanceRulesService } from '../attendance-rules/attendance-rules.service.js';
import type { LeavePolicyService } from '../leave-policy/leave-policy.service.js';
import { payslipScope } from '../common/data-scope.js';
import { settlementScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { OVERTIME_LINE_NAME, overtimePaise } from './overtime.js';
import {
  monthBounds,
  OVERTIME_LINE_SORT_ORDER,
  PAYROLL_RUN_MAX,
  PayrollService,
  TDS_LINE_SORT_ORDER,
} from './payroll.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OTHER = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const SLIP = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const AGENCY = '00000000-0000-4000-8000-000000000001';
const as = (role: Role) => ({
  agencyId: AGENCY,
  id: ME,
  role,
});
const NOTHING = { id: { in: [] } };
/** 10 Oct 2026, 12:00 in India. */
const NOW = new Date('2026-10-10T06:30:00Z');

/** A deduction component fixture as a version row in force from the start (T-2337, D-22337). */
function withVersion<T extends { id: string }>(row: T) {
  return {
    seriesId: row.id,
    effectiveFrom: new Date('2000-01-01'),
    active: true,
    appliesToDepartments: [],
    ...row,
  };
}

/** An earning component fixture as a version row in force from the start. */
function withEarningVersion<T extends { id: string }>(row: T) {
  return {
    seriesId: row.id,
    effectiveFrom: new Date('2000-01-01'),
    active: true,
    ...row,
  };
}

function mockEarnings(
  prisma: { earningComponent: { findMany: ReturnType<typeof vi.fn> } },
  rows: ({ id: string } & Record<string, unknown>)[],
) {
  prisma.earningComponent.findMany.mockResolvedValue(
    rows.map(withEarningVersion),
  );
}

function mockComponents(
  prisma: { deductionComponent: { findMany: ReturnType<typeof vi.fn> } },
  rows: ({ id: string } & Record<string, unknown>)[],
) {
  prisma.deductionComponent.findMany.mockResolvedValue(rows.map(withVersion));
}

/** Overrides as the run reads them: the component's series rides on the row. */
function mockOverrides(
  prisma: { deductionOverride: { findMany: ReturnType<typeof vi.fn> } },
  rows: ({ componentId: string } & Record<string, unknown>)[],
) {
  prisma.deductionOverride.findMany.mockResolvedValue(
    rows.map((r) => ({ ...r, component: { seriesId: r.componentId } })),
  );
}

describe('monthBounds', () => {
  it('gives the first and last day as UTC midnights', () => {
    expect(monthBounds('2024-02')).toEqual({
      first: new Date('2024-02-01T00:00:00.000Z'),
      last: new Date('2024-02-29T00:00:00.000Z'),
    });
    expect(monthBounds('2026-12').last).toEqual(
      new Date('2026-12-31T00:00:00.000Z'),
    );
  });
});

describe('PayrollService', () => {
  const CREATED = new Date('2026-10-10T06:00:00Z');
  const row = {
    id: SLIP,
    code: 3,
    month: new Date('2026-10-01T00:00:00.000Z'),
    weekStart: null,
    grossPaise: 3_500_000,
    earningsPaise: 0,
    earnings: [],
    unpaidLeaveHalfDays: 0,
    unpaidLeavePaise: 0,
    deductionsPaise: 0,
    tdsPaise: 0,
    deductions: [],
    employerContributionsPaise: 0,
    employerContributions: [
      {
        name: 'Employer PF',
        kind: 'PERCENT_OF_GROSS',
        value: 1200,
        capPaise: null,
        amountPaise: 90_000,
        component: {
          wageBase: 'BASIC',
          wageCeilingPaise: 1_500_000,
          ceilingRule: 'CAP_BASE',
        },
      },
    ],
    createdAt: CREATED,
    user: {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: OTHER,
      name: 'Deepa',
      email: 'deepa@example.test',
      role: 'RECRUITER',
      designation: 'Recruiter',
      department: null,
      employeeType: 'FULL_TIME',
      paymentFrequency: 'MONTHLY',
      joiningDate: new Date('2026-01-05T00:00:00.000Z'),
    },
    generatedBy: {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: ME,
      name: 'Deepa',
      role: 'ACCOUNTS',
    },
  };
  const response = {
    id: SLIP,
    code: 3,
    month: '2026-10',
    weekStart: null,
    grossPaise: 3_500_000,
    earningsPaise: 0,
    earnings: [],
    totalEarningsPaise: 3_500_000,
    unpaidLeaveDays: 0,
    unpaidLeavePaise: 0,
    deductionsPaise: 0,
    tdsPaise: 0,
    netPaise: 3_500_000,
    deductions: [],
    employerContributionsPaise: 0,
    employerContributions: [
      {
        name: 'Employer PF',
        kind: 'PERCENT_OF_GROSS',
        value: 1200,
        capPaise: null,
        amountPaise: 90_000,
        wageBase: 'BASIC',
        wageCeilingPaise: 1_500_000,
        ceilingRule: 'CAP_BASE',
      },
    ],
    createdAt: CREATED.toISOString(),
    employee: { ...row.user, joiningDate: '2026-01-05' },
    generatedBy: row.generatedBy,
    replaces: null,
    partMonth: null,
  };
  const voidRow = {
    reason: 'Salary was raised before the run.',
    createdAt: CREATED,
    voidedBy: {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: ME,
      name: 'Deepa',
      role: 'ACCOUNTS',
    },
    payslip: {
      code: 2,
      month: new Date('2026-10-01T00:00:00.000Z'),
      weekStart: null,
      grossPaise: 3_000_000,
    },
  };
  const voidResponse = {
    code: 2,
    month: '2026-10',
    weekStart: null,
    grossPaise: 3_000_000,
    reason: 'Salary was raised before the run.',
    voidedBy: voidRow.voidedBy,
    voidedAt: CREATED.toISOString(),
  };

  let prisma: {
    payslip: Record<
      | 'findMany'
      | 'count'
      | 'aggregate'
      | 'findFirst'
      | 'groupBy'
      | 'createManyAndReturn'
      | 'updateMany',
      ReturnType<typeof vi.fn>
    >;
    payslipVoid: Record<
      'create' | 'update' | 'findUniqueOrThrow' | 'findMany',
      ReturnType<typeof vi.fn>
    >;
    user: { findMany: ReturnType<typeof vi.fn> };
    deductionComponent: { findMany: ReturnType<typeof vi.fn> };
    taxRegimeConfig: { findMany: ReturnType<typeof vi.fn> };
    deductionOverride: { findMany: ReturnType<typeof vi.fn> };
    employerCostExemption: { findMany: ReturnType<typeof vi.fn> };
    deploymentSettlement: Record<
      'findMany' | 'aggregate',
      ReturnType<typeof vi.fn>
    >;
    employeeDeployment: { findMany: ReturnType<typeof vi.fn> };
    earningComponent: { findMany: ReturnType<typeof vi.fn> };
    payrollCyclePolicy: { findMany: ReturnType<typeof vi.fn> };
    leaveRequest: { findMany: ReturnType<typeof vi.fn> };
    payslipEarning: { createMany: ReturnType<typeof vi.fn> };
    employerContributionComponent: { findMany: ReturnType<typeof vi.fn> };
    payslipEmployerContribution: {
      createMany: ReturnType<typeof vi.fn>;
      groupBy: ReturnType<typeof vi.fn>;
    };
    payslipDeduction: { createMany: ReturnType<typeof vi.fn> };
    incentive: Record<'findMany' | 'updateMany', ReturnType<typeof vi.fn>>;
    incentiveEvent: { createMany: ReturnType<typeof vi.fn> };
    notification: { createMany: ReturnType<typeof vi.fn> };
    platformNotificationEvent: { findMany: ReturnType<typeof vi.fn> };
    notificationEventSetting: { findMany: ReturnType<typeof vi.fn> };
    sensitiveRead: { create: ReturnType<typeof vi.fn> };
    $queryRaw: ReturnType<typeof vi.fn>;
    $executeRaw: ReturnType<typeof vi.fn>;
    $transaction: ReturnType<typeof vi.fn>;
  };
  let selfService: ReturnType<typeof vi.fn>;
  let rules: ReturnType<typeof vi.fn>;
  let service: PayrollService;

  beforeEach(() => {
    prisma = {
      payslip: {
        findMany: vi.fn().mockResolvedValue([row]),
        count: vi.fn().mockResolvedValue(1),
        aggregate: vi
          .fn()
          .mockResolvedValue({ _sum: { grossPaise: 3_500_000 } }),
        findFirst: vi.fn().mockResolvedValue(row),
        groupBy: vi.fn().mockResolvedValue([]),
        createManyAndReturn: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      payslipVoid: {
        create: vi.fn().mockResolvedValue({ id: 'v' }),
        findUniqueOrThrow: vi.fn().mockResolvedValue(voidRow),
        findMany: vi.fn().mockResolvedValue([]),
        update: vi.fn(),
      },
      user: { findMany: vi.fn().mockResolvedValue([]) },
      deductionComponent: { findMany: vi.fn().mockResolvedValue([]) },
      taxRegimeConfig: { findMany: vi.fn().mockResolvedValue([]) },
      deductionOverride: { findMany: vi.fn().mockResolvedValue([]) },
      employerCostExemption: { findMany: vi.fn().mockResolvedValue([]) },
      deploymentSettlement: {
        findMany: vi.fn().mockResolvedValue([]),
        aggregate: vi.fn().mockResolvedValue({ _count: { _all: 0 }, _sum: {} }),
      },
      employeeDeployment: { findMany: vi.fn().mockResolvedValue([]) },
      payslipDeduction: { createMany: vi.fn() },
      sensitiveRead: { create: vi.fn().mockResolvedValue({}) },
      incentive: {
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      incentiveEvent: { createMany: vi.fn() },
      earningComponent: { findMany: vi.fn().mockResolvedValue([]) },
      payrollCyclePolicy: { findMany: vi.fn().mockResolvedValue([]) },
      payslipEarning: { createMany: vi.fn() },
      leaveRequest: { findMany: vi.fn().mockResolvedValue([]) },
      employerContributionComponent: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      payslipEmployerContribution: {
        createMany: vi.fn(),
        groupBy: vi.fn().mockResolvedValue([]),
      },
      notification: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
      $queryRaw: vi.fn().mockResolvedValue([]),
      $executeRaw: vi.fn(),
      // An array of queries, or an interactive transaction run against the same mocks.
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (tx: unknown) => Promise<unknown>)(prisma)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    selfService = vi.fn().mockResolvedValue(true);
    // Sunday off, no holidays (the default policy, D-078).
    rules = vi.fn().mockResolvedValue({
      weeklyOffs: [0],
      weeklyOffScopes: [],
      holidays: new Map(),
    });
    service = new PayrollService(
      prisma as unknown as PrismaService,
      {
        get: selfService,
      } as unknown as AppSettingsService,
      { agencyRules: rules } as unknown as LeavePolicyService,
      {} as unknown as EmployeeIdentityService,
      {
        overtimeFor: vi.fn().mockResolvedValue(new Map()),
      } as unknown as AttendanceRulesService,
    );
  });

  describe('list', () => {
    it('pages payslips in force with the total, filtered by month and name or email', async () => {
      const page = await service.list(as('ACCOUNTS'), {
        page: 2,
        pageSize: 10,
        month: '2026-10',
        q: 'deepa',
      });
      const contains = { contains: 'deepa', mode: 'insensitive' };
      const where = {
        AND: [
          { user: { agencyId: '00000000-0000-4000-8000-000000000001' } },
          { archivedAt: null },
          { month: new Date('2026-10-01T00:00:00.000Z') },
          { user: { OR: [{ name: contains }, { email: contains }] } },
        ],
      };
      expect(prisma.payslip.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where,
          orderBy: [{ month: 'desc' }, { code: 'asc' }],
          skip: 10,
          take: 10,
        }),
      );
      expect(prisma.payslip.count).toHaveBeenCalledWith({ where });
      expect(prisma.payslip.aggregate).toHaveBeenCalledWith(
        expect.objectContaining({ where }),
      );
      expect(page).toEqual({
        items: [response],
        total: 1,
        page: 2,
        pageSize: 10,
        totalGrossPaise: 3_500_000,
      });
    });

    it('matches nothing for a role outside payroll, even if a route forgot @Roles', async () => {
      await service.list(as('MANAGER'), { page: 1, pageSize: 10 });
      expect(prisma.payslip.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { AND: [NOTHING, { archivedAt: null }] },
        }),
      );
    });

    it('totals zero when nothing matches', async () => {
      prisma.payslip.findMany.mockResolvedValue([]);
      prisma.payslip.count.mockResolvedValue(0);
      prisma.payslip.aggregate.mockResolvedValue({
        _sum: { grossPaise: null },
      });
      const page = await service.list(as('BOSS'), { page: 1, pageSize: 10 });
      expect(page.totalGrossPaise).toBe(0);
    });

    it('shows which voided payslip a re-issue replaces, read by the page ids', async () => {
      prisma.payslipVoid.findMany.mockResolvedValue([
        { replacementId: SLIP, ...voidRow },
      ]);
      const page = await service.list(as('BOSS'), { page: 1, pageSize: 10 });
      expect(prisma.payslipVoid.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { replacementId: { in: [SLIP] } } }),
      );
      expect(page.items[0].replaces).toEqual(voidResponse);
    });

    it("doesn't look for voids when the page is empty", async () => {
      prisma.payslip.findMany.mockResolvedValue([]);
      await service.list(as('BOSS'), { page: 1, pageSize: 10 });
      expect(prisma.payslipVoid.findMany).not.toHaveBeenCalled();
    });
  });

  describe('findOne', () => {
    it('reads the payslip in force inside the scope', async () => {
      await expect(service.findOne(as('BOSS'), SLIP)).resolves.toEqual(
        response,
      );
      expect(prisma.payslip.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              { id: SLIP },
              { user: { agencyId: '00000000-0000-4000-8000-000000000001' } },
              { archivedAt: null },
            ],
          },
        }),
      );
      // Someone else's payslip is a logged read (T-2154, D-22154b).
      expect(prisma.sensitiveRead.create).toHaveBeenCalledWith({
        data: {
          kind: 'PAYSLIP',
          actorId: as('BOSS').id,
          recordId: response.id,
          employeeId: response.employee.id,
        },
      });
    });

    it('is 404 when missing, voided or out of scope', async () => {
      prisma.payslip.findFirst.mockResolvedValue(null);
      await expect(service.findOne(as('TL'), SLIP)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.sensitiveRead.create).not.toHaveBeenCalled();
    });
  });

  describe('weekly payslips in the responses (T-506)', () => {
    const weeklyRow = {
      ...row,
      month: new Date('2026-12-01T00:00:00.000Z'),
      weekStart: new Date('2026-12-28T00:00:00.000Z'),
      user: { ...row.user, paymentFrequency: 'WEEKLY' },
    };

    it('shows the Monday as a date and the month it is filed under, with net = gross', async () => {
      prisma.payslip.findMany.mockResolvedValue([weeklyRow]);
      const page = await service.list(as('ACCOUNTS'), {
        page: 1,
        pageSize: 20,
      });
      expect(page.items[0]).toMatchObject({
        month: '2026-12',
        weekStart: '2026-12-28',
        grossPaise: 3_500_000,
        netPaise: 3_500_000,
        employee: { paymentFrequency: 'WEEKLY' },
      });
    });

    it('shows a weekly payslip to its owner in self-service, and a monthly one with no week', async () => {
      prisma.payslip.findMany.mockResolvedValue([weeklyRow, row]);
      const page = await service.listOwn(as('RECRUITER'), {
        page: 1,
        pageSize: 20,
      });
      expect(page.items.map((i) => i.weekStart)).toEqual(['2026-12-28', null]);
    });

    it('reads one by id with its week, in scope', async () => {
      prisma.payslip.findFirst.mockResolvedValue(weeklyRow);
      expect(await service.findOne(as('BOSS'), SLIP)).toMatchObject({
        weekStart: '2026-12-28',
      });
      expect(prisma.payslip.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          select: expect.objectContaining({ weekStart: true }),
        }),
      );
    });

    it('answers a void with the week of the voided payslip', async () => {
      prisma.payslip.findFirst.mockResolvedValue({ archivedAt: null });
      prisma.payslipVoid.findUniqueOrThrow.mockResolvedValue({
        ...voidRow,
        payslip: {
          ...voidRow.payslip,
          month: new Date('2026-12-01T00:00:00.000Z'),
          weekStart: new Date('2026-12-28T00:00:00.000Z'),
        },
      });
      expect(
        await service.void(as('ACCOUNTS'), SLIP, 'Wrong week.'),
      ).toMatchObject({
        month: '2026-12',
        weekStart: '2026-12-28',
      });
      expect(prisma.payslipVoid.findUniqueOrThrow).toHaveBeenCalledWith(
        expect.objectContaining({
          select: expect.objectContaining({
            payslip: {
              select: expect.objectContaining({ weekStart: true }),
            },
          }),
        }),
      );
    });
  });

  describe('self-service (T-508)', () => {
    it("lists only the caller's own payslips in force when the setting is on", async () => {
      await service.listOwn(as('RECRUITER'), { page: 1, pageSize: 20 });
      expect(selfService).toHaveBeenCalledWith('payslip.selfService', AGENCY);
      const where = prisma.payslip.findMany.mock.calls[0][0].where;
      expect(where).toEqual({
        AND: [{ userId: ME }, { archivedAt: null }],
      });
    });

    it("filters by month and never by the client's user id", async () => {
      await service.listOwn(as('TL'), {
        page: 1,
        pageSize: 20,
        month: '2026-10',
      });
      expect(prisma.payslip.findMany.mock.calls[0][0].where).toEqual({
        AND: [
          { userId: ME },
          { archivedAt: null },
          { month: new Date('2026-10-01T00:00:00.000Z') },
        ],
      });
    });

    it('is 403 for staff when the setting is off, before any read', async () => {
      selfService.mockResolvedValue(false);
      await expect(
        service.listOwn(as('RECRUITER'), { page: 1, pageSize: 20 }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.findOwn(as('MANAGER'), SLIP)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(prisma.payslip.findMany).not.toHaveBeenCalled();
      expect(prisma.payslip.findFirst).not.toHaveBeenCalled();
    });

    it('lets the Owner and Accounts through without reading the setting', async () => {
      selfService.mockResolvedValue(false);
      await expect(service.selfServiceOpen(as('BOSS'))).resolves.toBe(true);
      await expect(service.selfServiceOpen(as('ACCOUNTS'))).resolves.toBe(true);
      await expect(service.selfServiceOpen(as('TL'))).resolves.toBe(false);
      expect(selfService).toHaveBeenCalledTimes(1);
    });

    it("reads one payslip inside the own scope; someone else's is 404", async () => {
      await expect(service.findOwn(as('RECRUITER'), SLIP)).resolves.toEqual(
        response,
      );
      expect(prisma.payslip.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { AND: [{ id: SLIP }, { userId: ME }, { archivedAt: null }] },
        }),
      );
      prisma.payslip.findFirst.mockResolvedValue(null);
      await expect(
        service.findOwn(as('RECRUITER'), SLIP),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('run', () => {
    type Slip = {
      archivedAt: Date | null;
      voided: { id: string; replacementId: string | null } | null;
    };
    const IN_FORCE: Slip = { archivedAt: null, voided: null };
    const person = (
      id: string,
      salaryPaise: number | null,
      ...payslips: Slip[]
    ) => ({
      id,
      name: `Deepa ${id}`,
      role: 'RECRUITER',
      employeeType: 'FULL_TIME',
      salaryPaise,
      payslips,
    });
    /** An approved settlement as `approvedSettlementsOf` reads it: 1 to 10 October, 9 of 27 working days. */
    const settledRow = (over: Record<string, unknown> = {}) => ({
      id: 's1',
      userId: 'gone',
      month: new Date('2026-10-01T00:00:00.000Z'),
      lastWorkingDay: new Date('2026-10-10T00:00:00.000Z'),
      coveredByPayslip: false,
      monthlySalaryPaise: 2_700_000,
      workedDays: 9,
      workingDays: 27,
      salaryDuePaise: 900_000,
      earningsPaise: 0,
      incentivesPaise: 0,
      unpaidLeaveHalfDays: 0,
      unpaidLeavePaise: 0,
      deductionLines: [],
      tdsPaise: 0,
      ...over,
    });
    const created = (...userIds: string[]) =>
      userIds.map((userId) => ({ id: `slip-${userId}`, userId }));

    it('reads active monthly staff who joined by the month end', async () => {
      await service.run(as('ACCOUNTS'), '2026-09', NOW);
      expect(prisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            agencyId: as('ACCOUNTS').agencyId,
            archivedAt: null,
            paymentFrequency: 'MONTHLY',
            OR: [
              { joiningDate: null },
              { joiningDate: { lte: new Date('2026-09-30T00:00:00.000Z') } },
            ],
          },
          take: PAYROLL_RUN_MAX + 1,
        }),
      );
    });

    it('runs the monthly generate with room for a 2000-payslip run', async () => {
      prisma.user.findMany.mockResolvedValue([person('a', 3_500_000)]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
      await service.run(as('BOSS'), '2026-10', NOW);
      expect(prisma.$transaction).toHaveBeenCalledWith(
        expect.any(Function),
        BULK_WRITE_TRANSACTION,
      );
      expect(BULK_WRITE_TRANSACTION.timeout).toBeGreaterThan(5_000);
    });

    it('writes a payslip from each salary, skipping paid and unsalaried people', async () => {
      prisma.user.findMany.mockResolvedValue([
        person('a', 3_500_000),
        person('b', null),
        person('c', 0),
        person('d', 2_000_000, IN_FORCE),
      ]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
      const result = await service.run(as('BOSS'), '2026-10', NOW);
      expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith({
        data: [
          {
            userId: 'a',
            month: new Date('2026-10-01T00:00:00.000Z'),
            readThrough: new Date('2026-10-31T00:00:00.000Z'),
            grossPaise: 3_500_000,
            earningsPaise: 0,
            unpaidLeaveHalfDays: 0,
            unpaidLeavePaise: 0,
            deductionsPaise: 0,
            employerContributionsPaise: 0,
            generatedById: ME,
          },
        ],
        skipDuplicates: true,
        select: { id: true, userId: true },
      });
      expect(prisma.payslipVoid.update).not.toHaveBeenCalled();
      expect(result).toEqual({
        month: '2026-10',
        weekStart: null,
        created: 1,
        alreadyGenerated: 1,
        missingSalary: 2,
        negativeNet: 0,
        negativeNetPeople: [],
        settled: 0,
        settledPeople: [],
        grossPaise: 3_500_000,
        earningsPaise: 0,
        unpaidLeavePaise: 0,
        employerContributionsPaise: 0,
        agencyCostPaise: 3_500_000,
      });
      // No components, so no lines: today's payslips are unchanged.
      expect(prisma.payslipDeduction.createMany).not.toHaveBeenCalled();
    });

    describe('cycle policy (T-1691)', () => {
      const version = (
        effectiveFrom: string,
        cycleStartDay: number,
        scope: { scopeKind: string; scopeValue: string } = {
          scopeKind: 'AGENCY',
          scopeValue: '',
        },
      ) => ({
        version: cycleStartDay,
        ...scope,
        effectiveFrom: new Date(`${effectiveFrom}T00:00:00.000Z`),
        cycleStartDay,
      });
      const joinedBy = () =>
        (
          prisma.user.findMany.mock.calls[0][0] as {
            where: { OR: { joiningDate?: { lte: Date } }[] };
          }
        ).where.OR[1].joiningDate?.lte;

      it('runs a start day 26 version from the 26th to the 25th and reads leave and working days for that range', async () => {
        prisma.payrollCyclePolicy.findMany.mockResolvedValue([
          version('2026-01-01', 26),
        ]);
        await service.run(as('ACCOUNTS'), '2026-10', NOW);
        expect(joinedBy()).toEqual(new Date('2026-10-25T00:00:00.000Z'));
        expect(rules).toHaveBeenCalledWith(
          as('ACCOUNTS').agencyId,
          '2026-09-26',
          '2026-10-25',
        );
        expect(prisma.payrollCyclePolicy.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { agencyId: as('ACCOUNTS').agencyId },
          }),
        );
      });

      it('uses the version in force on the cycle start, not the 1st of the month', async () => {
        // A version of start day 26 effective 10 Oct: the cycle that would start 26 Sep is before it, so it stays the calendar month.
        prisma.payrollCyclePolicy.findMany.mockResolvedValue([
          version('2026-10-10', 26),
        ]);
        await service.run(as('ACCOUNTS'), '2026-10', NOW);
        expect(rules).toHaveBeenLastCalledWith(
          as('ACCOUNTS').agencyId,
          '2026-10-01',
          '2026-10-31',
        );
      });

      it('runs the calendar month when no version exists', async () => {
        await service.run(as('ACCOUNTS'), '2026-10', NOW);
        expect(rules).toHaveBeenLastCalledWith(
          as('ACCOUNTS').agencyId,
          '2026-10-01',
          '2026-10-31',
        );
      });

      it('runs each person on the most specific scoped version, one run per group (T-2149)', async () => {
        prisma.payrollCyclePolicy.findMany.mockResolvedValue([
          version('2026-01-01', 1),
          version('2026-01-01', 26, {
            scopeKind: 'EMPLOYEE',
            scopeValue: 'b',
          }),
        ]);
        // The first read groups the monthly people; then one read per group, by the ids it names.
        prisma.user.findMany
          .mockResolvedValueOnce([
            { id: 'a', department: null, employeeType: 'FULL_TIME' },
            { id: 'b', department: null, employeeType: 'FULL_TIME' },
          ])
          .mockImplementation((arg: { where: { id?: { in: string[] } } }) =>
            Promise.resolve(
              [person('a', 3_500_000), person('b', 2_000_000)].filter(
                (p) => arg.where.id?.in.includes(p.id) ?? false,
              ),
            ),
          );
        prisma.payslip.createManyAndReturn
          .mockResolvedValueOnce(created('a'))
          .mockResolvedValueOnce(created('b'));
        const result = await service.run(as('BOSS'), '2026-10', NOW);
        // The people reads of the runs (they name the pay frequency), not the later lookups.
        const reads = prisma.user.findMany.mock.calls
          .slice(1)
          .map(
            (call: unknown[]) =>
              call[0] as {
                where: { paymentFrequency?: string; id?: { in: string[] } };
              },
          )
          .filter((arg: { where: { paymentFrequency?: string } }) =>
            Boolean(arg.where.paymentFrequency),
          )
          .map((arg: { where: { id?: { in: string[] } } }) => arg.where.id);
        expect(reads).toEqual([{ in: ['a'] }, { in: ['b'] }]);
        // a runs the agency's calendar month, b their own 26th-to-25th cycle.
        expect(rules).toHaveBeenNthCalledWith(
          1,
          as('BOSS').agencyId,
          '2026-10-01',
          '2026-10-31',
        );
        expect(rules).toHaveBeenNthCalledWith(
          2,
          as('BOSS').agencyId,
          '2026-09-26',
          '2026-10-25',
        );
        expect(result).toMatchObject({
          created: 2,
          grossPaise: 5_500_000,
        });
      });

      it('after the start day moves from 1 to 7, the next month reads leave from the day after the month before ended (T-2507)', async () => {
        // September is 1 to 30 Sep; October's own cycle is 7 Sep to 6 Oct, but September's payslip has 7 to 30 Sep already.
        prisma.payrollCyclePolicy.findMany.mockResolvedValue([
          version('2026-08-15', 7),
        ]);
        prisma.user.findMany.mockResolvedValue([person('a', 2_600_000)]);
        prisma.leaveRequest.findMany.mockResolvedValue([
          {
            userId: 'a',
            startDate: new Date('2026-09-14T00:00:00.000Z'),
            endDate: new Date('2026-09-15T00:00:00.000Z'),
            startHalf: false,
            endHalf: false,
            halfDays: 4,
          },
        ]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
        await service.run(as('BOSS'), '2026-09', NOW);
        await service.run(as('BOSS'), '2026-10', NOW);
        const written = prisma.payslip.createManyAndReturn.mock.calls.map(
          (call) =>
            (call[0] as { data: { unpaidLeaveHalfDays: number }[] }).data[0]
              .unpaidLeaveHalfDays,
        );
        expect(written).toEqual([4, 0]);
      });

      it('files the payslip under the cycle month', async () => {
        prisma.payrollCyclePolicy.findMany.mockResolvedValue([
          version('2026-01-01', 26),
        ]);
        prisma.user.findMany.mockResolvedValue([person('a', 3_500_000)]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
        const result = await service.run(as('BOSS'), '2026-10', NOW);
        expect(result.month).toBe('2026-10');
        expect(
          (
            prisma.payslip.createManyAndReturn.mock.calls[0][0] as {
              data: { month: Date }[];
            }
          ).data[0].month,
        ).toEqual(new Date('2026-10-01T00:00:00.000Z'));
      });
    });

    describe('payslip ready notices (T-804)', () => {
      it('tells each person a payslip was written for, in the same transaction, and nobody else', async () => {
        prisma.user.findMany.mockResolvedValue([
          person('a', 3_500_000),
          person('b', 2_000_000, IN_FORCE),
        ]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
        await service.run(as('BOSS'), '2026-10', NOW);
        expect(prisma.notification.createMany).toHaveBeenCalledWith({
          data: [
            {
              userId: 'a',
              kind: 'PAYSLIP_READY',
              message: 'Your payslip for October 2026 is ready.',
            },
          ],
          skipDuplicates: undefined,
        });
      });

      it('sends nothing while staff self-service is off', async () => {
        selfService.mockResolvedValue(false);
        prisma.user.findMany.mockResolvedValue([person('a', 3_500_000)]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
        await service.run(as('BOSS'), '2026-10', NOW);
        expect(prisma.notification.createMany).not.toHaveBeenCalled();
      });

      it("sends nothing to a role that cannot open My payslips, whose link would be 'No access'", async () => {
        prisma.user.findMany.mockResolvedValue([
          { ...person('a', 3_500_000), role: 'ACCOUNTS' },
        ]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
        await service.run(as('BOSS'), '2026-10', NOW);
        expect(prisma.notification.createMany).not.toHaveBeenCalled();
      });
    });

    it('writes a voided payslip again from the salary now and links it to the void', async () => {
      prisma.user.findMany.mockResolvedValue([
        person(
          'a',
          4_000_000,
          { archivedAt: CREATED, voided: { id: 'v1', replacementId: 'old' } },
          { archivedAt: CREATED, voided: { id: 'v2', replacementId: null } },
        ),
      ]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
      const result = await service.run(as('ACCOUNTS'), '2026-10', NOW);
      expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [
            expect.objectContaining({ userId: 'a', grossPaise: 4_000_000 }),
          ],
        }),
      );
      expect(prisma.payslipVoid.update).toHaveBeenCalledTimes(1);
      expect(prisma.payslipVoid.update).toHaveBeenCalledWith({
        where: { id: 'v2' },
        data: { replacementId: 'slip-a' },
      });
      expect(result).toMatchObject({ created: 1, alreadyGenerated: 0 });
    });

    it('counts a payslip written by a racing run as already generated', async () => {
      prisma.user.findMany.mockResolvedValue([
        person('a', 100),
        person('b', 200, {
          archivedAt: CREATED,
          voided: { id: 'v', replacementId: null },
        }),
      ]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
      const result = await service.run(as('BOSS'), '2026-10', NOW);
      expect(result).toMatchObject({ created: 1, alreadyGenerated: 1 });
      // The racing run wrote b's payslip and links the void itself.
      expect(prisma.payslipVoid.update).not.toHaveBeenCalled();
    });

    describe('deductions (T-505, D-077)', () => {
      const PF = {
        id: 'c-pf',
        name: 'Provident fund',
        kind: 'PERCENT_OF_GROSS',
        value: 1200,
        capPaise: 180_000,
        yearlyCapPaise: null,
        appliesToRoles: [],
        appliesToEmployeeTypes: [],
        sortOrder: 0,
      };
      const FLAT = {
        id: 'c-flat',
        name: 'Professional tax',
        kind: 'FLAT_PAISE',
        value: 20_000,
        capPaise: null,
        yearlyCapPaise: null,
        appliesToRoles: [],
        appliesToEmployeeTypes: [],
        sortOrder: 1,
      };

      describe('versions and departments (T-2337, D-22337)', () => {
        const V1 = {
          ...FLAT,
          effectiveFrom: new Date('2026-01-01'),
        };
        const V2 = {
          ...FLAT,
          id: 'c-flat-2',
          seriesId: 'c-flat',
          value: 30_000,
          effectiveFrom: new Date('2026-10-01'),
        };
        const slipDeductions = () =>
          prisma.payslipDeduction.createMany.mock.calls.map((call) => call[0]);

        it('a past month keeps the version in force then, a later month uses the new one', async () => {
          prisma.deductionComponent.findMany.mockResolvedValue(
            [V1, V2].map(withVersion),
          );
          prisma.user.findMany.mockResolvedValue([person('a', 1_000_000)]);
          prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
          await service.run(as('BOSS'), '2026-09', NOW);
          expect(slipDeductions()[0]).toEqual({
            data: [
              expect.objectContaining({
                componentId: 'c-flat',
                amountPaise: 20_000,
              }),
            ],
          });
          prisma.payslipDeduction.createMany.mockClear();
          prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
          await service.run(as('BOSS'), '2026-10', NOW);
          expect(slipDeductions()[0]).toEqual({
            data: [
              expect.objectContaining({
                componentId: 'c-flat-2',
                amountPaise: 30_000,
              }),
            ],
          });
        });

        it('skips a component whose first version starts after the month', async () => {
          prisma.deductionComponent.findMany.mockResolvedValue(
            [V2, { ...V1, id: 'other', seriesId: 'other', name: 'Other' }].map(
              withVersion,
            ),
          );
          prisma.user.findMany.mockResolvedValue([person('a', 1_000_000)]);
          prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
          await service.run(as('BOSS'), '2026-09', NOW);
          expect(slipDeductions()[0].data).toHaveLength(1);
          expect(slipDeductions()[0].data[0]).toMatchObject({
            componentId: 'other',
          });
        });

        it('an override on the series holds across versions', async () => {
          prisma.deductionComponent.findMany.mockResolvedValue(
            [V1, V2].map(withVersion),
          );
          prisma.user.findMany.mockResolvedValue([person('a', 1_000_000)]);
          mockOverrides(prisma, [
            {
              userId: 'a',
              componentId: 'c-flat',
              exempt: true,
              kind: null,
              value: null,
              capPaise: null,
            },
          ]);
          prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
          await service.run(as('BOSS'), '2026-10', NOW);
          expect(prisma.payslipDeduction.createMany).not.toHaveBeenCalled();
        });

        it('a department component hits only that department', async () => {
          prisma.deductionComponent.findMany.mockResolvedValue(
            [{ ...V1, appliesToDepartments: ['sales'] }].map(withVersion),
          );
          prisma.user.findMany.mockResolvedValue([
            { ...person('sales', 1_000_000), department: ' Sales ' },
            { ...person('ops', 1_000_000), department: 'Ops' },
            { ...person('none', 1_000_000), department: null },
          ]);
          prisma.payslip.createManyAndReturn.mockResolvedValue(
            created('sales', 'ops', 'none'),
          );
          await service.run(as('BOSS'), '2026-10', NOW);
          expect(slipDeductions()[0]).toEqual({
            data: [expect.objectContaining({ payslipId: 'slip-sales' })],
          });
        });
      });

      it('reads every unarchived version in payslip order and uses the one in force', async () => {
        await service.run(as('BOSS'), '2026-10', NOW);
        expect(prisma.deductionComponent.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { agencyId: AGENCY, archivedAt: null },
            orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          }),
        );
      });

      it('copies each component as a line, with the total on the payslip', async () => {
        mockComponents(prisma, [PF, FLAT]);
        prisma.user.findMany.mockResolvedValue([person('a', 1_000_000)]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
        await service.run(as('BOSS'), '2026-10', NOW);
        // 12% of 10,000.00 is 1,200.00: under the 1,800.00 cap.
        expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
          expect.objectContaining({
            data: [
              expect.objectContaining({
                userId: 'a',
                grossPaise: 1_000_000,
                deductionsPaise: 140_000,
              }),
            ],
          }),
        );
        expect(prisma.payslipDeduction.createMany).toHaveBeenCalledWith({
          data: [
            {
              payslipId: 'slip-a',
              componentId: 'c-pf',
              name: 'Provident fund',
              kind: 'PERCENT_OF_GROSS',
              value: 1200,
              capPaise: 180_000,
              amountPaise: 120_000,
              sortOrder: 0,
            },
            {
              payslipId: 'slip-a',
              componentId: 'c-flat',
              name: 'Professional tax',
              kind: 'FLAT_PAISE',
              value: 20_000,
              capPaise: null,
              amountPaise: 20_000,
              sortOrder: 1,
            },
          ],
        });
      });

      it('holds a component to what is left of its yearly ceiling (T-753, D-079)', async () => {
        // Professional tax 200.00 a month, at most 2,500.00 a year; 2,400.00 already taken this year.
        const PT = { ...FLAT, yearlyCapPaise: 250_000 };
        mockComponents(prisma, [PT]);
        prisma.user.findMany.mockResolvedValue([
          person('a', 1_000_000),
          person('b', 1_000_000),
        ]);
        prisma.$queryRaw.mockResolvedValue([
          { userId: 'a', componentId: 'c-flat', paid: 240_000 },
          { userId: 'b', componentId: 'c-flat', paid: 250_000 },
        ]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a', 'b'));
        await service.run(as('BOSS'), '2026-10', NOW);
        expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
          expect.objectContaining({
            data: [
              expect.objectContaining({ userId: 'a', deductionsPaise: 10_000 }),
              expect.objectContaining({ userId: 'b', deductionsPaise: 0 }),
            ],
          }),
        );
        // Person b's ceiling is used up: no line for them at all.
        expect(prisma.payslipDeduction.createMany).toHaveBeenCalledWith({
          data: [
            expect.objectContaining({
              payslipId: 'slip-a',
              amountPaise: 10_000,
            }),
          ],
        });
      });

      it('takes the yearly ceiling in full for a person with no payslip yet this year', async () => {
        mockComponents(prisma, [{ ...FLAT, yearlyCapPaise: 25_000 }]);
        prisma.user.findMany.mockResolvedValue([person('new', 1_000_000)]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('new'));
        const result = await service.run(as('BOSS'), '2026-10', NOW);
        // No earlier payslip: the 20,000 flat amount fits under the 25,000 ceiling, and the unchanged
        // sums pass the lock's re-read.
        expect(result).toMatchObject({ created: 1, negativeNet: 0 });
        expect(prisma.payslipDeduction.createMany).toHaveBeenCalledWith({
          data: [expect.objectContaining({ amountPaise: 20_000 })],
        });
      });

      it('writes lines only for the people they apply to, leaving the others with none', async () => {
        mockComponents(prisma, [FLAT]);
        prisma.user.findMany.mockResolvedValue([
          person('with', 1_000_000),
          person('exempt', 1_000_000),
        ]);
        mockOverrides(prisma, [
          {
            userId: 'exempt',
            componentId: 'c-flat',
            exempt: true,
            kind: null,
            value: null,
            capPaise: null,
          },
        ]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(
          created('with', 'exempt'),
        );
        await service.run(as('BOSS'), '2026-10', NOW);
        expect(prisma.payslipDeduction.createMany).toHaveBeenCalledWith({
          data: [expect.objectContaining({ payslipId: 'slip-with' })],
        });
      });

      it('refuses with 409 and writes nothing when another run moved the yearly totals meanwhile', async () => {
        const PT = { ...FLAT, yearlyCapPaise: 250_000 };
        mockComponents(prisma, [PT]);
        prisma.user.findMany.mockResolvedValue([person('a', 1_000_000)]);
        prisma.$queryRaw
          .mockResolvedValueOnce([
            { userId: 'a', componentId: 'c-flat', paid: 100_000 },
          ])
          // Under the lock, another run's payslip is in.
          .mockResolvedValueOnce([
            { userId: 'a', componentId: 'c-flat', paid: 120_000 },
          ]);
        await expect(
          service.run(as('BOSS'), '2026-10', NOW),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
        expect(prisma.payslip.createManyAndReturn).not.toHaveBeenCalled();
      });

      it('takes no lock when no component has a yearly ceiling', async () => {
        mockComponents(prisma, [PF, FLAT]);
        prisma.user.findMany.mockResolvedValue([person('a', 1_000_000)]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
        await service.run(as('BOSS'), '2026-10', NOW);
        expect(prisma.$executeRaw).not.toHaveBeenCalled();
      });

      it('does not read the year at all when no component has a yearly ceiling', async () => {
        mockComponents(prisma, [PF, FLAT]);
        prisma.user.findMany.mockResolvedValue([person('a', 1_000_000)]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
        await service.run(as('BOSS'), '2026-10', NOW);
        // Only the lock on the people a payslip is written for (T-2507).
        expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
        expect(
          (prisma.$queryRaw.mock.calls[0] as [string[]])[0].join('?'),
        ).toContain('FROM "users"');
      });

      it('skips a component that does not apply to the person, and honours an override (T-752, D-085)', async () => {
        const MANAGERS_ONLY = { ...FLAT, appliesToRoles: ['MANAGER'] };
        mockComponents(prisma, [PF, MANAGERS_ONLY]);
        prisma.user.findMany.mockResolvedValue([
          person('a', 1_000_000),
          person('b', 1_000_000),
        ]);
        mockOverrides(prisma, [
          // a is exempt from PF; b is forced onto the manager-only flat amount at a different rate.
          {
            userId: 'a',
            componentId: 'c-pf',
            exempt: true,
            kind: null,
            value: null,
            capPaise: null,
          },
          {
            userId: 'b',
            componentId: 'c-flat',
            exempt: false,
            kind: 'FLAT_PAISE',
            value: 5_000,
            capPaise: null,
          },
        ]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a', 'b'));
        await service.run(as('BOSS'), '2026-10', NOW);
        expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
          expect.objectContaining({
            data: [
              expect.objectContaining({ userId: 'a', deductionsPaise: 0 }),
              expect.objectContaining({
                userId: 'b',
                deductionsPaise: 125_000,
              }),
            ],
          }),
        );
        expect(prisma.payslipDeduction.createMany).toHaveBeenCalledWith({
          data: [
            expect.objectContaining({
              payslipId: 'slip-b',
              componentId: 'c-pf',
              amountPaise: 120_000,
            }),
            expect.objectContaining({
              payslipId: 'slip-b',
              componentId: 'c-flat',
              value: 5_000,
              amountPaise: 5_000,
            }),
          ],
        });
      });

      it('holds a percentage to its cap', async () => {
        mockComponents(prisma, [PF]);
        prisma.user.findMany.mockResolvedValue([person('a', 5_000_000)]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
        await service.run(as('BOSS'), '2026-10', NOW);
        expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
          expect.objectContaining({
            data: [expect.objectContaining({ deductionsPaise: 180_000 })],
          }),
        );
      });

      it('writes no payslip when deductions pass the gross, names the person and still writes the others', async () => {
        mockComponents(prisma, [FLAT]);
        prisma.user.findMany.mockResolvedValue([
          person('low', 15_000),
          person('ok', 100_000),
        ]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('ok'));
        const result = await service.run(as('BOSS'), '2026-10', NOW);
        expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
          expect.objectContaining({
            data: [expect.objectContaining({ userId: 'ok' })],
          }),
        );
        expect(result).toMatchObject({
          created: 1,
          negativeNet: 1,
          negativeNetPeople: ['Deepa low'],
        });
      });

      it('writes nothing when a settlement for the month was approved after the run read them (T-2507)', async () => {
        prisma.user.findMany.mockResolvedValue([person('a', 100_000)]);
        prisma.deploymentSettlement.findMany
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([settledRow({ userId: 'a' })]);
        await expect(service.run(as('BOSS'), '2026-10', NOW)).rejects.toThrow(
          'A final settlement was just approved. Run payroll again.',
        );
        // The key stays free, or an approval by someone in this run would deadlock with it.
        const lock = prisma.$queryRaw.mock.calls.find((c) =>
          String(c[0]).includes('FROM "users"'),
        );
        expect(String(lock?.[0])).toContain('FOR NO KEY UPDATE');
        expect(prisma.payslip.createManyAndReturn).not.toHaveBeenCalled();
      });

      it("does not take last month's leave again from a person settled last month (T-2507)", async () => {
        // Start day 26: October reads 26 Sep to 25 Oct. The settlement of September already took the leave of 28 Sep.
        prisma.payrollCyclePolicy.findMany.mockResolvedValue([
          {
            version: 1,
            scopeKind: 'AGENCY',
            scopeValue: '',
            effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
            cycleStartDay: 26,
          },
        ]);
        prisma.user.findMany.mockResolvedValue([
          person('back', 2_600_000),
          person('stayed', 2_600_000),
        ]);
        prisma.leaveRequest.findMany.mockResolvedValue(
          ['back', 'stayed'].map((userId) => ({
            userId,
            startDate: new Date('2026-09-28T00:00:00.000Z'),
            endDate: new Date('2026-09-28T00:00:00.000Z'),
            startHalf: false,
            endHalf: false,
            halfDays: 2,
          })),
        );
        prisma.deploymentSettlement.findMany.mockResolvedValue([
          settledRow({
            userId: 'back',
            month: new Date('2026-09-01T00:00:00.000Z'),
            lastWorkingDay: new Date('2026-09-28T00:00:00.000Z'),
          }),
        ]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(
          created('back', 'stayed'),
        );
        const result = await service.run(as('BOSS'), '2026-10', NOW);
        expect(result).toMatchObject({ created: 2, settled: 0 });
        expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
          expect.objectContaining({
            data: [
              expect.objectContaining({
                userId: 'back',
                unpaidLeaveHalfDays: 0,
              }),
              expect.objectContaining({
                userId: 'stayed',
                unpaidLeaveHalfDays: 2,
              }),
            ],
          }),
        );
      });

      it('writes no payslip for a person with an approved settlement for the month and names them (T-1095)', async () => {
        prisma.user.findMany.mockResolvedValue([
          person('gone', 100_000),
          person('ok', 100_000),
        ]);
        prisma.deploymentSettlement.findMany.mockResolvedValue([settledRow()]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('ok'));
        const result = await service.run(as('BOSS'), '2026-10', NOW);
        expect(prisma.deploymentSettlement.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({ status: 'APPROVED' }),
          }),
        );
        expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
          expect.objectContaining({
            data: [expect.objectContaining({ userId: 'ok' })],
          }),
        );
        expect(result).toMatchObject({
          created: 1,
          settled: 1,
          settledPeople: ['Deepa gone'],
        });
      });

      describe('a person deployed again after a settled exit (T-2507, D-1110)', () => {
        const again = (over: Record<string, unknown> = {}) => ({
          userId: 'gone',
          startsOn: new Date('2026-10-12T00:00:00.000Z'),
          endsOn: null,
          ...over,
        });
        const data = () =>
          (
            prisma.payslip.createManyAndReturn.mock.calls[0][0] as {
              data: Record<string, unknown>[];
            }
          ).data[0];
        beforeEach(() => {
          prisma.user.findMany.mockResolvedValue([person('gone', 2_700_000)]);
          prisma.deploymentSettlement.findMany.mockResolvedValue([
            settledRow(),
          ]);
          prisma.payslip.createManyAndReturn.mockResolvedValue(created('gone'));
        });

        it('pays the days from the new start to the month end', async () => {
          prisma.employeeDeployment.findMany.mockResolvedValue([again()]);
          const result = await service.run(as('BOSS'), '2026-10', NOW);
          expect(result).toMatchObject({ created: 1, settled: 0 });
          // 12 to 31 October: 18 of 27 working days.
          expect(data()).toMatchObject({ grossPaise: 1_800_000 });
          expect(
            prisma.employeeDeployment.findMany.mock.calls[0][0].where,
          ).toMatchObject({
            userId: { in: ['gone'] },
            status: { in: ['ACTIVE', 'ENDED'] },
          });
        });

        it('takes flat, capped and yearly deductions once, whatever the settlement took', async () => {
          mockComponents(prisma, [
            FLAT,
            {
              ...FLAT,
              id: 'pf',
              name: 'Deepa PF',
              kind: 'PERCENT_OF_GROSS',
              value: 1200,
              capPaise: 180_000,
            },
            {
              ...FLAT,
              id: 'year',
              name: 'Deepa yearly',
              value: 40_000,
              yearlyCapPaise: 50_000,
            },
          ]);
          prisma.employeeDeployment.findMany.mockResolvedValue([again()]);
          prisma.deploymentSettlement.findMany.mockResolvedValue([
            settledRow({
              deductionLines: [
                { seriesId: FLAT.id, name: 'x', amountPaise: FLAT.value },
                { name: 'Deepa PF', amountPaise: 108_000 },
              ],
            }),
            settledRow({
              id: 's0',
              month: new Date('2026-06-01T00:00:00.000Z'),
              lastWorkingDay: new Date('2026-06-10T00:00:00.000Z'),
              deductionLines: [
                { seriesId: 'year', name: 'x', amountPaise: 35_000 },
              ],
            }),
          ]);
          await service.run(as('BOSS'), '2026-10', NOW);
          expect(data()).toMatchObject({ deductionsPaise: 72_000 + 15_000 });
        });

        it('takes only the leave the settlement did not, and none between the deployments', async () => {
          const leave = (start: string) => ({
            userId: 'gone',
            startDate: new Date(`${start}T00:00:00.000Z`),
            endDate: new Date(`${start}T00:00:00.000Z`),
            startHalf: false,
            endHalf: false,
            halfDays: 2,
          });
          prisma.employeeDeployment.findMany.mockResolvedValue([
            again({ startsOn: new Date('2026-10-20T00:00:00.000Z') }),
          ]);
          prisma.leaveRequest.findMany.mockResolvedValue([
            leave('2026-10-05'),
            leave('2026-10-15'),
            leave('2026-10-22'),
          ]);
          prisma.deploymentSettlement.findMany.mockResolvedValue([
            settledRow({ unpaidLeaveHalfDays: 2, unpaidLeavePaise: 40_000 }),
          ]);
          await service.run(as('BOSS'), '2026-10', NOW);
          expect(data()).toMatchObject({
            unpaidLeaveHalfDays: 2,
            // One day of 27, and the 60,000 the settlement could not take.
            unpaidLeavePaise: 100_000 + 60_000,
          });
        });

        it.each([
          ['no deployment after it', []],
          [
            'a deployment that starts on a day off only',
            [
              again({
                startsOn: new Date('2026-10-18T00:00:00.000Z'),
                endsOn: new Date('2026-10-18T00:00:00.000Z'),
              }),
            ],
          ],
        ])('skips and names them with %s', async (_, deployments) => {
          prisma.employeeDeployment.findMany.mockResolvedValue(deployments);
          const result = await service.run(as('BOSS'), '2026-10', NOW);
          expect(result).toMatchObject({
            created: 0,
            settled: 1,
            settledPeople: ['Deepa gone'],
          });
        });

        it('pays the whole month again when the settlement was covered by a payslip that is void now', async () => {
          prisma.deploymentSettlement.findMany.mockResolvedValue([
            settledRow({
              coveredByPayslip: true,
              workedDays: 9,
              salaryDuePaise: 0,
            }),
          ]);
          await service.run(as('BOSS'), '2026-10', NOW);
          expect(prisma.employeeDeployment.findMany).not.toHaveBeenCalled();
          expect(data()).toMatchObject({ grossPaise: 2_700_000 });
        });
      });

      it('reads each day once when a person moves between departments with different cycles (T-2507)', async () => {
        // September ran to the 30th in the old department. The new one's cycle is 26 September to 25 October.
        prisma.payrollCyclePolicy.findMany.mockResolvedValue([
          {
            version: 1,
            scopeKind: 'AGENCY',
            scopeValue: '',
            effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
            cycleStartDay: 26,
          },
        ]);
        prisma.user.findMany.mockResolvedValue([
          person('moved', 2_600_000),
          person('old', 2_600_000),
        ]);
        prisma.leaveRequest.findMany.mockResolvedValue(
          ['moved', 'old'].map((userId) => ({
            userId,
            startDate: new Date('2026-09-28T00:00:00.000Z'),
            endDate: new Date('2026-09-28T00:00:00.000Z'),
            startHalf: false,
            endHalf: false,
            halfDays: 2,
          })),
        );
        prisma.payslip.findMany.mockResolvedValue([
          {
            userId: 'moved',
            readThrough: new Date('2026-09-30T00:00:00.000Z'),
          },
          { userId: 'old', readThrough: null },
        ]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(
          created('moved', 'old'),
        );
        await service.run(as('BOSS'), '2026-10', NOW);
        expect(prisma.payslip.findMany.mock.calls[0][0].where).toEqual({
          userId: { in: ['moved', 'old'] },
          month: new Date('2026-09-01T00:00:00.000Z'),
          weekStart: null,
          archivedAt: null,
        });
        expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
          expect.objectContaining({
            data: [
              expect.objectContaining({
                userId: 'moved',
                unpaidLeaveHalfDays: 0,
                readThrough: new Date('2026-10-25T00:00:00.000Z'),
              }),
              // Written before the column: the cycle's own days, as before.
              expect.objectContaining({
                userId: 'old',
                unpaidLeaveHalfDays: 2,
              }),
            ],
          }),
        );
      });

      it('reads to where the voided payslip read when the department moved to another cycle since (T-2507)', async () => {
        // The voided payslip ran to 31 October. The new department's cycle ends on the 25th; November started on 1 November.
        prisma.payrollCyclePolicy.findMany.mockResolvedValue([
          {
            version: 1,
            scopeKind: 'AGENCY',
            scopeValue: '',
            effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
            cycleStartDay: 26,
            overtimeMultiplierBp: 10_000,
            overtimeStandardMinutes: 480,
          },
        ]);
        const voided = (readThrough: string | null) => ({
          archivedAt: NOW,
          readThrough: readThrough && new Date(`${readThrough}T00:00:00.000Z`),
          voided: { id: 'v1', replacementId: null },
        });
        prisma.user.findMany.mockResolvedValue([
          { ...person('moved', 2_600_000), payslips: [voided('2026-10-31')] },
          { ...person('old', 2_600_000), payslips: [voided(null)] },
        ]);
        prisma.leaveRequest.findMany.mockResolvedValue(
          ['moved', 'old'].map((userId) => ({
            userId,
            startDate: new Date('2026-10-26T00:00:00.000Z'),
            endDate: new Date('2026-10-27T00:00:00.000Z'),
            startHalf: false,
            endHalf: false,
            halfDays: 4,
          })),
        );
        const attendanceDay = {
          findMany: vi.fn().mockResolvedValue(
            ['moved', 'old'].map((userId) => ({
              userId,
              day: new Date('2026-10-28T00:00:00.000Z'),
              checkInAt: new Date('2026-10-28T04:00:00.000Z'),
              checkOutAt: new Date('2026-10-28T14:00:00.000Z'),
              breaks: [],
            })),
          ),
        };
        Object.assign(prisma, { attendanceDay });
        prisma.payslip.createManyAndReturn.mockResolvedValue(
          created('moved', 'old'),
        );
        await service.run(as('BOSS'), '2026-10', NOW);
        expect(
          prisma.leaveRequest.findMany.mock.calls[0][0].where.startDate,
        ).toEqual({ lte: new Date('2026-10-31T00:00:00.000Z') });
        expect(rules.mock.calls[0][2]).toBe('2026-10-31');
        const { data } = prisma.payslip.createManyAndReturn.mock
          .calls[0][0] as { data: Record<string, unknown>[] };
        expect(data[0]).toMatchObject({
          userId: 'moved',
          unpaidLeaveHalfDays: 4,
          readThrough: new Date('2026-10-31T00:00:00.000Z'),
        });
        expect(data[0].earningsPaise).toBeGreaterThan(0);
        expect(data[1]).toMatchObject({
          userId: 'old',
          unpaidLeaveHalfDays: 0,
          earningsPaise: 0,
          readThrough: new Date('2026-10-25T00:00:00.000Z'),
        });
      });

      it('writes nothing when every payslip would be negative', async () => {
        mockComponents(prisma, [FLAT]);
        prisma.user.findMany.mockResolvedValue([person('low', 15_000)]);
        const result = await service.run(as('BOSS'), '2026-10', NOW);
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(result).toEqual({
          month: '2026-10',
          weekStart: null,
          created: 0,
          alreadyGenerated: 0,
          missingSalary: 0,
          negativeNet: 1,
          negativeNetPeople: ['Deepa low'],
          settled: 0,
          settledPeople: [],
          grossPaise: 0,
          earningsPaise: 0,
          unpaidLeavePaise: 0,
          employerContributionsPaise: 0,
          agencyCostPaise: 0,
        });
      });

      it('lets deductions equal the gross: net 0 is not negative', async () => {
        mockComponents(prisma, [FLAT]);
        prisma.user.findMany.mockResolvedValue([person('a', 20_000)]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
        const result = await service.run(as('BOSS'), '2026-10', NOW);
        expect(result).toMatchObject({ created: 1, negativeNet: 0 });
      });
    });

    describe('unpaid leave (T-761, D-084)', () => {
      const leave = (
        startDate: string,
        endDate: string,
        halfDays: number,
        extra: Partial<{ startHalf: boolean; endHalf: boolean }> = {},
      ) => ({
        userId: 'a',
        startDate: new Date(`${startDate}T00:00:00.000Z`),
        endDate: new Date(`${endDate}T00:00:00.000Z`),
        startHalf: false,
        endHalf: false,
        halfDays,
        ...extra,
      });
      // October 2026 has 31 days and four Sundays: 27 working days. 2,700,000 paise = 100,000 a day.
      const SALARY = 2_700_000;

      it('reads only approved leave of unpaid types that touches the month', async () => {
        prisma.user.findMany.mockResolvedValue([person('a', SALARY)]);
        await service.run(as('BOSS'), '2026-10', NOW);
        expect(prisma.leaveRequest.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              userId: { in: ['a'] },
              status: 'APPROVED',
              leaveType: { paid: false },
              startDate: { lte: new Date('2026-10-31T00:00:00.000Z') },
              endDate: { gte: new Date('2026-10-01T00:00:00.000Z') },
            },
          }),
        );
      });

      it('pays two days less for two unpaid days, and stores the days and the amount', async () => {
        prisma.user.findMany.mockResolvedValue([person('a', SALARY)]);
        prisma.leaveRequest.findMany.mockResolvedValue([
          leave('2026-10-05', '2026-10-06', 4),
        ]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
        await service.run(as('BOSS'), '2026-10', NOW);
        expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
          expect.objectContaining({
            data: [
              expect.objectContaining({
                grossPaise: SALARY,
                unpaidLeaveHalfDays: 4,
                unpaidLeavePaise: 200_000,
              }),
            ],
          }),
        );
      });

      it('a month without unpaid leave takes nothing off', async () => {
        prisma.user.findMany.mockResolvedValue([person('a', SALARY)]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
        await service.run(as('BOSS'), '2026-10', NOW);
        expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
          expect.objectContaining({
            data: [
              expect.objectContaining({
                unpaidLeaveHalfDays: 0,
                unpaidLeavePaise: 0,
              }),
            ],
          }),
        );
      });

      it("uses each person's own holidays for their working days and day rate (T-2190a)", async () => {
        // Fri 9 Oct is a holiday for Ops only: 26 working days for Ops, 27 for everyone else.
        rules.mockResolvedValue({
          weeklyOffs: [0],
          weeklyOffScopes: [],
          holidays: new Map([
            ['2026-10-09', { name: 'Ops day', departments: ['Ops'] }],
          ]),
        });
        prisma.user.findMany.mockResolvedValue([
          { ...person('a', SALARY), department: 'ops' },
          { ...person('b', SALARY), department: 'Sales' },
          { ...person('c', SALARY), department: null },
        ]);
        prisma.leaveRequest.findMany.mockResolvedValue(
          ['a', 'b', 'c'].map((userId) => ({
            ...leave('2026-10-08', '2026-10-08', 2),
            userId,
          })),
        );
        prisma.payslip.createManyAndReturn.mockResolvedValue(
          created('a', 'b', 'c'),
        );
        await service.run(as('BOSS'), '2026-10', NOW);
        const data = (
          prisma.payslip.createManyAndReturn.mock.calls[0][0] as {
            data: { unpaidLeaveHalfDays: number; unpaidLeavePaise: number }[];
          }
        ).data;
        expect(
          data.map((d) => [d.unpaidLeaveHalfDays, d.unpaidLeavePaise]),
        ).toEqual([
          [2, 103_846],
          [2, 100_000],
          [2, 100_000],
        ]);
      });

      it("uses each person's own weekly offs for their working days, leave and day rate (T-2331a)", async () => {
        // October 2026 has 5 Fridays, 5 Saturdays and 4 Sundays. a: Friday off by their department (26 working days),
        // b: Saturday and Sunday off by their own scope over that department's (22), c: the agency's Sunday (27).
        rules.mockResolvedValue({
          weeklyOffs: [0],
          weeklyOffScopes: [
            { scopeKind: 'DEPARTMENT', scopeValue: 'ops', days: [5] },
            { scopeKind: 'EMPLOYEE', scopeValue: 'b', days: [0, 6] },
          ],
          holidays: new Map(),
        });
        prisma.user.findMany.mockResolvedValue([
          { ...person('a', SALARY), department: 'Ops' },
          { ...person('b', SALARY), department: 'ops' },
          { ...person('c', SALARY), department: 'Sales' },
        ]);
        // Fri 9 and Sat 10 October: a loses only the Saturday, b only the Friday, c both days, as each request stored it.
        prisma.leaveRequest.findMany.mockResolvedValue(
          (
            [
              ['a', 2],
              ['b', 2],
              ['c', 4],
            ] as const
          ).map(([userId, halfDays]) => ({
            ...leave('2026-10-09', '2026-10-10', halfDays),
            userId,
          })),
        );
        prisma.payslip.createManyAndReturn.mockResolvedValue(
          created('a', 'b', 'c'),
        );
        await service.run(as('BOSS'), '2026-10', NOW);
        const data = (
          prisma.payslip.createManyAndReturn.mock.calls[0][0] as {
            data: { unpaidLeaveHalfDays: number; unpaidLeavePaise: number }[];
          }
        ).data;
        expect(
          data.map((d) => [d.unpaidLeaveHalfDays, d.unpaidLeavePaise]),
        ).toEqual([
          [2, Math.round(SALARY / 26)],
          [2, Math.round(SALARY / 22)],
          [4, Math.round((SALARY * 2) / 27)],
        ]);
      });

      it('takes nothing off for unpaid leave dated before the person joined (T-2507)', async () => {
        prisma.user.findMany.mockResolvedValue([
          {
            ...person('a', SALARY),
            joiningDate: new Date('2026-10-06T00:00:00.000Z'),
          },
        ]);
        // Only 6 Oct, the first day, counts.
        prisma.leaveRequest.findMany.mockResolvedValue([
          leave('2026-10-05', '2026-10-06', 4),
        ]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
        await service.run(as('BOSS'), '2026-10', NOW);
        expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
          expect.objectContaining({
            data: [
              expect.objectContaining({
                unpaidLeaveHalfDays: 2,
                unpaidLeavePaise: 100_000,
              }),
            ],
          }),
        );
      });

      it('counts only the part of a request that falls in the month', async () => {
        prisma.user.findMany.mockResolvedValue([person('a', SALARY)]);
        // 29 Sep to 2 Oct: only 1 and 2 Oct (Thu, Fri) are in October.
        prisma.leaveRequest.findMany.mockResolvedValue([
          leave('2026-09-29', '2026-10-02', 8),
        ]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
        await service.run(as('BOSS'), '2026-10', NOW);
        expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
          expect.objectContaining({
            data: [
              expect.objectContaining({
                unpaidLeaveHalfDays: 4,
                unpaidLeavePaise: 200_000,
              }),
            ],
          }),
        );
      });

      it('deductions are held against pay after unpaid leave: a payslip that would net below zero is not written', async () => {
        prisma.user.findMany.mockResolvedValue([person('a', 100_000)]);
        // 20 of 27 days unpaid takes 74,074 off; a flat 30,000 deduction then passes what is left.
        prisma.leaveRequest.findMany.mockResolvedValue([
          leave('2026-10-05', '2026-10-30', 40),
        ]);
        mockComponents(prisma, [
          {
            id: 'c-flat',
            name: 'Professional tax',
            kind: 'FLAT_PAISE',
            value: 30_000,
            capPaise: null,
            yearlyCapPaise: null,
            appliesToRoles: [],
            appliesToEmployeeTypes: [],
            sortOrder: 0,
          },
        ]);
        const result = await service.run(as('BOSS'), '2026-10', NOW);
        expect(result.negativeNet).toBe(1);
        expect(prisma.payslip.createManyAndReturn).not.toHaveBeenCalled();
      });
    });

    describe('earnings (T-750, D-083)', () => {
      const CONVEYANCE = {
        id: 'e-conv',
        name: 'Conveyance allowance',
        kind: 'FLAT_PAISE',
        value: 160_000,
        capPaise: null,
        sortOrder: 0,
      };
      const INCENTIVE = {
        id: 'e-inc',
        name: 'Incentive',
        kind: 'PERCENT_OF_GROSS',
        value: 500,
        capPaise: 30_000,
        sortOrder: 1,
      };
      const FLAT_DEDUCTION = {
        id: 'c-flat',
        name: 'Professional tax',
        kind: 'FLAT_PAISE',
        value: 20_000,
        capPaise: null,
        yearlyCapPaise: null,
        appliesToRoles: [],
        appliesToEmployeeTypes: [],
        sortOrder: 0,
      };

      it('reads every unarchived version of the agency in payslip order, bounded', async () => {
        await service.run(as('BOSS'), '2026-10', NOW);
        expect(prisma.earningComponent.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { agencyId: AGENCY, archivedAt: null },
            orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
            take: EARNING_COMPONENTS_MAX * EARNING_VERSIONS_MAX,
          }),
        );
      });

      describe('versions', () => {
        const slipEarnings = () =>
          prisma.payslipEarning.createMany.mock.calls.map((call) => call[0]);
        const V1 = {
          ...CONVEYANCE,
          seriesId: 'e-conv',
          effectiveFrom: new Date('2026-01-01'),
        };
        const V2 = {
          ...CONVEYANCE,
          id: 'e-conv-2',
          seriesId: 'e-conv',
          value: 250_000,
          effectiveFrom: new Date('2026-10-01'),
        };

        it('a past month is priced with the version in force then, a later month with the new one', async () => {
          mockEarnings(prisma, [V1, V2]);
          prisma.user.findMany.mockResolvedValue([person('a', 1_000_000)]);
          prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
          await service.run(as('BOSS'), '2026-09', NOW);
          expect(slipEarnings()[0]).toEqual({
            data: [
              expect.objectContaining({
                componentId: 'e-conv',
                value: 160_000,
                amountPaise: 160_000,
              }),
            ],
          });
          prisma.payslipEarning.createMany.mockClear();
          prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
          await service.run(as('BOSS'), '2026-10', NOW);
          expect(slipEarnings()[0]).toEqual({
            data: [
              expect.objectContaining({
                componentId: 'e-conv-2',
                value: 250_000,
                amountPaise: 250_000,
              }),
            ],
          });
        });

        it('a month before the first version pays no such earning', async () => {
          mockEarnings(prisma, [V1, V2]);
          prisma.user.findMany.mockResolvedValue([person('a', 1_000_000)]);
          prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
          await service.run(as('BOSS'), '2025-12', NOW);
          expect(slipEarnings()).toEqual([]);
        });

        it('skips a series whose version in force is switched off, though an older one was active', async () => {
          mockEarnings(prisma, [V1, { ...V2, active: false }]);
          prisma.user.findMany.mockResolvedValue([person('a', 1_000_000)]);
          prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
          await service.run(as('BOSS'), '2026-10', NOW);
          expect(slipEarnings()).toEqual([]);
        });
      });

      it('copies each earning as a line, with the total on the payslip', async () => {
        mockEarnings(prisma, [CONVEYANCE, INCENTIVE]);
        prisma.user.findMany.mockResolvedValue([person('a', 1_000_000)]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
        await service.run(as('BOSS'), '2026-10', NOW);
        // 5% of 10,000.00 is 500.00, held to the 300.00 cap; plus 1,600.00 flat.
        expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
          expect.objectContaining({
            data: [
              expect.objectContaining({
                grossPaise: 1_000_000,
                earningsPaise: 190_000,
                deductionsPaise: 0,
              }),
            ],
          }),
        );
        expect(prisma.payslipEarning.createMany).toHaveBeenCalledWith({
          data: [
            {
              payslipId: 'slip-a',
              componentId: 'e-conv',
              name: 'Conveyance allowance',
              kind: 'FLAT_PAISE',
              value: 160_000,
              capPaise: null,
              amountPaise: 160_000,
              sortOrder: 0,
            },
            {
              payslipId: 'slip-a',
              componentId: 'e-inc',
              name: 'Incentive',
              kind: 'PERCENT_OF_GROSS',
              value: 500,
              capPaise: 30_000,
              amountPaise: 30_000,
              sortOrder: 1,
            },
          ],
        });
      });

      it('pays a monthly person their approved incentives as one component-less line and marks them paid (T-783, D-119)', async () => {
        prisma.user.findMany.mockResolvedValue([person('a', 1_000_000)]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
        prisma.incentive.findMany.mockResolvedValue([
          { id: 'inc-1', recipientId: 'a', amountPaise: 500_000 },
          { id: 'inc-2', recipientId: 'a', amountPaise: 250_000 },
        ]);
        prisma.incentive.updateMany.mockResolvedValue({ count: 2 });
        await service.run(as('BOSS'), '2026-10', NOW);
        // Only the approved ones approved before the next month starts, and only while their joining still counts.
        expect(prisma.incentive.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              status: 'APPROVED',
              recipientId: { in: ['a'] },
              approvedAt: { lt: new Date('2026-10-31T18:30:00.000Z') },
            }) as unknown,
          }),
        );
        expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
          expect.objectContaining({
            data: [expect.objectContaining({ earningsPaise: 750_000 })],
          }),
        );
        expect(prisma.payslipEarning.createMany).toHaveBeenCalledWith({
          data: [
            {
              payslipId: 'slip-a',
              componentId: null,
              name: 'Incentives',
              kind: 'FLAT_PAISE',
              value: 750_000,
              capPaise: null,
              amountPaise: 750_000,
              sortOrder: 100_000,
            },
          ],
        });
        expect(prisma.incentive.updateMany).toHaveBeenCalledWith({
          where: { id: { in: ['inc-1', 'inc-2'] }, status: 'APPROVED' },
          data: { status: 'PAID', paidVia: 'PAYSLIP', payslipId: 'slip-a' },
        });
        expect(prisma.incentiveEvent.createMany).toHaveBeenCalled();
      });

      it('fails the run with a 409 when an incentive changed since it was read', async () => {
        prisma.user.findMany.mockResolvedValue([person('a', 1_000_000)]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
        prisma.incentive.findMany.mockResolvedValue([
          { id: 'inc-1', recipientId: 'a', amountPaise: 500_000 },
        ]);
        prisma.incentive.updateMany.mockResolvedValue({ count: 0 });
        await expect(service.run(as('BOSS'), '2026-10', NOW)).rejects.toThrow(
          /just changed/,
        );
      });

      it('writes no earning lines when there are no components', async () => {
        prisma.user.findMany.mockResolvedValue([person('a', 1_000_000)]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
        await service.run(as('BOSS'), '2026-10', NOW);
        expect(prisma.payslipEarning.createMany).not.toHaveBeenCalled();
      });

      it('lets earnings cover deductions that pass the gross', async () => {
        mockEarnings(prisma, [CONVEYANCE]);
        mockComponents(prisma, [FLAT_DEDUCTION]);
        // Gross 150.00 < deduction 200.00, but 1,600.00 of earnings are added.
        prisma.user.findMany.mockResolvedValue([person('a', 15_000)]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
        const result = await service.run(as('BOSS'), '2026-10', NOW);
        expect(result).toMatchObject({ created: 1, negativeNet: 0 });
      });

      it('still refuses a payslip whose deductions pass gross plus earnings', async () => {
        mockEarnings(prisma, [{ ...CONVEYANCE, value: 1_000 }]);
        mockComponents(prisma, [FLAT_DEDUCTION]);
        prisma.user.findMany.mockResolvedValue([person('a', 15_000)]);
        const result = await service.run(as('BOSS'), '2026-10', NOW);
        expect(result).toMatchObject({ created: 0, negativeNet: 1 });
      });
    });

    describe('employer contributions (T-754, D-086)', () => {
      const PF = {
        id: 'x-pf',
        name: 'Employer PF',
        kind: 'PERCENT_OF_GROSS',
        value: 1200,
        capPaise: 180_000,
        appliesToEmployeeTypes: [],
        wageCeilingPaise: null,
        ceilingRule: 'CAP_BASE',
        rounding: 'PAISE_HALF_UP',
        sortOrder: 0,
      };
      const ESI = {
        id: 'x-esi',
        name: 'Employer ESI',
        kind: 'PERCENT_OF_GROSS',
        value: 325,
        capPaise: null,
        appliesToEmployeeTypes: [],
        wageCeilingPaise: null,
        ceilingRule: 'CAP_BASE',
        rounding: 'PAISE_HALF_UP',
        sortOrder: 1,
      };

      it('reads only active, unarchived components in payslip order', async () => {
        await service.run(as('BOSS'), '2026-10', NOW);
        expect(
          prisma.employerContributionComponent.findMany,
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            // The version in force on the period's last day (T-900, D-357): 31 October 2026.
            where: {
              agencyId: AGENCY,
              archivedAt: null,
              active: true,
              effectiveFrom: { lte: new Date('2026-10-31T00:00:00.000Z') },
              OR: [
                { effectiveTo: null },
                { effectiveTo: { gte: new Date('2026-10-31T00:00:00.000Z') } },
              ],
            },
            orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          }),
        );
      });

      it('copies each contribution as a line and reports the agency cost, net untouched', async () => {
        prisma.employerContributionComponent.findMany.mockResolvedValue([
          PF,
          ESI,
        ]);
        mockEarnings(prisma, [
          {
            id: 'e',
            name: 'Allowance',
            kind: 'FLAT_PAISE',
            value: 100_000,
            capPaise: null,
            sortOrder: 0,
          },
        ]);
        prisma.user.findMany.mockResolvedValue([person('a', 1_000_000)]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
        const result = await service.run(as('BOSS'), '2026-10', NOW);
        // 12% of 10,000.00 = 1,200.00 (under the 1,800.00 cap); 3.25% = 325.00.
        expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
          expect.objectContaining({
            data: [
              expect.objectContaining({
                grossPaise: 1_000_000,
                earningsPaise: 100_000,
                deductionsPaise: 0,
                employerContributionsPaise: 152_500,
              }),
            ],
          }),
        );
        expect(
          prisma.payslipEmployerContribution.createMany,
        ).toHaveBeenCalledWith({
          data: [
            {
              payslipId: 'slip-a',
              componentId: 'x-pf',
              name: 'Employer PF',
              kind: 'PERCENT_OF_GROSS',
              value: 1200,
              capPaise: 180_000,
              amountPaise: 120_000,
              sortOrder: 0,
            },
            {
              payslipId: 'slip-a',
              componentId: 'x-esi',
              name: 'Employer ESI',
              kind: 'PERCENT_OF_GROSS',
              value: 325,
              capPaise: null,
              amountPaise: 32_500,
              sortOrder: 1,
            },
          ],
        });
        expect(result).toMatchObject({
          created: 1,
          grossPaise: 1_000_000,
          earningsPaise: 100_000,
          employerContributionsPaise: 152_500,
          agencyCostPaise: 1_252_500,
        });
      });

      it('counts only the payslips this run wrote in the cost', async () => {
        prisma.employerContributionComponent.findMany.mockResolvedValue([PF]);
        prisma.user.findMany.mockResolvedValue([
          person('a', 1_000_000),
          person('b', 2_000_000),
        ]);
        // Another run wrote b's payslip first: skipDuplicates returns only a.
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
        const result = await service.run(as('BOSS'), '2026-10', NOW);
        expect(result).toMatchObject({
          created: 1,
          alreadyGenerated: 1,
          grossPaise: 1_000_000,
          employerContributionsPaise: 120_000,
          agencyCostPaise: 1_120_000,
        });
      });

      it('writes no lines and costs gross alone when there are no components', async () => {
        prisma.user.findMany.mockResolvedValue([person('a', 1_000_000)]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(created('a'));
        const result = await service.run(as('BOSS'), '2026-10', NOW);
        expect(
          prisma.payslipEmployerContribution.createMany,
        ).not.toHaveBeenCalled();
        expect(result).toMatchObject({
          employerContributionsPaise: 0,
          agencyCostPaise: 1_000_000,
        });
      });

      it('does not make a payslip negative: deductions are held to pay, contributions are not in it', async () => {
        prisma.employerContributionComponent.findMany.mockResolvedValue([PF]);
        mockComponents(prisma, [
          {
            id: 'c',
            name: 'Tax',
            kind: 'FLAT_PAISE',
            value: 20_000,
            capPaise: null,
            yearlyCapPaise: null,
            appliesToRoles: [],
            appliesToEmployeeTypes: [],
            sortOrder: 0,
          },
        ]);
        // Gross 150.00: the 12% contribution is 18.00, but a 200.00 deduction still passes pay.
        prisma.user.findMany.mockResolvedValue([person('a', 15_000)]);
        const result = await service.run(as('BOSS'), '2026-10', NOW);
        expect(result).toMatchObject({ created: 0, negativeNet: 1 });
      });
    });

    it('writes nothing when nobody is due', async () => {
      prisma.user.findMany.mockResolvedValue([person('a', 100, IN_FORCE)]);
      const result = await service.run(as('BOSS'), '2026-10', NOW);
      expect(prisma.payslip.createManyAndReturn).not.toHaveBeenCalled();
      expect(result).toEqual({
        month: '2026-10',
        weekStart: null,
        created: 0,
        alreadyGenerated: 1,
        missingSalary: 0,
        negativeNet: 0,
        negativeNetPeople: [],
        settled: 0,
        settledPeople: [],
        grossPaise: 0,
        earningsPaise: 0,
        unpaidLeavePaise: 0,
        employerContributionsPaise: 0,
        agencyCostPaise: 0,
      });
    });

    it('allows a month that has started in India but not yet in UTC', async () => {
      // 31 Oct 2026, 20:00 UTC is already 1 Nov in India.
      await service.run(
        as('BOSS'),
        '2026-11',
        new Date('2026-10-31T20:00:00Z'),
      );
      expect(prisma.user.findMany).toHaveBeenCalled();
    });

    it("refuses a month that hasn't started in India", async () => {
      await expect(
        service.run(as('BOSS'), '2026-11', NOW),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.user.findMany).not.toHaveBeenCalled();
    });

    it('fails rather than paying only some people past the cap', async () => {
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      prisma.user.findMany.mockResolvedValue(
        Array.from({ length: PAYROLL_RUN_MAX + 1 }, (_, i) =>
          person(String(i), 100),
        ),
      );
      await expect(
        service.run(as('BOSS'), '2026-10', NOW),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining(String(PAYROLL_RUN_MAX)),
      );
      warn.mockRestore();
      expect(prisma.payslip.createManyAndReturn).not.toHaveBeenCalled();
    });
  });

  describe('TDS on salary (T-751, D-134)', () => {
    /** Made-up rules for the tests: nothing here is a real rate (the same as `tds.spec.ts`). */
    const RULES = {
      regime: 'NEW',
      standardDeductionPaise: 5_000_000,
      rebateLimitPaise: 50_000_000,
      rebateMaxPaise: 1_250_000,
      cessBasisPoints: 400,
      slabs: [
        { fromPaise: 0, rateBasisPoints: 0 },
        { fromPaise: 30_000_000, rateBasisPoints: 500 },
        { fromPaise: 60_000_000, rateBasisPoints: 1000 },
        { fromPaise: 90_000_000, rateBasisPoints: 2000 },
      ],
    };
    const SALARY = 10_000_000;
    const person = (id: string, taxRegime = 'NEW', salaryPaise = SALARY) => ({
      id,
      name: `Deepa ${id}`,
      role: 'RECRUITER',
      employeeType: 'FULL_TIME',
      taxRegime,
      salaryPaise,
      payslips: [],
    });
    const written = (...userIds: string[]) =>
      userIds.map((userId) => ({ id: `slip-${userId}`, userId }));

    beforeEach(() => {
      prisma.taxRegimeConfig.findMany.mockResolvedValue([RULES]);
    });

    it('takes no TDS, reads no year and takes no lock while the Owner has entered no rules', async () => {
      prisma.taxRegimeConfig.findMany.mockResolvedValue([]);
      prisma.user.findMany.mockResolvedValue([person('a')]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(written('a'));
      await service.run(as('BOSS'), '2026-10', NOW);
      expect(prisma.payslip.groupBy).not.toHaveBeenCalled();
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
      expect(prisma.payslipDeduction.createMany).not.toHaveBeenCalled();
    });

    it('projects a person with no payslips yet from this month, and writes the TDS as a component-less line', async () => {
      prisma.user.findMany.mockResolvedValue([person('a')]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(written('a'));
      await service.run(as('BOSS'), '2026-10', NOW);
      // October: 6 months left x 100,000 = 600,000: taxable 550,000 -> 12,500 + cess 500 = 13,000 over 6 months
      const tds = Math.round(1_300_000 / 6);
      expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [
            expect.objectContaining({
              deductionsPaise: tds,
              tdsPaise: tds,
            }),
          ],
        }),
      );
      expect(prisma.payslipDeduction.createMany).toHaveBeenCalledWith({
        data: [
          {
            payslipId: 'slip-a',
            componentId: null,
            name: 'TDS (new regime)',
            kind: 'FLAT_PAISE',
            value: tds,
            capPaise: null,
            amountPaise: tds,
            sortOrder: TDS_LINE_SORT_ORDER,
          },
        ],
      });
    });

    it('follows the pay and tax so far this year', async () => {
      prisma.user.findMany.mockResolvedValue([person('a')]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(written('a'));
      // April to September at 100,000, each taking 8,233.33
      prisma.payslip.groupBy.mockResolvedValue([
        {
          userId: 'a',
          _sum: {
            grossPaise: 6 * SALARY,
            earningsPaise: 0,
            unpaidLeavePaise: 0,
            tdsPaise: 6 * 823_333,
          },
        },
      ]);
      await service.run(as('BOSS'), '2026-10', NOW);
      expect(prisma.payslip.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            archivedAt: null,
            userId: { in: ['a'] },
            month: {
              gte: new Date('2026-04-01T00:00:00.000Z'),
              lt: new Date('2026-10-01T00:00:00.000Z'),
            },
          },
        }),
      );
      // 12 x 100,000 -> tax 98,800; (9,880,000 - 4,939,998) / 6
      expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [expect.objectContaining({ tdsPaise: 823_334 })],
        }),
      );
    });

    it("counts an earlier settlement's income and TDS refund (T-2507)", async () => {
      prisma.user.findMany.mockResolvedValue([person('a')]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(written('a'));
      prisma.payslip.groupBy.mockResolvedValue([
        {
          userId: 'a',
          _sum: {
            grossPaise: 5 * SALARY,
            earningsPaise: 0,
            unpaidLeavePaise: 0,
            tdsPaise: 6 * 823_333 + 50_000,
          },
        },
      ]);
      prisma.deploymentSettlement.findMany.mockResolvedValue([
        {
          id: 's1',
          userId: 'a',
          month: new Date('2026-09-01T00:00:00.000Z'),
          lastWorkingDay: new Date('2026-09-30T00:00:00.000Z'),
          coveredByPayslip: false,
          monthlySalaryPaise: SALARY,
          workedDays: 26,
          workingDays: 26,
          salaryDuePaise: SALARY,
          earningsPaise: 0,
          incentivesPaise: 0,
          unpaidLeaveHalfDays: 0,
          unpaidLeavePaise: 0,
          deductionLines: [],
          tdsPaise: -50_000,
        },
      ]);
      await service.run(as('BOSS'), '2026-10', NOW);
      // The same year as "follows the pay and tax so far this year".
      expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [expect.objectContaining({ tdsPaise: 823_334 })],
        }),
      );
    });

    it('takes whatever tax is left in the last month of the year', async () => {
      prisma.user.findMany.mockResolvedValue([person('a')]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(written('a'));
      // April to February at 100,000 with no TDS taken yet
      prisma.payslip.groupBy.mockResolvedValue([
        {
          userId: 'a',
          _sum: {
            grossPaise: 11 * SALARY,
            earningsPaise: 0,
            unpaidLeavePaise: 0,
            tdsPaise: 0,
          },
        },
      ]);
      await service.run(
        as('BOSS'),
        '2027-03',
        new Date('2027-03-10T06:30:00Z'),
      );
      // 12 x 100,000 -> tax 98,800, all of it in March
      expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [expect.objectContaining({ tdsPaise: 9_880_000 })],
        }),
      );
    });

    it('works the tax out on pay after unpaid leave, and adds the month’s earnings to the projection', async () => {
      mockEarnings(prisma, [
        {
          id: 'e1',
          name: 'Allowance',
          kind: 'FLAT_PAISE',
          value: 2_000_000,
          capPaise: null,
          sortOrder: 0,
        },
      ]);
      prisma.user.findMany.mockResolvedValue([person('a')]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(written('a'));
      await service.run(as('BOSS'), '2026-10', NOW);
      // October, 6 months left at 120,000 (salary and allowance) = 720,000: taxable 670,000
      // -> 15,000 + 7,000 = 22,000 + cess 880 = 22,880 over 6 months
      const tds = Math.round(2_288_000 / 6);
      expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [expect.objectContaining({ tdsPaise: tds })],
        }),
      );
    });

    it('gives a person on a regime with no rules entered no TDS', async () => {
      prisma.user.findMany.mockResolvedValue([person('a', 'OLD')]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(written('a'));
      await service.run(as('BOSS'), '2026-10', NOW);
      expect(prisma.payslipDeduction.createMany).not.toHaveBeenCalled();
    });

    it('counts the TDS in the negative-net test: no payslip when it passes the pay', async () => {
      prisma.taxRegimeConfig.findMany.mockResolvedValue([
        {
          ...RULES,
          standardDeductionPaise: 0,
          rebateLimitPaise: 0,
          rebateMaxPaise: 0,
          slabs: [{ fromPaise: 0, rateBasisPoints: 10_000 }],
        },
      ]);
      prisma.user.findMany.mockResolvedValue([person('a')]);
      const result = await service.run(as('BOSS'), '2026-10', NOW);
      expect(result).toMatchObject({
        created: 0,
        negativeNet: 1,
        negativeNetPeople: ['Deepa a'],
      });
      expect(prisma.payslip.createManyAndReturn).not.toHaveBeenCalled();
    });

    it('refuses with 409 and writes nothing when another run changed the person’s year meanwhile', async () => {
      prisma.user.findMany.mockResolvedValue([person('a')]);
      prisma.payslip.groupBy
        .mockResolvedValueOnce([])
        // Under the lock, an earlier month's payslip is in.
        .mockResolvedValueOnce([
          {
            userId: 'a',
            _sum: {
              grossPaise: SALARY,
              earningsPaise: 0,
              unpaidLeavePaise: 0,
              tdsPaise: 800_000,
            },
          },
        ]);
      await expect(
        service.run(as('BOSS'), '2026-10', NOW),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      expect(prisma.payslip.createManyAndReturn).not.toHaveBeenCalled();
    });

    it('takes no TDS on a weekly payslip and does not read the rules', async () => {
      prisma.user.findMany.mockResolvedValue([person('a', 'NEW', 900_000)]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(written('a'));
      await service.runWeekly(as('BOSS'), '2026-10-05', NOW);
      expect(prisma.taxRegimeConfig.findMany).not.toHaveBeenCalled();
      expect(prisma.payslipDeduction.createMany).not.toHaveBeenCalled();
    });

    it('flags the component-less deduction line as the TDS in the response', async () => {
      prisma.payslip.findFirst.mockResolvedValue({
        ...row,
        deductionsPaise: 150_000,
        tdsPaise: 150_000,
        deductions: [
          {
            componentId: null,
            name: 'TDS (new regime)',
            kind: 'FLAT_PAISE',
            value: 150_000,
            capPaise: null,
            amountPaise: 150_000,
          },
          {
            componentId: 'c-1',
            name: 'Professional tax',
            kind: 'FLAT_PAISE',
            value: 20_000,
            capPaise: null,
            amountPaise: 20_000,
          },
        ],
      });
      const slip = await service.findOne(as('BOSS'), SLIP);
      expect(slip.tdsPaise).toBe(150_000);
      expect(slip.deductions.map((d) => [d.name, d.tds])).toEqual([
        ['TDS (new regime)', true],
        ['Professional tax', false],
      ]);
    });
  });

  describe('costReport (T-754, D-086)', () => {
    it('totals the month in the database and adds gross, earnings and contributions', async () => {
      prisma.payslip.aggregate.mockResolvedValue({
        _count: { _all: 2 },
        _sum: {
          grossPaise: 3_000_000,
          earningsPaise: 100_000,
          deductionsPaise: 250_000,
          employerContributionsPaise: 400_000,
        },
      });
      prisma.payslipEmployerContribution.groupBy.mockResolvedValue([
        { name: 'Employer ESI', _sum: { amountPaise: 100_000 } },
        { name: 'Employer PF', _sum: { amountPaise: 300_000 } },
      ]);
      const report = await service.costReport(as('ACCOUNTS'), '2026-10');
      expect(report).toEqual({
        month: '2026-10',
        payslips: 2,
        statutoryPayslips: 1,
        grossPaise: 3_000_000,
        earningsPaise: 100_000,
        deductionsPaise: 250_000,
        netPaise: 2_850_000,
        unpaidLeavePaise: 0,
        employerContributionsPaise: 400_000,
        settlements: 0,
        settlementPaise: 0,
        agencyCostPaise: 3_500_000,
        contributions: [
          { name: 'Employer ESI', amountPaise: 100_000 },
          { name: 'Employer PF', amountPaise: 300_000 },
        ],
      });
      // Payslips in force for that month, in the caller's scope.
      expect(prisma.payslip.aggregate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              expect.anything(),
              { archivedAt: null },
              { month: new Date('2026-10-01T00:00:00.000Z') },
            ],
          },
        }),
      );
    });

    it('takes the pay not paid for unpaid leave off the cost and off net (D-084)', async () => {
      prisma.payslip.aggregate.mockResolvedValue({
        _count: { _all: 1 },
        _sum: {
          grossPaise: 3_000_000,
          earningsPaise: 100_000,
          unpaidLeavePaise: 200_000,
          deductionsPaise: 250_000,
          employerContributionsPaise: 400_000,
        },
      });
      prisma.payslipEmployerContribution.groupBy.mockResolvedValue([]);
      expect(await service.costReport(as('BOSS'), '2026-10')).toMatchObject({
        unpaidLeavePaise: 200_000,
        netPaise: 2_650_000,
        agencyCostPaise: 3_300_000,
      });
    });

    describe('with final settlements (T-2508, D-22508b)', () => {
      beforeEach(() => {
        prisma.payslip.aggregate.mockResolvedValue({
          _count: { _all: 1 },
          _sum: { grossPaise: 3_000_000 },
        });
        prisma.deploymentSettlement.aggregate.mockResolvedValue({
          _count: { _all: 2 },
          _sum: {
            salaryDuePaise: 1_000_000,
            earningsPaise: 50_000,
            incentivesPaise: 20_000,
            unpaidLeavePaise: 60_000,
            noticeShortfallPaise: 10_000,
          },
        });
      });

      it('adds the approved ones of the month to the cost, on their own line, and not to net pay', async () => {
        expect(await service.costReport(as('BOSS'), '2026-10')).toMatchObject({
          payslips: 1,
          netPaise: 3_000_000,
          settlements: 2,
          settlementPaise: 1_000_000,
          agencyCostPaise: 4_000_000,
        });
      });

      it.each(['BOSS', 'ACCOUNTS'] as const)(
        'reads the approved settlements of the month in the agency for %s',
        async (role) => {
          await service.costReport(as(role), '2026-10');
          expect(
            prisma.deploymentSettlement.aggregate.mock.calls[0][0].where,
          ).toEqual({
            AND: [
              settlementScope(as(role)),
              {
                status: 'APPROVED',
                month: new Date('2026-10-01T00:00:00.000Z'),
              },
            ],
          });
        },
      );
    });

    it('is zero for a month with no payslips', async () => {
      prisma.payslip.count.mockResolvedValue(0);
      prisma.payslip.aggregate.mockResolvedValue({
        _count: { _all: 0 },
        _sum: {
          grossPaise: null,
          earningsPaise: null,
          deductionsPaise: null,
          employerContributionsPaise: null,
        },
      });
      expect(await service.costReport(as('BOSS'), '2026-09')).toEqual({
        month: '2026-09',
        payslips: 0,
        statutoryPayslips: 0,
        grossPaise: 0,
        earningsPaise: 0,
        deductionsPaise: 0,
        netPaise: 0,
        unpaidLeavePaise: 0,
        employerContributionsPaise: 0,
        settlements: 0,
        settlementPaise: 0,
        agencyCostPaise: 0,
        contributions: [],
      });
    });
  });

  describe('a payslip that pays part of its month (T-2508, D-22508b)', () => {
    const settled = {
      userId: OTHER,
      month: new Date('2026-10-01T00:00:00.000Z'),
      lastWorkingDay: new Date('2026-10-15T00:00:00.000Z'),
    };

    it('says which days it pays when a settlement paid the days before', async () => {
      prisma.deploymentSettlement.findMany.mockResolvedValue([settled]);
      prisma.employeeDeployment.findMany.mockResolvedValue([
        {
          userId: OTHER,
          startsOn: new Date('2026-10-19T00:00:00.000Z'),
          endsOn: null,
          status: 'ACTIVE',
          changes: [],
        },
      ]);
      const found = await service.findOne(as('BOSS'), SLIP);
      // 19 to 31 October 2026 without the Sunday; the month has four Sundays.
      expect(found.partMonth).toEqual({
        from: '2026-10-19',
        to: '2026-10-31',
        paidDays: 12,
        workingDays: 27,
      });
      expect(
        prisma.deploymentSettlement.findMany.mock.calls[0][0].where,
      ).toEqual({
        userId: { in: [OTHER] },
        month: { in: [settled.month] },
        status: 'APPROVED',
        coveredByPayslip: false,
      });
    });

    it("counts the part by the person's own weekly offs (T-2331a)", async () => {
      rules.mockResolvedValue({
        weeklyOffs: [0],
        weeklyOffScopes: [
          { scopeKind: 'EMPLOYEE', scopeValue: OTHER, days: [0, 6] },
        ],
        holidays: new Map(),
      });
      prisma.deploymentSettlement.findMany.mockResolvedValue([settled]);
      prisma.employeeDeployment.findMany.mockResolvedValue([
        {
          userId: OTHER,
          startsOn: new Date('2026-10-19T00:00:00.000Z'),
          endsOn: null,
          status: 'ACTIVE',
          changes: [],
        },
      ]);
      // 19 to 31 October without two Saturdays and a Sunday; the month without five Saturdays and four Sundays.
      expect((await service.findOne(as('BOSS'), SLIP)).partMonth).toMatchObject(
        { paidDays: 10, workingDays: 22 },
      );
    });

    it('reads no deployment and no calendar when nothing was settled', async () => {
      const page = await service.list(as('BOSS'), { page: 1, pageSize: 10 });
      expect(page.items[0]?.partMonth).toBeNull();
      expect(prisma.employeeDeployment.findMany).not.toHaveBeenCalled();
      expect(rules).not.toHaveBeenCalled();
    });

    it('asks nothing for a weekly payslip', async () => {
      prisma.payslip.findFirst.mockResolvedValue({
        ...row,
        weekStart: new Date('2026-10-05T00:00:00.000Z'),
      });
      expect((await service.findOne(as('BOSS'), SLIP)).partMonth).toBeNull();
      expect(prisma.deploymentSettlement.findMany).not.toHaveBeenCalled();
    });
  });

  describe('statutoryReturn (T-1102, D-381)', () => {
    it('refuses a month with more exportable payslips than a run holds', async () => {
      prisma.payslip.findMany.mockResolvedValue(
        Array.from({ length: PAYROLL_RUN_MAX + 1 }, () => ({
          user: { name: 'Deepa', email: 'd@example.test' },
          employerContributions: [],
        })),
      );
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      await expect(
        service.statutoryReturn(as('BOSS'), '2026-10'),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining(String(PAYROLL_RUN_MAX)),
      );
      warn.mockRestore();
      expect(prisma.payslip.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ take: PAYROLL_RUN_MAX + 1 }),
      );
    });
  });

  describe('runWeekly (T-506, D-093)', () => {
    const WEEK = '2026-10-05';
    const WEEK_DATE = new Date('2026-10-05T00:00:00.000Z');
    const slip = (
      archivedAt: Date | null,
      voided: { id: string; replacementId: string | null } | null = null,
    ) => ({ archivedAt, voided });
    const weekly = (
      id: string,
      salaryPaise: number | null,
      ...payslips: ReturnType<typeof slip>[]
    ) => ({
      id,
      name: `Deepa ${id}`,
      role: 'RECRUITER',
      employeeType: 'FULL_TIME',
      salaryPaise,
      payslips,
    });
    const written = (...userIds: string[]) =>
      userIds.map((userId) => ({ id: `slip-${userId}`, userId }));

    it('reads active weekly staff who joined by the Sunday of the week', async () => {
      await service.runWeekly(as('ACCOUNTS'), WEEK, NOW);
      expect(prisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            agencyId: as('ACCOUNTS').agencyId,
            archivedAt: null,
            paymentFrequency: 'WEEKLY',
            OR: [
              { joiningDate: null },
              { joiningDate: { lte: new Date('2026-10-11T00:00:00.000Z') } },
            ],
          },
          take: PAYROLL_RUN_MAX + 1,
        }),
      );
    });

    it('writes one payslip per person from the weekly salary, for the Monday and its month', async () => {
      prisma.user.findMany.mockResolvedValue([
        weekly('a', 900_000),
        weekly('b', null),
        weekly('c', 700_000, slip(null)),
      ]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(written('a'));
      const result = await service.runWeekly(as('BOSS'), WEEK, NOW);
      expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith({
        data: [
          {
            userId: 'a',
            month: new Date('2026-10-01T00:00:00.000Z'),
            weekStart: WEEK_DATE,
            grossPaise: 900_000,
            earningsPaise: 0,
            unpaidLeaveHalfDays: 0,
            unpaidLeavePaise: 0,
            deductionsPaise: 0,
            employerContributionsPaise: 0,
            generatedById: ME,
          },
        ],
        skipDuplicates: true,
        select: { id: true, userId: true },
      });
      expect(result).toEqual({
        month: '2026-10',
        weekStart: WEEK,
        created: 1,
        alreadyGenerated: 1,
        missingSalary: 1,
        negativeNet: 0,
        negativeNetPeople: [],
        settled: 0,
        settledPeople: [],
        grossPaise: 900_000,
        earningsPaise: 0,
        unpaidLeavePaise: 0,
        employerContributionsPaise: 0,
        agencyCostPaise: 900_000,
      });
      // No components and no leave: nothing but the weekly salary, and no lines.
      expect(prisma.payslipDeduction.createMany).not.toHaveBeenCalled();
    });

    it('puts a week that starts in September in September', async () => {
      prisma.user.findMany.mockResolvedValue([weekly('a', 900_000)]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(written('a'));
      const result = await service.runWeekly(as('BOSS'), '2026-09-28', NOW);
      expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [
            expect.objectContaining({
              month: new Date('2026-09-01T00:00:00.000Z'),
              weekStart: new Date('2026-09-28T00:00:00.000Z'),
            }),
          ],
        }),
      );
      expect(result.month).toBe('2026-09');
    });

    it('writes a voided week again and links it to the void', async () => {
      prisma.user.findMany.mockResolvedValue([
        weekly('a', 900_000, slip(CREATED, { id: 'v1', replacementId: null })),
      ]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(written('a'));
      await service.runWeekly(as('ACCOUNTS'), WEEK, NOW);
      expect(prisma.payslipVoid.update).toHaveBeenCalledWith({
        where: { id: 'v1' },
        data: { replacementId: 'slip-a' },
      });
    });

    it('counts a payslip a racing run wrote as already generated', async () => {
      prisma.user.findMany.mockResolvedValue([
        weekly('a', 100),
        weekly('b', 200),
      ]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(written('a'));
      const result = await service.runWeekly(as('BOSS'), WEEK, NOW);
      expect(result).toMatchObject({
        created: 1,
        alreadyGenerated: 1,
        grossPaise: 100,
      });
    });

    it("prices a week that ends in the next month on its own month's version (T-900, D-357)", async () => {
      // The week of Monday 26 October 2026 ends on 1 November: it is an October payslip, read on 31 October like the preview.
      await service.runWeekly(
        as('BOSS'),
        '2026-10-26',
        new Date('2026-11-02T06:30:00Z'),
      );
      expect(
        prisma.employerContributionComponent.findMany,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            effectiveFrom: { lte: new Date('2026-10-31T00:00:00.000Z') },
          }),
        }),
      );
    });

    it('writes nothing when nobody is due', async () => {
      const result = await service.runWeekly(as('BOSS'), WEEK, NOW);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(result).toMatchObject({ created: 0, weekStart: WEEK });
    });

    it('refuses a day that is not a Monday (400)', async () => {
      await expect(
        service.runWeekly(as('BOSS'), '2026-10-06', NOW),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.user.findMany).not.toHaveBeenCalled();
    });

    it('refuses a week that has not started in India (400), but takes the current one', async () => {
      await expect(
        service.runWeekly(as('BOSS'), '2026-10-12', NOW),
      ).rejects.toThrow(BadRequestException);
      // 10 Oct 2026 is a Saturday: the week of Monday the 5th is the current one.
      await expect(
        service.runWeekly(as('BOSS'), WEEK, NOW),
      ).resolves.toBeDefined();
    });

    it.each([
      // [Monday, month it is filed under, the Sunday the joining-date bound stops at]
      ['2026-12-28', '2026-12', '2027-01-03'],
      ['2024-02-26', '2024-02', '2024-03-03'],
      ['2026-06-01', '2026-06', '2026-06-07'],
      ['2026-08-31', '2026-08', '2026-09-06'],
      ['2026-03-30', '2026-03', '2026-04-05'],
    ])(
      'week of %s is filed under %s and takes people who joined by %s',
      async (monday, month, sunday) => {
        prisma.user.findMany.mockResolvedValue([weekly('a', 500_000)]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(written('a'));
        const result = await service.runWeekly(
          as('BOSS'),
          monday,
          new Date('2027-02-01T06:30:00Z'),
        );
        expect(prisma.user.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              OR: [
                { joiningDate: null },
                { joiningDate: { lte: new Date(`${sunday}T00:00:00.000Z`) } },
              ],
            }),
          }),
        );
        expect(prisma.user.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            select: expect.objectContaining({
              payslips: expect.objectContaining({
                where: { weekStart: new Date(`${monday}T00:00:00.000Z`) },
              }),
            }),
          }),
        );
        expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
          expect.objectContaining({
            data: [
              expect.objectContaining({
                month: new Date(`${month}-01T00:00:00.000Z`),
                weekStart: new Date(`${monday}T00:00:00.000Z`),
              }),
            ],
          }),
        );
        expect(result).toMatchObject({ month, weekStart: monday });
      },
    );

    it('never reads an archived person: leavers are excluded in the query', async () => {
      await service.runWeekly(as('BOSS'), WEEK, NOW);
      expect(prisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ archivedAt: null }),
        }),
      );
    });

    it('stores the weekly salary exactly, to the paisa, whatever its size', async () => {
      prisma.user.findMany.mockResolvedValue([
        weekly('a', 123_457),
        weekly('b', 1),
        weekly('c', 2_147_483_647),
      ]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(
        written('a', 'b', 'c'),
      );
      const result = await service.runWeekly(as('BOSS'), WEEK, NOW);
      const { data } = prisma.payslip.createManyAndReturn.mock.calls[0][0];
      expect(data.map((d: { grossPaise: number }) => d.grossPaise)).toEqual([
        123_457, 1, 2_147_483_647,
      ]);
      // Every amount is a whole number of paise and the total is their exact sum.
      for (const d of data) expect(Number.isInteger(d.grossPaise)).toBe(true);
      expect(result.grossPaise).toBe(123_457 + 1 + 2_147_483_647);
      expect(result.agencyCostPaise).toBe(result.grossPaise);
    });

    describe('components and unpaid leave (T-521, D-101)', () => {
      const PF = {
        id: 'c-pf',
        name: 'Provident fund',
        kind: 'PERCENT_OF_GROSS',
        value: 1200,
        capPaise: null,
        yearlyCapPaise: null,
        appliesToRoles: [],
        appliesToEmployeeTypes: [],
        sortOrder: 0,
      };
      const FLAT = {
        id: 'c-flat',
        name: 'Professional tax',
        kind: 'FLAT_PAISE',
        value: 20_000,
        capPaise: null,
        yearlyCapPaise: null,
        appliesToRoles: [],
        appliesToEmployeeTypes: [],
        sortOrder: 1,
      };
      const BONUS = {
        id: 'e-bonus',
        name: 'Attendance bonus',
        kind: 'FLAT_PAISE',
        value: 100_000,
        capPaise: null,
        sortOrder: 0,
      };
      const EMPLOYER = {
        id: 'x-pf',
        name: 'Employer PF',
        kind: 'PERCENT_OF_GROSS',
        value: 1300,
        capPaise: null,
        appliesToEmployeeTypes: [],
        wageCeilingPaise: null,
        ceilingRule: 'CAP_BASE',
        rounding: 'PAISE_HALF_UP',
        sortOrder: 0,
      };
      const firstData = (call = 0) =>
        prisma.payslip.createManyAndReturn.mock.calls[call][0].data[0];

      it("works each component out on a month's pay and splits it across the Mondays of the month", async () => {
        // October 2026 has four Mondays (5, 12, 19, 26): a month's pay is 4 x 9,000.00 = 36,000.00.
        mockComponents(prisma, [PF, FLAT]);
        mockEarnings(prisma, [BONUS]);
        prisma.employerContributionComponent.findMany.mockResolvedValue([
          EMPLOYER,
        ]);
        prisma.user.findMany.mockResolvedValue([weekly('a', 900_000)]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(written('a'));
        const result = await service.runWeekly(as('BOSS'), WEEK, NOW);
        // PF 12% of 36,000.00 = 4,320.00, a quarter is 1,080.00 = 12% of the week. Tax 200.00 / 4 = 50.00.
        // Bonus 1,000.00 / 4 = 250.00. Employer PF 13% of 36,000.00 = 4,680.00 / 4 = 1,170.00.
        expect(firstData()).toMatchObject({
          grossPaise: 900_000,
          earningsPaise: 25_000,
          deductionsPaise: 113_000,
          employerContributionsPaise: 117_000,
        });
        expect(prisma.payslipDeduction.createMany).toHaveBeenCalledWith({
          data: [
            expect.objectContaining({
              payslipId: 'slip-a',
              componentId: 'c-pf',
              value: 1200,
              amountPaise: 108_000,
            }),
            expect.objectContaining({
              componentId: 'c-flat',
              amountPaise: 5_000,
            }),
          ],
        });
        expect(prisma.payslipEarning.createMany).toHaveBeenCalledWith({
          data: [expect.objectContaining({ amountPaise: 25_000 })],
        });
        expect(
          prisma.payslipEmployerContribution.createMany,
        ).toHaveBeenCalledWith({
          data: [expect.objectContaining({ amountPaise: 117_000 })],
        });
        expect(result).toMatchObject({
          grossPaise: 900_000,
          earningsPaise: 25_000,
          employerContributionsPaise: 117_000,
          agencyCostPaise: 900_000 + 25_000 + 117_000,
        });
      });

      it('gives the paise a flat amount leaves over to the last week, so the weeks add up to the month', async () => {
        // November 2026 has five Mondays; 200.03 does not split evenly.
        mockComponents(prisma, [{ ...FLAT, value: 20_003 }]);
        prisma.user.findMany.mockResolvedValue([weekly('a', 900_000)]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(written('a'));
        const later = new Date('2026-12-10T06:30:00Z');
        const mondays = [
          '2026-11-02',
          '2026-11-09',
          '2026-11-16',
          '2026-11-23',
          '2026-11-30',
        ];
        for (const monday of mondays) {
          await service.runWeekly(as('BOSS'), monday, later);
        }
        const amounts = mondays.map(
          (_, call) => firstData(call).deductionsPaise as number,
        );
        expect(amounts).toEqual([4_000, 4_000, 4_000, 4_000, 4_003]);
        expect(amounts.reduce((a, b) => a + b, 0)).toBe(20_003);
      });

      it("holds a percent component to its cap on the month's amount, then splits it", async () => {
        // 12% of 36,000.00 is 4,320.00, held to 1,800.00 a month: 450.00 a week.
        mockComponents(prisma, [{ ...PF, capPaise: 180_000 }]);
        prisma.user.findMany.mockResolvedValue([weekly('a', 900_000)]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(written('a'));
        await service.runWeekly(as('BOSS'), WEEK, NOW);
        expect(firstData().deductionsPaise).toBe(45_000);
      });

      it('applies applicability and per-person exemptions as the monthly run does', async () => {
        const MANAGERS_ONLY = {
          ...PF,
          id: 'c-mgr',
          appliesToRoles: ['MANAGER'],
        };
        mockComponents(prisma, [MANAGERS_ONLY, FLAT]);
        prisma.user.findMany.mockResolvedValue([
          weekly('a', 900_000),
          weekly('b', 900_000),
        ]);
        mockOverrides(prisma, [
          {
            userId: 'b',
            componentId: 'c-flat',
            exempt: true,
            kind: null,
            value: null,
            capPaise: null,
          },
        ]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(written('a', 'b'));
        await service.runWeekly(as('BOSS'), WEEK, NOW);
        // a is not a Manager, so only the tax; b is exempt from the tax too.
        expect(prisma.payslipDeduction.createMany).toHaveBeenCalledWith({
          data: [
            expect.objectContaining({
              payslipId: 'slip-a',
              componentId: 'c-flat',
              amountPaise: 5_000,
            }),
          ],
        });
        const { data } = prisma.payslip.createManyAndReturn.mock.calls[0][0];
        expect(
          data.map((d: { deductionsPaise: number }) => d.deductionsPaise),
        ).toEqual([5_000, 0]);
      });

      it("holds the week's share to what is left of the yearly ceiling, leaving out only this week", async () => {
        mockComponents(prisma, [{ ...FLAT, yearlyCapPaise: 250_000 }]);
        prisma.user.findMany.mockResolvedValue([weekly('a', 900_000)]);
        prisma.$queryRaw.mockResolvedValue([
          { userId: 'a', componentId: 'c-flat', paid: 248_000 },
        ]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(written('a'));
        await service.runWeekly(as('BOSS'), WEEK, NOW);
        // The week's 50.00 is held to the 20.00 left.
        expect(firstData().deductionsPaise).toBe(2_000);
        // The year's sum leaves out this week's payslip only: the month and the Monday are both passed.
        const values = prisma.$queryRaw.mock.calls[0].slice(1);
        expect(values).toContain('2026-10-01');
        expect(values).toContain(WEEK);
        // Re-read under the lock before the write, as in the monthly run.
        expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      });

      it("names a person whose deductions pass the week's pay and writes no payslip for them", async () => {
        // 40,000.00 a month is 10,000.00 a week, more than the 9,000.00 salary.
        mockComponents(prisma, [{ ...FLAT, value: 4_000_000 }]);
        prisma.user.findMany.mockResolvedValue([weekly('a', 900_000)]);
        const result = await service.runWeekly(as('BOSS'), WEEK, NOW);
        expect(result).toMatchObject({
          created: 0,
          negativeNet: 1,
          negativeNetPeople: ['Deepa a'],
        });
        expect(prisma.payslip.createManyAndReturn).not.toHaveBeenCalled();
      });

      it("takes unpaid leave off per day: the weekly salary / the week's working days", async () => {
        // Week of Mon 5 Oct 2026: Sunday off and a holiday on Tue 6 Oct leave 5 working days.
        rules.mockResolvedValue({
          weeklyOffs: [0],
          weeklyOffScopes: [],
          holidays: new Map([
            ['2026-10-06', { name: 'Holiday', departments: [] }],
          ]),
        });
        const leave = (
          startDate: string,
          endDate: string,
          halfDays: number,
          startHalf = false,
        ) => ({
          userId: 'a',
          startDate: new Date(`${startDate}T00:00:00.000Z`),
          endDate: new Date(`${endDate}T00:00:00.000Z`),
          startHalf,
          endHalf: false,
          halfDays,
        });
        prisma.user.findMany.mockResolvedValue([weekly('a', 900_000)]);
        prisma.leaveRequest.findMany.mockResolvedValue([
          // Thu 1 to Wed 7 Oct: only Mon 5 and Wed 7 are this week's working days (2 days).
          leave('2026-10-01', '2026-10-07', 10),
          // Fri 9 Oct, half a day.
          leave('2026-10-09', '2026-10-09', 1, true),
        ]);
        prisma.payslip.createManyAndReturn.mockResolvedValue(written('a'));
        await service.runWeekly(as('BOSS'), WEEK, NOW);
        expect(rules).toHaveBeenCalledWith(AGENCY, '2026-10-05', '2026-10-11');
        expect(prisma.leaveRequest.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              startDate: { lte: new Date('2026-10-11T00:00:00.000Z') },
              endDate: { gte: WEEK_DATE },
            }),
          }),
        );
        // 2.5 days of 5: 9,000.00 x 5 / 10 = 4,500.00.
        expect(firstData()).toMatchObject({
          unpaidLeaveHalfDays: 5,
          unpaidLeavePaise: 450_000,
        });
      });
    });

    it('is idempotent: a second run for the same week writes nothing and reports who was paid', async () => {
      prisma.user.findMany.mockResolvedValue([
        weekly('a', 900_000),
        weekly('b', 800_000),
      ]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(written('a', 'b'));
      const first = await service.runWeekly(as('BOSS'), WEEK, NOW);
      expect(first).toMatchObject({ created: 2, alreadyGenerated: 0 });

      // Same people, now each holding a payslip in force for the week.
      prisma.user.findMany.mockResolvedValue([
        weekly('a', 900_000, slip(null)),
        weekly('b', 800_000, slip(null)),
      ]);
      prisma.payslip.createManyAndReturn.mockClear();
      prisma.$transaction.mockClear();
      const second = await service.runWeekly(as('BOSS'), WEEK, NOW);
      expect(second).toMatchObject({
        created: 0,
        alreadyGenerated: 2,
        grossPaise: 0,
      });
      expect(prisma.payslip.createManyAndReturn).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('a voided week does not count as paid, and an in-force one beside it does', async () => {
      prisma.user.findMany.mockResolvedValue([
        weekly('voided', 100, slip(CREATED, { id: 'v', replacementId: null })),
        weekly('paid', 200, slip(null)),
        weekly('both', 300, slip(CREATED), slip(null)),
      ]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(written('voided'));
      const result = await service.runWeekly(as('BOSS'), WEEK, NOW);
      expect(result).toMatchObject({ created: 1, alreadyGenerated: 2 });
    });

    it('counts a person with no salary or a zero salary as missing, not as paid', async () => {
      prisma.user.findMany.mockResolvedValue([
        weekly('none', null),
        weekly('zero', 0),
        weekly('ok', 100),
      ]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(written('ok'));
      const result = await service.runWeekly(as('BOSS'), WEEK, NOW);
      expect(result).toMatchObject({ created: 1, missingSalary: 2 });
    });

    it('takes the current week on its Sunday and refuses the next Monday', async () => {
      // 11 Oct 2026 is the Sunday of the week of 5 Oct; 12 Oct starts the next week.
      const sunday = new Date('2026-10-11T12:00:00Z');
      await expect(
        service.runWeekly(as('BOSS'), WEEK, sunday),
      ).resolves.toBeDefined();
      await expect(
        service.runWeekly(as('BOSS'), '2026-10-12', sunday),
      ).rejects.toThrow(
        "You can't run payroll for a week that hasn't started.",
      );
      // The Monday itself, early in India (UTC still on Sunday), is already the new week.
      await expect(
        service.runWeekly(
          as('BOSS'),
          '2026-10-12',
          new Date('2026-10-11T19:00:00Z'),
        ),
      ).resolves.toBeDefined();
    });

    it('counts everyone as already generated, and costs nothing, when a racing run wrote every payslip first', async () => {
      prisma.user.findMany.mockResolvedValue([
        weekly('a', 900_000),
        weekly('b', 800_000),
      ]);
      prisma.payslip.createManyAndReturn.mockResolvedValue([]);
      const result = await service.runWeekly(as('BOSS'), WEEK, NOW);
      expect(result).toMatchObject({
        created: 0,
        alreadyGenerated: 2,
        grossPaise: 0,
        agencyCostPaise: 0,
        missingSalary: 0,
      });
      // Nothing was written, so no void is linked either.
      expect(prisma.payslipVoid.update).not.toHaveBeenCalled();
    });

    it('does not link a void that already has its replacement', async () => {
      prisma.user.findMany.mockResolvedValue([
        weekly('a', 900_000, slip(CREATED, { id: 'v', replacementId: 'old' })),
      ]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(written('a'));
      const result = await service.runWeekly(as('BOSS'), WEEK, NOW);
      expect(result.created).toBe(1);
      expect(prisma.payslipVoid.update).not.toHaveBeenCalled();
    });

    it('links only the void that is still open when a week was voided twice', async () => {
      prisma.user.findMany.mockResolvedValue([
        weekly(
          'a',
          900_000,
          slip(CREATED, { id: 'v1', replacementId: 'old' }),
          slip(CREATED, { id: 'v2', replacementId: null }),
        ),
      ]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(written('a'));
      await service.runWeekly(as('BOSS'), WEEK, NOW);
      expect(prisma.payslipVoid.update).toHaveBeenCalledTimes(1);
      expect(prisma.payslipVoid.update).toHaveBeenCalledWith({
        where: { id: 'v2' },
        data: { replacementId: 'slip-a' },
      });
    });

    it('treats a negative salary as missing, like none or zero, and writes nothing for it', async () => {
      prisma.user.findMany.mockResolvedValue([
        weekly('neg', -500),
        weekly('none', null),
      ]);
      const result = await service.runWeekly(as('BOSS'), WEEK, NOW);
      expect(result).toMatchObject({ created: 0, missingSalary: 2 });
      expect(prisma.payslip.createManyAndReturn).not.toHaveBeenCalled();
    });

    it('takes the Monday of this week on the very minute India reaches it, not a minute before', async () => {
      // Sunday 18:30 UTC is Monday 00:00 in India.
      await expect(
        service.runWeekly(
          as('BOSS'),
          '2026-10-12',
          new Date('2026-10-11T18:30:00Z'),
        ),
      ).resolves.toBeDefined();
      await expect(
        service.runWeekly(
          as('BOSS'),
          '2026-10-12',
          new Date('2026-10-11T18:29:59Z'),
        ),
      ).rejects.toThrow(
        "You can't run payroll for a week that hasn't started.",
      );
    });

    it('takes a week that starts today when today is a Monday in India', async () => {
      const mondayNoon = new Date('2026-10-12T06:30:00Z');
      await expect(
        service.runWeekly(as('BOSS'), '2026-10-12', mondayNoon),
      ).resolves.toMatchObject({ weekStart: '2026-10-12' });
    });

    it('says why a non-Monday is refused', async () => {
      await expect(
        service.runWeekly(as('BOSS'), '2026-10-11', NOW),
      ).rejects.toThrow('A week starts on a Monday.');
    });

    it('fails rather than paying only some people past the cap', async () => {
      prisma.user.findMany.mockResolvedValue(
        Array.from({ length: PAYROLL_RUN_MAX + 1 }, (_, i) =>
          weekly(`u${i}`, 100),
        ),
      );
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      await expect(service.runWeekly(as('BOSS'), WEEK, NOW)).rejects.toThrow(
        UnprocessableEntityException,
      );
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    });
  });

  describe('the monthly run beside weekly payslips (T-506)', () => {
    const PF = {
      id: 'c-pf',
      name: 'Provident fund',
      kind: 'PERCENT_OF_GROSS',
      value: 1200,
      capPaise: null,
      yearlyCapPaise: null,
      appliesToRoles: [],
      appliesToEmployeeTypes: [],
      sortOrder: 0,
    };
    const EMPLOYER = {
      id: 'x-pf',
      name: 'Employer PF',
      kind: 'PERCENT_OF_GROSS',
      value: 1300,
      capPaise: null,
      appliesToEmployeeTypes: [],
      wageCeilingPaise: null,
      ceilingRule: 'CAP_BASE',
      rounding: 'PAISE_HALF_UP',
      sortOrder: 0,
    };
    const written = (...userIds: string[]) =>
      userIds.map((userId) => ({ id: `slip-${userId}`, userId }));
    const monthly = (id: string, salaryPaise: number) => ({
      id,
      name: `Deepa ${id}`,
      role: 'RECRUITER',
      employeeType: 'FULL_TIME',
      salaryPaise,
      payslips: [],
    });

    it("looks for the month's monthly payslip only, never a weekly one filed under the same month", async () => {
      await service.run(as('BOSS'), '2026-10', NOW);
      expect(prisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ paymentFrequency: 'MONTHLY' }),
          select: expect.objectContaining({
            payslips: expect.objectContaining({
              where: {
                month: new Date('2026-10-01T00:00:00.000Z'),
                weekStart: null,
              },
            }),
          }),
        }),
      );
    });

    it('answers with no week and the whole month, and writes no weekStart', async () => {
      prisma.user.findMany.mockResolvedValue([monthly('a', 2_700_000)]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(written('a'));
      const result = await service.run(as('BOSS'), '2026-10', NOW);
      expect(result).toMatchObject({ month: '2026-10', weekStart: null });
      const { data } = prisma.payslip.createManyAndReturn.mock.calls[0][0];
      expect(data[0].weekStart).toBeUndefined();
      expect(data[0].month).toEqual(new Date('2026-10-01T00:00:00.000Z'));
    });

    it('still works out unpaid leave, an exempting override and an employer share together', async () => {
      mockComponents(prisma, [PF]);
      prisma.employerContributionComponent.findMany.mockResolvedValue([
        EMPLOYER,
      ]);
      prisma.user.findMany.mockResolvedValue([
        monthly('a', 2_700_000),
        monthly('b', 2_700_000),
      ]);
      // a has two approved unpaid days (October 2026: 27 working days, 100,000 a day); a is exempt from PF.
      prisma.leaveRequest.findMany.mockResolvedValue([
        {
          userId: 'a',
          startDate: new Date('2026-10-05T00:00:00.000Z'),
          endDate: new Date('2026-10-06T00:00:00.000Z'),
          startHalf: false,
          endHalf: false,
          halfDays: 4,
        },
      ]);
      mockOverrides(prisma, [
        {
          userId: 'a',
          componentId: 'c-pf',
          exempt: true,
          kind: null,
          value: null,
          capPaise: null,
        },
      ]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(written('a', 'b'));
      const result = await service.run(as('BOSS'), '2026-10', NOW);
      expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [
            expect.objectContaining({
              userId: 'a',
              unpaidLeavePaise: 200_000,
              deductionsPaise: 0,
              employerContributionsPaise: 351_000,
            }),
            expect.objectContaining({
              userId: 'b',
              unpaidLeavePaise: 0,
              deductionsPaise: 324_000,
              employerContributionsPaise: 351_000,
            }),
          ],
        }),
      );
      // Cost = gross - unpaid leave + employer share: (2,700,000 - 200,000 + 351,000) + (2,700,000 + 351,000).
      expect(result.agencyCostPaise).toBe(2_851_000 + 3_051_000);
    });
  });

  describe('transaction options (payroll-generate-tx)', () => {
    it('gives the void transaction the same options', async () => {
      prisma.payslip.findFirst.mockResolvedValue({ archivedAt: null });
      await service.void(as('ACCOUNTS'), SLIP, 'Wrong week.');
      expect(prisma.$transaction).toHaveBeenCalledWith(
        expect.any(Function),
        BULK_WRITE_TRANSACTION,
      );
    });

    it('reads the list page in a READ_TRANSACTION', async () => {
      await service.list(as('ACCOUNTS'), { page: 1, pageSize: 10 });
      expect(prisma.$transaction).toHaveBeenCalledWith(
        expect.any(Array),
        READ_TRANSACTION,
      );
    });

    it('reads the cost report in a READ_TRANSACTION', async () => {
      prisma.payslip.aggregate.mockResolvedValue({
        _count: { _all: 0 },
        _sum: {},
      });
      await service.costReport(as('ACCOUNTS'), '2026-10');
      expect(prisma.$transaction).toHaveBeenCalledWith(
        expect.any(Array),
        READ_TRANSACTION,
      );
    });
  });

  describe('void', () => {
    const REASON = 'Salary was raised before the run.';

    it('archives the payslip and writes the audit row in one transaction', async () => {
      prisma.payslip.findFirst.mockResolvedValue({ archivedAt: null });
      const result = await service.void(as('ACCOUNTS'), SLIP, REASON);
      expect(prisma.payslip.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: SLIP },
            { user: { agencyId: '00000000-0000-4000-8000-000000000001' } },
          ],
        },
        select: { archivedAt: true },
      });
      const [{ data }] = prisma.payslip.updateMany.mock.calls[0] as [
        { data: { archivedAt: Date } },
      ];
      expect(prisma.payslip.updateMany).toHaveBeenCalledWith({
        where: { id: SLIP, archivedAt: null, disbursedPaise: 0 },
        data: { archivedAt: expect.any(Date) },
      });
      expect(prisma.payslipVoid.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            payslipId: SLIP,
            reason: REASON,
            voidedById: ME,
            createdAt: data.archivedAt,
          },
        }),
      );
      expect(prisma.payslipVoid.findUniqueOrThrow).toHaveBeenCalledWith(
        expect.objectContaining({ where: { payslipId: SLIP } }),
      );
      expect(result).toEqual(voidResponse);
    });

    it('is 404 when missing or out of scope', async () => {
      prisma.payslip.findFirst.mockResolvedValue(null);
      await expect(
        service.void(as('MANAGER'), SLIP, REASON),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.payslip.updateMany).not.toHaveBeenCalled();
    });

    it('is 409 when the payslip is already void', async () => {
      prisma.payslip.findFirst.mockResolvedValue({ archivedAt: CREATED });
      await expect(
        service.void(as('BOSS'), SLIP, REASON),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.payslip.updateMany).not.toHaveBeenCalled();
    });

    it('is 409 when someone else voids it at the same time', async () => {
      prisma.payslip.findFirst.mockResolvedValue({ archivedAt: null });
      prisma.payslip.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.void(as('BOSS'), SLIP, REASON),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.payslipVoid.create).not.toHaveBeenCalled();
    });
  });

  describe('statutoryReturn layouts, ids and scope (gap pass)', () => {
    const PERSON = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
    const PERSON_2 = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2e';
    const statRow = (
      id: string,
      name: string,
      over: Record<string, unknown> = {},
    ) => ({
      grossPaise: 3_000_000,
      earningsPaise: 100_000,
      unpaidLeavePaise: 50_000,
      unpaidLeaveHalfDays: 2,
      user: { id, name, email: `${id}@example.test` },
      employerContributions: [
        { amountPaise: 36_000, component: { category: 'EMPLOYER_PF' } },
        { amountPaise: 9_000, component: { category: 'EMPLOYER_ESIC' } },
      ],
      deductions: [{ amountPaise: 36_000 }],
      ...over,
    });
    let reveal: ReturnType<typeof vi.fn>;
    let withIdentity: PayrollService;

    beforeEach(() => {
      reveal = vi
        .fn()
        .mockResolvedValue(
          new Map([
            [PERSON, { uan: '100200300400', esicNumber: '1234567890' }],
          ]),
        );
      withIdentity = new PayrollService(
        prisma as unknown as PrismaService,
        { get: selfService } as unknown as AppSettingsService,
        { agencyRules: rules } as unknown as LeavePolicyService,
        { revealStatutoryIds: reveal } as unknown as EmployeeIdentityService,
        {
          overtimeFor: vi.fn().mockResolvedValue(new Map()),
        } as unknown as AttendanceRulesService,
      );
    });

    it('reads the month inside the caller scope, not archived, only payslips with employer PF or ESIC', async () => {
      prisma.payslip.findMany.mockResolvedValue([]);
      const caller = as('ACCOUNTS');
      await withIdentity.statutoryReturn(caller, '2026-10');
      expect(prisma.payslip.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              payslipScope(caller),
              { archivedAt: null },
              { month: new Date('2026-10-01T00:00:00.000Z') },
              {
                employerContributions: {
                  some: {
                    component: {
                      category: { in: ['EMPLOYER_PF', 'EMPLOYER_ESIC'] },
                    },
                  },
                },
              },
            ],
          },
          take: PAYROLL_RUN_MAX + 1,
        }),
      );
    });

    it('lets exactly the cap through and refuses one more with 422 and no read row', async () => {
      const many = (n: number) =>
        Array.from({ length: n }, () =>
          statRow(PERSON, 'Deepa', { employerContributions: [] }),
        );
      prisma.payslip.findMany.mockResolvedValue(many(PAYROLL_RUN_MAX));
      await expect(
        withIdentity.statutoryReturn(as('BOSS'), '2026-10'),
      ).resolves.toMatchObject({ fileName: 'statutory-returns-2026-10.csv' });
      prisma.sensitiveRead.create.mockClear();
      prisma.payslip.findMany.mockResolvedValue(many(PAYROLL_RUN_MAX + 1));
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      await expect(
        withIdentity.statutoryReturn(as('BOSS'), '2026-10'),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      warn.mockRestore();
      expect(prisma.sensitiveRead.create).not.toHaveBeenCalled();
    });

    it('builds the summary with ids for Accounts, drops people with no PF or ESIC, and logs one read', async () => {
      prisma.payslip.findMany.mockResolvedValue([
        statRow(PERSON, 'Deepa One'),
        statRow(PERSON_2, 'Deepa Two', { employerContributions: [] }),
      ]);
      const out = await withIdentity.statutoryReturn(as('ACCOUNTS'), '2026-10');
      expect(reveal).toHaveBeenCalledTimes(1);
      expect(reveal).toHaveBeenCalledWith(as('ACCOUNTS'), [PERSON]);
      expect(out.fileName).toBe('statutory-returns-2026-10.csv');
      expect(out.contentType).toBe('text/csv; charset=utf-8');
      expect(out.csv).toContain('UAN');
      expect(out.csv).toContain('100200300400');
      expect(out.csv).toContain('1234567890');
      expect(out.csv).toContain('Deepa One');
      expect(out.csv).not.toContain('Deepa Two');
      // Employer PF 360.00 and ESIC 90.00 in rupees, by integer paise.
      expect(out.csv).toContain('360.00');
      expect(out.csv).toContain('90.00');
      expect(prisma.sensitiveRead.create).toHaveBeenCalledTimes(1);
      expect(prisma.sensitiveRead.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          kind: 'STATUTORY_EXPORT',
          actorId: ME,
          rowCount: 1,
        }),
      });
    });

    it('gives a role without identity access the summary with no id columns and reveals nothing', async () => {
      prisma.payslip.findMany.mockResolvedValue([statRow(PERSON, 'Deepa One')]);
      const out = await withIdentity.statutoryReturn(as('MANAGER'), '2026-10');
      expect(reveal).not.toHaveBeenCalled();
      expect(out.csv).not.toContain('UAN');
      expect(out.csv).not.toContain('100200300400');
      expect(out.csv).toContain('Deepa One');
    });

    it.each(['EPFO_ECR', 'ESIC_SHEET'] as const)(
      'refuses the %s layout with 403 for a role without identity access, before any reveal or read row',
      async (layout) => {
        prisma.payslip.findMany.mockResolvedValue([
          statRow(PERSON, 'Deepa One'),
        ]);
        await expect(
          withIdentity.statutoryReturn(as('MANAGER'), '2026-10', layout),
        ).rejects.toThrow(
          new ForbiddenException('You do not have permission to do this.'),
        );
        expect(reveal).not.toHaveBeenCalled();
        expect(prisma.sensitiveRead.create).not.toHaveBeenCalled();
      },
    );

    it('builds the EPFO ECR text file from the revealed UAN', async () => {
      prisma.payslip.findMany.mockResolvedValue([statRow(PERSON, 'Deepa One')]);
      const out = await withIdentity.statutoryReturn(
        as('BOSS'),
        '2026-10',
        'EPFO_ECR',
      );
      expect(out.fileName).toBe('ecr-2026-10.txt');
      expect(out.contentType).toBe('text/plain; charset=utf-8');
      // wages = 30,000 + 1,000 - 500 = 30,500 rupees; EPF wages stop at the 15,000 ceiling; EPF 360.
      expect(out.csv.split('#~#').slice(0, 4)).toEqual([
        '100200300400',
        'Deepa One',
        '30500',
        '15000',
      ]);
      expect(prisma.sensitiveRead.create).toHaveBeenCalledTimes(1);
    });

    it('builds the ESIC sheet from the revealed ESIC number', async () => {
      prisma.payslip.findMany.mockResolvedValue([statRow(PERSON, 'Deepa One')]);
      const out = await withIdentity.statutoryReturn(
        as('BOSS'),
        '2026-10',
        'ESIC_SHEET',
      );
      expect(out.fileName).toBe('esic-contribution-2026-10.csv');
      expect(out.contentType).toBe('text/csv; charset=utf-8');
      expect(out.csv).toContain('1234567890,Deepa One,30,30500,0');
    });

    it('treats a person with no stored id as null, so the portal layout refuses with 400 and logs no read', async () => {
      prisma.payslip.findMany.mockResolvedValue([
        statRow(PERSON_2, 'Deepa Two'),
      ]);
      await expect(
        withIdentity.statutoryReturn(as('BOSS'), '2026-10', 'EPFO_ECR'),
      ).rejects.toThrow('These people have no UAN on file: Deepa Two.');
      await expect(
        withIdentity.statutoryReturn(as('BOSS'), '2026-10', 'ESIC_SHEET'),
      ).rejects.toThrow('no 10-digit ESIC number');
      expect(prisma.sensitiveRead.create).not.toHaveBeenCalled();
    });

    it('sums only the matching categories and the employee PF lines, in integer paise', async () => {
      prisma.payslip.findMany.mockResolvedValue([
        statRow(PERSON, 'Deepa One', {
          employerContributions: [
            { amountPaise: 1, component: { category: 'EMPLOYER_PF' } },
            { amountPaise: 2, component: { category: 'EMPLOYER_PF' } },
            { amountPaise: 4, component: { category: 'EMPLOYER_ESIC' } },
          ],
        }),
      ]);
      const out = await withIdentity.statutoryReturn(as('BOSS'), '2026-10');
      expect(out.csv).toContain('0.03');
      expect(out.csv).toContain('0.04');
      expect(out.csv).toContain('0.07');
    });
  });

  describe('run cap with scoped versions and weekly validation (gap pass)', () => {
    it('refuses with 422 and a warning when a scoped run reads more people than a run holds', async () => {
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      prisma.payrollCyclePolicy.findMany.mockResolvedValue([
        {
          version: 1,
          scopeKind: 'DEPARTMENT',
          scopeValue: 'sales',
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          cycleStartDay: 26,
        },
      ]);
      prisma.user.findMany.mockResolvedValue(
        Array.from({ length: PAYROLL_RUN_MAX + 1 }, (_, i) => ({
          id: String(i),
          department: null,
          employeeType: 'FULL_TIME',
        })),
      );
      await expect(
        service.run(as('BOSS'), '2026-10', NOW),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining(String(PAYROLL_RUN_MAX)),
      );
      expect(prisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            agencyId: AGENCY,
            archivedAt: null,
            paymentFrequency: 'MONTHLY',
          },
          take: PAYROLL_RUN_MAX + 1,
        }),
      );
      expect(prisma.payslip.createManyAndReturn).not.toHaveBeenCalled();
      warn.mockRestore();
    });

    it('reads the cycle versions of the caller agency only', async () => {
      await service.run(as('BOSS'), '2026-10', NOW);
      expect(prisma.payrollCyclePolicy.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { agencyId: AGENCY } }),
      );
    });

    it('takes the current month and refuses the next one, on the India day', async () => {
      // 20:00 UTC on 30 Sep is 01:30 IST on 1 Oct.
      await expect(
        service.run(as('BOSS'), '2026-10', new Date('2026-09-30T20:00:00Z')),
      ).resolves.toMatchObject({ month: '2026-10' });
      await expect(
        service.run(as('BOSS'), '2026-11', new Date('2026-10-31T17:00:00Z')),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('overtime on the payslip (gap pass, T-1911)', () => {
    const OT_PERSON = {
      id: 'a',
      name: 'Deepa a',
      role: 'RECRUITER',
      employeeType: 'FULL_TIME',
      salaryPaise: 3_100_000,
      payslips: [],
    };
    const policy = (over: Record<string, unknown> = {}) => ({
      version: 1,
      scopeKind: 'AGENCY',
      scopeValue: '',
      effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
      cycleStartDay: 1,
      overtimeMultiplierBp: 15_000,
      overtimeStandardMinutes: 480,
      unpaidLeaveDeducts: true,
      ...over,
    });
    const day = (hours: number) => ({
      userId: 'a',
      day: new Date('2026-10-05T00:00:00.000Z'),
      checkInAt: new Date('2026-10-05T04:00:00Z'),
      checkOutAt: new Date(
        new Date('2026-10-05T04:00:00Z').getTime() + hours * 3_600_000,
      ),
      breaks: [],
    });
    let overtimeFor: ReturnType<typeof vi.fn>;
    let attendanceDay: { findMany: ReturnType<typeof vi.fn> };
    let overtimeService: PayrollService;

    beforeEach(() => {
      overtimeFor = vi.fn().mockResolvedValue(new Map());
      attendanceDay = { findMany: vi.fn().mockResolvedValue([day(10)]) };
      Object.assign(prisma, { attendanceDay });
      prisma.user.findMany.mockResolvedValue([OT_PERSON]);
      prisma.payslip.createManyAndReturn.mockResolvedValue([
        { id: 'slip-a', userId: 'a' },
      ]);
      overtimeService = new PayrollService(
        prisma as unknown as PrismaService,
        { get: selfService } as unknown as AppSettingsService,
        { agencyRules: rules } as unknown as LeavePolicyService,
        {} as unknown as EmployeeIdentityService,
        { overtimeFor } as unknown as AttendanceRulesService,
      );
    });

    it('pays overtime from the policy multiplier as a component-less line, in paise', async () => {
      prisma.payrollCyclePolicy.findMany.mockResolvedValue([policy()]);
      const result = await overtimeService.run(as('BOSS'), '2026-10', NOW);
      // 27 working days (Sundays off), 120 minutes over a 480 minute day at 1.5x: 3,100,000 x 120 x 1.5 / (27 x 480).
      expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [
            expect.objectContaining({
              userId: 'a',
              grossPaise: 3_100_000,
              earningsPaise: 43_056,
            }),
          ],
        }),
      );
      expect(prisma.payslipEarning.createMany).toHaveBeenCalledWith({
        data: [
          {
            payslipId: 'slip-a',
            componentId: null,
            name: OVERTIME_LINE_NAME,
            kind: 'FLAT_PAISE',
            value: 120,
            capPaise: null,
            amountPaise: 43_056,
            sortOrder: OVERTIME_LINE_SORT_ORDER,
          },
        ],
      });
      expect(result.earningsPaise).toBe(43_056);
      expect(result.agencyCostPaise).toBe(3_100_000 + 43_056);
    });

    it('reads checked-out days of the cycle for the people it will pay, with a bound', async () => {
      prisma.payrollCyclePolicy.findMany.mockResolvedValue([policy()]);
      await overtimeService.run(as('BOSS'), '2026-10', NOW);
      expect(attendanceDay.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: { in: ['a'] },
            day: {
              gte: new Date('2026-10-01T00:00:00.000Z'),
              lte: new Date('2026-10-31T00:00:00.000Z'),
            },
            checkOutAt: { not: null },
          },
          take: 62,
        }),
      );
    });

    it('takes the scoped attendance rule first: its multiplier and standard day win over the policy', async () => {
      prisma.payrollCyclePolicy.findMany.mockResolvedValue([policy()]);
      overtimeFor.mockResolvedValue(
        new Map([
          ['a', { overtimeMultiplierBp: 20_000, overtimeStandardMinutes: 540 }],
        ]),
      );
      await overtimeService.run(as('BOSS'), '2026-10', NOW);
      // 60 minutes past a 540 minute day at 2x.
      expect(prisma.payslipEarning.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            value: 60,
            amountPaise: overtimePaise(3_100_000, 60, 27, 540, 20_000),
          }),
        ],
      });
    });

    it('falls back to the policy for a scoped rule that sets nothing', async () => {
      prisma.payrollCyclePolicy.findMany.mockResolvedValue([policy()]);
      overtimeFor.mockResolvedValue(
        new Map([
          ['a', { overtimeMultiplierBp: null, overtimeStandardMinutes: null }],
        ]),
      );
      await overtimeService.run(as('BOSS'), '2026-10', NOW);
      expect(prisma.payslipEarning.createMany).toHaveBeenCalledWith({
        data: [expect.objectContaining({ value: 120, amountPaise: 43_056 })],
      });
    });

    it('pays no overtime and reads no attendance when no multiplier is set', async () => {
      prisma.payrollCyclePolicy.findMany.mockResolvedValue([
        policy({ overtimeMultiplierBp: null }),
      ]);
      await overtimeService.run(as('BOSS'), '2026-10', NOW);
      expect(attendanceDay.findMany).not.toHaveBeenCalled();
      expect(prisma.payslipEarning.createMany).not.toHaveBeenCalled();
    });

    it('writes no overtime line when the days are not past the standard day', async () => {
      prisma.payrollCyclePolicy.findMany.mockResolvedValue([policy()]);
      attendanceDay.findMany.mockResolvedValue([day(8), day(7)]);
      await overtimeService.run(as('BOSS'), '2026-10', NOW);
      expect(prisma.payslipEarning.createMany).not.toHaveBeenCalled();
    });

    it('adds the overtime of several days, with breaks taken out of the worked time', async () => {
      prisma.payrollCyclePolicy.findMany.mockResolvedValue([policy()]);
      const withBreak = {
        ...day(10),
        breaks: [
          {
            startedAt: new Date('2026-10-05T08:00:00Z'),
            endedAt: new Date('2026-10-05T09:00:00Z'),
          },
        ],
      };
      // 600 - 60 = 540 -> 60 over; the second day 9h = 540 -> 60 over.
      attendanceDay.findMany.mockResolvedValue([withBreak, day(9)]);
      await overtimeService.run(as('BOSS'), '2026-10', NOW);
      expect(prisma.payslipEarning.createMany).toHaveBeenCalledWith({
        data: [expect.objectContaining({ value: 120 })],
      });
    });

    it('does not read overtime for a weekly run', async () => {
      prisma.user.findMany.mockResolvedValue([OT_PERSON]);
      await overtimeService.runWeekly(as('BOSS'), '2026-10-05', NOW);
      expect(overtimeFor).not.toHaveBeenCalled();
      expect(attendanceDay.findMany).not.toHaveBeenCalled();
    });
  });

  describe('void of a paid payslip (gap pass)', () => {
    it('says the bank has paid it when the write found nothing in force and a payment exists', async () => {
      prisma.payslip.findFirst.mockResolvedValue({ archivedAt: null });
      prisma.payslip.updateMany.mockResolvedValue({ count: 0 });
      prisma.payslip.count.mockResolvedValue(1);
      await expect(service.void(as('BOSS'), SLIP, 'Wrong')).rejects.toThrow(
        new ConflictException(
          'The bank has paid this payslip. Reverse the payment before voiding it.',
        ),
      );
      expect(prisma.payslip.count).toHaveBeenCalledWith({
        where: { id: SLIP, archivedAt: null, disbursedPaise: { gt: 0 } },
      });
      expect(prisma.payslipVoid.create).not.toHaveBeenCalled();
    });

    it('says someone else voided it when nothing was paid', async () => {
      prisma.payslip.findFirst.mockResolvedValue({ archivedAt: null });
      prisma.payslip.updateMany.mockResolvedValue({ count: 0 });
      prisma.payslip.count.mockResolvedValue(0);
      await expect(service.void(as('BOSS'), SLIP, 'Wrong')).rejects.toThrow(
        new ConflictException(
          'Someone else just voided this payslip. Refresh to see it.',
        ),
      );
    });

    it('is 404 for a payslip of another agency, reading with the scope in the where', async () => {
      prisma.payslip.findFirst.mockResolvedValue(null);
      const caller = as('ACCOUNTS');
      await expect(service.void(caller, SLIP, 'Wrong')).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.payslip.findFirst).toHaveBeenCalledWith({
        where: { AND: [{ id: SLIP }, payslipScope(caller)] },
        select: { archivedAt: true },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('exemptions, leave policy and read logging (gap pass)', () => {
    const PF = {
      id: 'x-pf',
      name: 'Employer PF',
      kind: 'PERCENT_OF_GROSS',
      value: 1200,
      capPaise: 180_000,
      appliesToEmployeeTypes: [],
      wageCeilingPaise: null,
      ceilingRule: 'CAP_BASE',
      rounding: 'PAISE_HALF_UP',
      sortOrder: 0,
    };
    const ESI = {
      ...PF,
      id: 'x-esi',
      name: 'Employer ESI',
      value: 325,
      capPaise: null,
      sortOrder: 1,
    };
    const staff = (id: string, salaryPaise: number | null) => ({
      id,
      name: `Deepa ${id}`,
      role: 'RECRUITER',
      employeeType: 'FULL_TIME',
      salaryPaise,
      payslips: [],
    });
    const slipsFor = (...ids: string[]) =>
      ids.map((userId) => ({ id: `slip-${userId}`, userId }));

    it('leaves out an employer cost the Owner exempted one person from, and keeps it for the others', async () => {
      prisma.employerContributionComponent.findMany.mockResolvedValue([
        PF,
        ESI,
      ]);
      prisma.employerCostExemption.findMany.mockResolvedValue([
        { userId: 'a', componentName: 'Employer PF' },
        { userId: 'a', componentName: 'Something else' },
      ]);
      prisma.user.findMany.mockResolvedValue([
        staff('a', 1_000_000),
        staff('b', 1_000_000),
      ]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(slipsFor('a', 'b'));
      await service.run(as('BOSS'), '2026-10', NOW);
      expect(prisma.employerCostExemption.findMany).toHaveBeenCalledWith({
        where: {
          agencyId: AGENCY,
          archivedAt: null,
          userId: { in: ['a', 'b'] },
        },
        select: { userId: true, componentName: true },
      });
      const lines = (
        prisma.payslipEmployerContribution.createMany.mock.calls[0][0] as {
          data: { payslipId: string; name: string; amountPaise: number }[];
        }
      ).data;
      expect(
        lines.filter((l) => l.payslipId === 'slip-a').map((l) => l.name),
      ).toEqual(['Employer ESI']);
      expect(
        lines.filter((l) => l.payslipId === 'slip-b').map((l) => l.name),
      ).toEqual(['Employer PF', 'Employer ESI']);
      // 3.25% of 10,000.00 = 325.00, and PF 1,200.00 + ESI 325.00 for the other person.
      expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [
            expect.objectContaining({ employerContributionsPaise: 32_500 }),
            expect.objectContaining({ employerContributionsPaise: 152_500 }),
          ],
        }),
      );
    });

    it('counts the days of unpaid leave but takes no pay off when the policy does not deduct it', async () => {
      prisma.payrollCyclePolicy.findMany.mockResolvedValue([
        {
          version: 1,
          scopeKind: 'AGENCY',
          scopeValue: '',
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          cycleStartDay: 1,
          overtimeMultiplierBp: null,
          overtimeStandardMinutes: null,
          unpaidLeaveDeducts: false,
        },
      ]);
      prisma.user.findMany.mockResolvedValue([staff('a', 2_700_000)]);
      prisma.leaveRequest.findMany.mockResolvedValue([
        {
          userId: 'a',
          startDate: new Date('2026-10-05T00:00:00.000Z'),
          endDate: new Date('2026-10-06T00:00:00.000Z'),
          startHalf: false,
          endHalf: false,
          halfDays: 4,
        },
      ]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(slipsFor('a'));
      const result = await service.run(as('BOSS'), '2026-10', NOW);
      expect(prisma.payslip.createManyAndReturn).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [
            expect.objectContaining({
              unpaidLeaveHalfDays: 4,
              unpaidLeavePaise: 0,
            }),
          ],
        }),
      );
      expect(result.unpaidLeavePaise).toBe(0);
    });

    it('runs a person no scoped version reaches on the calendar month and the default pay rules', async () => {
      prisma.payrollCyclePolicy.findMany.mockResolvedValue([
        {
          version: 1,
          scopeKind: 'DEPARTMENT',
          scopeValue: 'sales',
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          cycleStartDay: 26,
          overtimeMultiplierBp: 15_000,
          overtimeStandardMinutes: 600,
          unpaidLeaveDeducts: false,
        },
      ]);
      prisma.user.findMany
        .mockResolvedValueOnce([
          { id: 'a', department: null, employeeType: 'FULL_TIME' },
        ])
        .mockResolvedValue([staff('a', 2_700_000)]);
      prisma.payslip.createManyAndReturn.mockResolvedValue(slipsFor('a'));
      await service.run(as('BOSS'), '2026-10', NOW);
      expect(rules).toHaveBeenCalledWith(AGENCY, '2026-10-01', '2026-10-31');
      const runRead = prisma.user.findMany.mock.calls[1][0] as {
        where: { id: { in: string[] } };
      };
      expect(runRead.where.id).toEqual({ in: ['a'] });
    });

    it('with scoped versions but nobody monthly, falls back to the agency run and writes nothing', async () => {
      prisma.payrollCyclePolicy.findMany.mockResolvedValue([
        {
          version: 1,
          scopeKind: 'DEPARTMENT',
          scopeValue: 'sales',
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          cycleStartDay: 1,
        },
      ]);
      prisma.user.findMany.mockResolvedValue([]);
      const result = await service.run(as('BOSS'), '2026-10', NOW);
      expect(result).toMatchObject({ created: 0, missingSalary: 0 });
      expect(prisma.payslip.createManyAndReturn).not.toHaveBeenCalled();
    });

    it('does not log a read of the caller’s own payslip, only of someone else’s', async () => {
      prisma.payslip.findFirst.mockResolvedValue({
        ...row,
        user: { ...row.user, id: ME },
      });
      const own = await service.findOne(as('RECRUITER'), SLIP);
      expect(own.employee.id).toBe(ME);
      expect(prisma.sensitiveRead.create).not.toHaveBeenCalled();
      prisma.payslip.findFirst.mockResolvedValue(row);
      await service.findOne(as('RECRUITER'), SLIP);
      expect(prisma.sensitiveRead.create).toHaveBeenCalledTimes(1);
    });

    it('is 404 with no read row for a payslip outside the scope', async () => {
      prisma.payslip.findFirst.mockResolvedValue(null);
      await expect(service.findOne(as('MANAGER'), SLIP)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.sensitiveRead.create).not.toHaveBeenCalled();
    });
  });
});
