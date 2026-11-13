import { NotFoundException } from '@nestjs/common';
import { vi } from 'vitest';
import { Prisma } from '../generated/prisma/client.js';
import type { LeavePolicyService } from '../leave-policy/leave-policy.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { EmployeeDeploymentLifecycleService } from './employee-deployment-lifecycle.service.js';
import { EmployeeDeploymentsService } from './employee-deployments.service.js';

vi.mock('../clients/headcount-commitment.js', () => ({
  flagUnderCommitment: vi.fn().mockResolvedValue(null),
}));
vi.mock('../incentives/incentive-payroll.js', () => ({
  payableIncentives: vi.fn().mockResolvedValue(new Map()),
}));
import { flagUnderCommitment } from '../clients/headcount-commitment.js';
import { payableIncentives } from '../incentives/incentive-payroll.js';

const OWNER = {
  id: 'boss-1',
  role: 'BOSS' as const,
  agencyId: '00000000-0000-4000-8000-000000000001',
};
const MANAGER = { ...OWNER, id: 'mgr-1', role: 'MANAGER' as const };

const day = (text: string) => new Date(`${text}T00:00:00Z`);

function depRow(over: Record<string, unknown> = {}) {
  return {
    id: 'dep-1',
    site: 'Pune plant',
    branch: null,
    department: null,
    startsOn: day('2024-01-01'),
    endsOn: null,
    status: 'ACTIVE',
    note: null,
    joiningConfirmedOn: null,
    createdAt: new Date('2024-01-01T01:00:00Z'),
    updatedAt: new Date('2024-01-02T01:00:00Z'),
    user: { id: 'u1', name: 'Deepa' },
    client: { id: 'c1', code: 'CL-0001', name: 'Deepa Mills' },
    agreement: null,
    ...over,
  };
}

function lockedRow(over: Record<string, unknown> = {}) {
  return {
    id: 'dep-1',
    userId: 'u1',
    clientId: 'c1',
    agreementId: null,
    status: 'ACTIVE',
    startsOn: day('2024-01-01'),
    endsOn: null,
    ...over,
  };
}

function settlementRow(over: Record<string, unknown> = {}) {
  return {
    id: 's1',
    deploymentId: 'dep-1',
    status: 'DRAFT',
    lastWorkingDay: day('2024-03-20'),
    month: day('2024-03-01'),
    monthlySalaryPaise: 3_100_000,
    workedDays: 17,
    workingDays: 26,
    coveredByPayslip: false,
    salaryDuePaise: 2_026_923,
    unpaidLeaveHalfDays: 0,
    unpaidLeavePaise: 0,
    deductionsPaise: 0,
    deductionLines: [],
    noticePeriodDays: 30,
    noticeGivenOn: null,
    noticeShortDays: 30,
    dailySalaryPaise: 103_333,
    noticeShortfallPaise: 2_026_923,
    earningsPaise: 0,
    earningLines: [],
    incentivesPaise: 0,
    tdsPaise: 0,
    tdsRegime: null,
    netPaise: 0,
    computedAt: new Date('2024-03-21T00:00:00Z'),
    approvedAt: null,
    approvedBy: null,
    ...over,
  };
}

function setup() {
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'c1' }]),
    $transaction: vi.fn(),
    client: { findFirst: vi.fn().mockResolvedValue({ id: 'c1' }) },
    clientAgreement: { findFirst: vi.fn().mockResolvedValue({ id: 'a1' }) },
    user: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        role: 'RECRUITER',
        employeeType: 'FULL_TIME',
        salaryPaise: 3_100_000,
        paymentFrequency: 'MONTHLY',
        joiningDate: day('2023-01-01'),
        noticePeriodDays: 30,
        taxRegime: 'NEW',
      }),
    },
    employeeDeployment: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(lockedRow()),
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValue({ joiningConfirmedOn: null, noticeGivenOn: null }),
      count: vi.fn().mockResolvedValue(0),
      create: vi
        .fn()
        .mockResolvedValue(depRow({ id: 'new-dep', site: 'Mumbai' })),
      update: vi.fn().mockResolvedValue(depRow({ status: 'ENDED' })),
    },
    employeeDeploymentChange: { create: vi.fn() },
    employeeDeploymentEvent: {
      create: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(1),
    },
    deploymentTimesheetDay: { count: vi.fn().mockResolvedValue(0) },
    deploymentTimesheet: { findMany: vi.fn().mockResolvedValue([]) },
    deploymentSettlement: {
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      upsert: vi.fn().mockResolvedValue(settlementRow()),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      count: vi.fn().mockResolvedValue(0),
    },
    leaveRequest: { findMany: vi.fn().mockResolvedValue([]) },
    payslip: {
      count: vi.fn().mockResolvedValue(0),
      aggregate: vi.fn().mockResolvedValue({ _sum: {} }),
    },
    payslipDeduction: { groupBy: vi.fn().mockResolvedValue([]) },
    deductionComponent: { findMany: vi.fn().mockResolvedValue([]) },
    deductionOverride: { findMany: vi.fn().mockResolvedValue([]) },
    earningComponent: { findMany: vi.fn().mockResolvedValue([]) },
    taxRegimeConfig: { findFirst: vi.fn().mockResolvedValue(null) },
    incentive: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
    incentiveEvent: { createMany: vi.fn() },
  };
  db.$transaction.mockImplementation(
    async (arg: ((tx: typeof db) => unknown) | Promise<unknown>[]) =>
      typeof arg === 'function' ? arg(db) : Promise.all(arg),
  );
  const prisma = db as unknown as PrismaService;
  const leave = {
    rules: vi.fn().mockResolvedValue({ weeklyOffs: [0], holidays: new Map() }),
  };
  const service = new EmployeeDeploymentLifecycleService(
    prisma,
    new EmployeeDeploymentsService(prisma),
    leave as unknown as LeavePolicyService,
  );
  return { db, leave, service };
}

type Ctx = ReturnType<typeof setup>;

function uniqueViolation() {
  return new Prisma.PrismaClientKnownRequestError('x', {
    code: 'P2002',
    clientVersion: 't',
  });
}

function eventKinds(db: Ctx['db']): string[] {
  return db.employeeDeploymentEvent.create.mock.calls.map(
    (c) => (c[0] as { data: { kind: string } }).data.kind,
  );
}

beforeEach(() => {
  vi.mocked(flagUnderCommitment).mockClear().mockResolvedValue(null);
  vi.mocked(payableIncentives).mockClear().mockResolvedValue(new Map());
});

describe('EmployeeDeploymentLifecycleService.confirmJoining', () => {
  it('is 404 outside the scope and 409 for a deployment that is not active', async () => {
    const a = setup();
    a.db.employeeDeployment.findFirst.mockResolvedValue(null);
    await expect(
      a.service.confirmJoining(OWNER, 'dep-1', {} as never),
    ).rejects.toThrow(NotFoundException);
    const b = setup();
    b.db.employeeDeployment.findFirst.mockResolvedValue(
      lockedRow({ status: 'ON_HOLD' }),
    );
    await expect(
      b.service.confirmJoining(OWNER, 'dep-1', {} as never),
    ).rejects.toThrow(/Only an active deployment can be confirmed/);
  });

  it('refuses a second confirmation, a future day and a day before the start', async () => {
    const done = setup();
    done.db.employeeDeployment.findUniqueOrThrow.mockResolvedValue({
      joiningConfirmedOn: day('2024-01-05'),
    });
    await expect(
      done.service.confirmJoining(OWNER, 'dep-1', {} as never),
    ).rejects.toThrow(/already confirmed/);
    const future = setup();
    await expect(
      future.service.confirmJoining(OWNER, 'dep-1', {
        confirmedOn: '2999-01-01',
      } as never),
    ).rejects.toThrow(/cannot be in the future/);
    const early = setup();
    await expect(
      early.service.confirmJoining(OWNER, 'dep-1', {
        confirmedOn: '2023-12-31',
      } as never),
    ).rejects.toThrow(/before the start/);
  });

  it('confirms on the day given and writes the JOINING_CONFIRMED event', async () => {
    const { db, service } = setup();
    db.employeeDeployment.update.mockResolvedValue(
      depRow({ joiningConfirmedOn: day('2024-01-05') }),
    );
    const out = await service.confirmJoining(OWNER, 'dep-1', {
      confirmedOn: '2024-01-05',
    } as never);
    expect(out.joiningConfirmedOn).toBe('2024-01-05');
    expect(eventKinds(db)).toEqual(['JOINING_CONFIRMED']);
  });

  it('defaults the day to today when none is given', async () => {
    const { db, service } = setup();
    await service.confirmJoining(OWNER, 'dep-1', {} as never);
    expect(db.employeeDeployment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { joiningConfirmedOn: expect.any(Date) },
      }),
    );
  });
});

describe('EmployeeDeploymentLifecycleService.transfer', () => {
  const dto = {
    clientId: 'c2',
    site: 'Mumbai',
    startsOn: '2024-03-01',
    reason: 'Client request',
  } as never;

  it('is 404 for a target client the caller cannot see', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(service.transfer(MANAGER, 'dep-1', dto)).rejects.toThrow(
      /client was not found/,
    );
  });

  it('refuses an inactive deployment, a start not after the current start and a future start', async () => {
    const held = setup();
    held.db.employeeDeployment.findFirst
      .mockResolvedValueOnce(lockedRow())
      .mockResolvedValueOnce(lockedRow({ status: 'ON_HOLD' }));
    await expect(held.service.transfer(OWNER, 'dep-1', dto)).rejects.toThrow(
      /Only an active deployment can be transferred/,
    );
    const same = setup();
    await expect(
      same.service.transfer(OWNER, 'dep-1', {
        ...(dto as object),
        startsOn: '2024-01-01',
      } as never),
    ).rejects.toThrow(/after the start of the current deployment/);
    const future = setup();
    await expect(
      future.service.transfer(OWNER, 'dep-1', {
        ...(dto as object),
        startsOn: '2999-01-01',
      } as never),
    ).rejects.toThrow(/cannot be in the future/);
  });

  it('ends the old row the day before, starts the new one, logs both events and checks the old contract headcount', async () => {
    const { db, service } = setup();
    db.employeeDeployment.findFirst.mockResolvedValue(
      lockedRow({ agreementId: 'ag-1' }),
    );
    const out = await service.transfer(OWNER, 'dep-1', dto);
    expect(out.from.status).toBe('ENDED');
    expect(out.to.id).toBe('new-dep');
    expect(db.employeeDeployment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: 'ENDED', endsOn: day('2024-02-29') },
      }),
    );
    expect(eventKinds(db)).toEqual(['TRANSFER_OUT', 'TRANSFER_IN']);
    const created = (
      db.employeeDeployment.create.mock.calls[0]![0] as {
        data: { userId: string; clientId: string; status: string };
      }
    ).data;
    expect(created).toMatchObject({
      userId: 'u1',
      clientId: 'c2',
      status: 'ACTIVE',
    });
    expect(flagUnderCommitment).toHaveBeenCalledWith(
      expect.anything(),
      OWNER,
      'ag-1',
      'dep-1',
    );
    expect(db.employeeDeploymentChange.create).toHaveBeenCalledWith({
      data: {
        deploymentId: 'dep-1',
        fromStatus: 'ACTIVE',
        toStatus: 'ENDED',
        changedById: 'boss-1',
      },
    });
  });

  it('locks both clients in id order, once each when it is the same client', async () => {
    const a = setup();
    await a.service.transfer(OWNER, 'dep-1', dto);
    const locked = a.db.$queryRaw.mock.calls.map((c) => (c as unknown[])[1]);
    expect(locked).toEqual(['c1', 'c2']);
    const b = setup();
    await b.service.transfer(OWNER, 'dep-1', {
      ...(dto as object),
      clientId: 'c1',
    } as never);
    expect(b.db.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('answers a clash with an already active deployment as one sentence, and rethrows others', async () => {
    const a = setup();
    a.db.employeeDeployment.create.mockRejectedValue(uniqueViolation());
    await expect(a.service.transfer(OWNER, 'dep-1', dto)).rejects.toThrow(
      /already has an active deployment/,
    );
    const b = setup();
    b.db.employeeDeployment.create.mockRejectedValue(new TypeError('boom'));
    await expect(b.service.transfer(OWNER, 'dep-1', dto)).rejects.toThrow(
      TypeError,
    );
  });
});

describe('EmployeeDeploymentLifecycleService.exit', () => {
  const dto = { lastWorkingDay: '2024-03-20', reason: 'Resigned' } as never;

  it('refuses a last day before the start, in the future, and bad notice days', async () => {
    const check = async (extra: Record<string, unknown>, text: RegExp) => {
      const { service } = setup();
      await expect(
        service.exit(OWNER, 'dep-1', { ...(dto as object), ...extra } as never),
      ).rejects.toThrow(text);
    };
    await check({ lastWorkingDay: '2023-12-31' }, /cannot be before the start/);
    await check({ lastWorkingDay: '2999-01-01' }, /cannot be in the future/);
    await check(
      { noticeGivenOn: '2023-12-01' },
      /notice cannot be given before the start/,
    );
    await check({ noticeGivenOn: '2024-03-25' }, /after the last working day/);
  });

  it('ends the deployment, logs the status and the exit, and gives the Owner the settlement draft', async () => {
    const { db, service } = setup();
    const out = await service.exit(OWNER, 'dep-1', dto);
    expect(out.deployment.status).toBe('ENDED');
    expect(out.settlement).toMatchObject({
      status: 'DRAFT',
      month: '2024-03',
      lastWorkingDay: '2024-03-20',
    });
    expect(out.settlementNote).toBeNull();
    expect(out.underCommitmentBy).toBeNull();
    expect(eventKinds(db)).toEqual(['EXIT']);
    expect(db.employeeDeployment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          status: 'ENDED',
          endsOn: day('2024-03-20'),
          noticeGivenOn: null,
        },
      }),
    );
    expect(flagUnderCommitment).toHaveBeenCalled();
  });

  it('works the draft from the working days of the month: 17 of 26 worked, Sunday off', async () => {
    const { db, service } = setup();
    await service.exit(OWNER, 'dep-1', dto);
    const data = (
      db.deploymentSettlement.upsert.mock.calls[0]![0] as {
        create: Record<string, unknown>;
      }
    ).create;
    expect(data).toMatchObject({
      workedDays: 17,
      workingDays: 26,
      monthlySalaryPaise: 3_100_000,
      coveredByPayslip: false,
      createdById: 'boss-1',
    });
    // 3,100,000 x 17 / 26 = 2,026,923.07 paise, rounded half up in one place
    expect(data.salaryDuePaise).toBe(2_026_923);
  });

  it('pays nothing pending when a payslip already covers the month', async () => {
    const { db, service } = setup();
    db.payslip.count.mockResolvedValue(1);
    await service.exit(OWNER, 'dep-1', dto);
    const data = (
      db.deploymentSettlement.upsert.mock.calls[0]![0] as {
        create: Record<string, unknown>;
      }
    ).create;
    expect(data).toMatchObject({
      coveredByPayslip: true,
      salaryDuePaise: 0,
      unpaidLeaveHalfDays: 0,
    });
  });

  it('hides salary figures from a Manager: no settlement and no note', async () => {
    const { service } = setup();
    const out = await service.exit(MANAGER, 'dep-1', dto);
    expect(out.settlement).toBeNull();
    expect(out.settlementNote).toBeNull();
  });

  it('says why there is no draft for a weekly-paid person or one with no salary', async () => {
    const weekly = setup();
    weekly.db.user.findUniqueOrThrow.mockResolvedValue({
      role: 'RECRUITER',
      employeeType: 'FULL_TIME',
      salaryPaise: 3_100_000,
      paymentFrequency: 'WEEKLY',
      joiningDate: day('2023-01-01'),
      noticePeriodDays: null,
      taxRegime: 'NEW',
    });
    const a = await weekly.service.exit(OWNER, 'dep-1', dto);
    expect(a.settlement).toBeNull();
    expect(a.settlementNote).toMatch(
      /Weekly-paid people have no settlement draft/,
    );

    const none = setup();
    none.db.user.findUniqueOrThrow.mockResolvedValue({
      role: 'RECRUITER',
      employeeType: 'FULL_TIME',
      salaryPaise: null,
      paymentFrequency: 'MONTHLY',
      joiningDate: day('2023-01-01'),
      noticePeriodDays: null,
      taxRegime: 'NEW',
    });
    const b = await none.service.exit(OWNER, 'dep-1', dto);
    expect(b.settlementNote).toMatch(/No salary is set/);
  });

  it('counts only days after a late joining, and none when the last day is before it', async () => {
    const late = setup();
    late.db.user.findUniqueOrThrow.mockResolvedValue({
      role: 'RECRUITER',
      employeeType: 'FULL_TIME',
      salaryPaise: 3_100_000,
      paymentFrequency: 'MONTHLY',
      joiningDate: day('2024-03-18'),
      noticePeriodDays: null,
      taxRegime: 'NEW',
    });
    await late.service.exit(OWNER, 'dep-1', dto);
    expect(
      (
        late.db.deploymentSettlement.upsert.mock.calls[0]![0] as {
          create: { workedDays: number };
        }
      ).create.workedDays,
    ).toBe(3);
    const after = setup();
    after.db.user.findUniqueOrThrow.mockResolvedValue({
      role: 'RECRUITER',
      employeeType: 'FULL_TIME',
      salaryPaise: 3_100_000,
      paymentFrequency: 'MONTHLY',
      joiningDate: day('2024-03-28'),
      noticePeriodDays: null,
      taxRegime: 'NEW',
    });
    await after.service.exit(OWNER, 'dep-1', dto);
    expect(
      (
        after.db.deploymentSettlement.upsert.mock.calls[0]![0] as {
          create: { workedDays: number };
        }
      ).create.workedDays,
    ).toBe(0);
  });

  it('takes the notice shortfall from the draft when notice was given late', async () => {
    const { db, service } = setup();
    db.employeeDeployment.findUniqueOrThrow.mockResolvedValue({
      noticeGivenOn: day('2024-03-10'),
    });
    await service.exit(OWNER, 'dep-1', {
      ...(dto as object),
      noticeGivenOn: '2024-03-10',
    } as never);
    const data = (
      db.deploymentSettlement.upsert.mock.calls[0]![0] as {
        create: Record<string, unknown>;
      }
    ).create;
    expect(data).toMatchObject({ noticePeriodDays: 30, noticeShortDays: 20 });
  });

  it('includes tax, a yearly-capped component and approved incentives in the draft', async () => {
    const { db, service } = setup();
    db.deductionComponent.findMany.mockResolvedValue([
      {
        id: 'dc1',
        name: 'PF',
        kind: 'PERCENT_OF_GROSS',
        value: 1200,
        capPaise: null,
        yearlyCapPaise: 5_000_000,
        appliesToRoles: [],
        appliesToEmployeeTypes: [],
      },
    ]);
    db.payslipDeduction.groupBy.mockResolvedValue([
      { componentId: 'dc1', _sum: { amountPaise: 4_900_000 } },
      { componentId: null, _sum: { amountPaise: 1 } },
    ]);
    db.taxRegimeConfig.findFirst.mockResolvedValue({
      standardDeductionPaise: 5_000_000,
      rebateLimitPaise: 0,
      rebateMaxPaise: 0,
      cessBasisPoints: 400,
      slabs: [
        { fromPaise: 0, rateBasisPoints: 0 },
        { fromPaise: 30_000_000, rateBasisPoints: 500 },
      ],
    });
    db.payslip.aggregate.mockResolvedValue({
      _sum: {
        grossPaise: 20_000_000,
        earningsPaise: null,
        unpaidLeavePaise: 0,
        tdsPaise: 100,
      },
    });
    vi.mocked(payableIncentives).mockResolvedValue(
      new Map([['u1', { ids: ['inc-1'], totalPaise: 50_000 }]]),
    );
    await service.exit(OWNER, 'dep-1', dto);
    const data = (
      db.deploymentSettlement.upsert.mock.calls[0]![0] as {
        create: Record<string, unknown>;
      }
    ).create;
    expect(data).toMatchObject({
      incentiveIds: ['inc-1'],
      incentivesPaise: 50_000,
    });
    expect(db.payslipDeduction.groupBy).toHaveBeenCalled();
    expect(db.payslip.aggregate).toHaveBeenCalled();
  });

  it('does not flag the headcount commitment for a person who was on hold', async () => {
    const { db, service } = setup();
    db.employeeDeployment.findFirst.mockResolvedValue(
      lockedRow({ status: 'ON_HOLD' }),
    );
    await service.exit(OWNER, 'dep-1', dto);
    expect(flagUnderCommitment).not.toHaveBeenCalled();
  });

  it('reports the headcount shortfall the flag found', async () => {
    const { service } = setup();
    vi.mocked(flagUnderCommitment).mockResolvedValue(2);
    const out = await service.exit(OWNER, 'dep-1', dto);
    expect(out.underCommitmentBy).toBe(2);
  });
});

describe('EmployeeDeploymentLifecycleService.bulkExit', () => {
  const body = {
    deploymentIds: ['d1', 'd2', 'd3'],
    lastWorkingDay: '2024-03-20',
    reason: 'Contract over',
  } as never;

  it('reports each person on their own: ok, refused with a sentence, and rethrows a server error', async () => {
    const { db, service } = setup();
    db.employeeDeployment.findFirst
      .mockResolvedValueOnce(lockedRow())
      .mockResolvedValueOnce(lockedRow())
      .mockResolvedValueOnce(null)
      .mockResolvedValue(lockedRow({ status: 'ENDED' }));
    const out = await service.bulkExit(OWNER, {
      ...(body as object),
      deploymentIds: ['d1', 'd2'],
    } as never);
    expect(out).toMatchObject({ exited: 1, failed: 1 });
    expect(out.results[0]).toMatchObject({
      deploymentId: 'd1',
      ok: true,
      error: null,
    });
    expect(out.results[1]).toMatchObject({
      ok: false,
      exit: null,
      error: 'This deployment was not found.',
    });

    const boom = setup();
    boom.db.employeeDeployment.findFirst.mockRejectedValue(
      new TypeError('db down'),
    );
    await expect(boom.service.bulkExit(OWNER, body)).rejects.toThrow(TypeError);
  });
});

describe('EmployeeDeploymentLifecycleService.events and contractImpact', () => {
  it('is 404 for the events of a deployment out of scope', async () => {
    const { db, service } = setup();
    db.employeeDeployment.findFirst.mockResolvedValue(null);
    await expect(
      service.events(OWNER, 'dep-1', { page: 1, pageSize: 10 } as never),
    ).rejects.toThrow(NotFoundException);
  });

  it('names the other side of a transfer when it is in scope and none when it is not', async () => {
    const { db, service } = setup();
    db.employeeDeploymentEvent.findMany.mockResolvedValue([
      {
        id: 'e1',
        kind: 'TRANSFER_OUT',
        effectiveOn: day('2024-03-01'),
        reason: 'Client request',
        relatedDeploymentId: 'new-dep',
        createdAt: new Date('2024-03-01T01:00:00Z'),
        createdBy: { id: 'boss-1', name: 'Deepa' },
      },
      {
        id: 'e2',
        kind: 'EXIT',
        effectiveOn: day('2024-03-02'),
        reason: null,
        relatedDeploymentId: null,
        createdAt: new Date('2024-03-02T01:00:00Z'),
        createdBy: { id: 'boss-1', name: 'Deepa' },
      },
      {
        id: 'e3',
        kind: 'TRANSFER_IN',
        effectiveOn: day('2024-03-02'),
        reason: null,
        relatedDeploymentId: 'hidden-dep',
        createdAt: new Date('2024-03-02T02:00:00Z'),
        createdBy: { id: 'boss-1', name: 'Deepa' },
      },
    ]);
    db.employeeDeploymentEvent.count.mockResolvedValue(3);
    db.employeeDeployment.findMany.mockResolvedValue([
      { id: 'new-dep', site: 'Mumbai', client: { name: 'Other Co' } },
    ]);
    const page = await service.events(OWNER, 'dep-1', {
      page: 1,
      pageSize: 10,
    } as never);
    expect(page.items[0]!.related).toEqual({
      id: 'new-dep',
      clientName: 'Other Co',
      site: 'Mumbai',
    });
    expect(page.items[0]!.effectiveOn).toBe('2024-03-01');
    expect(page.items[1]!.related).toBeNull();
    expect(page.items[2]!.related).toBeNull();
  });

  it('is 404 for the contract impact of a deployment out of scope', async () => {
    const { db, service } = setup();
    db.employeeDeployment.findFirst.mockResolvedValue(null);
    await expect(service.contractImpact(OWNER, 'dep-1')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('shows the headcount after this person leaves against the contract commitment', async () => {
    const { db, service } = setup();
    db.employeeDeployment.findFirst.mockResolvedValue({
      id: 'dep-1',
      clientId: 'c1',
      agreementId: 'ag-1',
      status: 'ACTIVE',
      client: { id: 'c1', code: 'CL-0001', name: 'Deepa Mills' },
      agreement: {
        id: 'ag-1',
        title: 'MSA',
        kind: 'MSA',
        status: 'ACTIVE',
        effectiveOn: day('2024-01-01'),
        expiresOn: null,
        committedHeadcount: 10,
      },
    });
    db.employeeDeployment.count
      .mockResolvedValueOnce(12)
      .mockResolvedValueOnce(10);
    const out = await service.contractImpact(OWNER, 'dep-1');
    expect(out).toMatchObject({
      committedHeadcount: 10,
      underCommitmentAfterExit: true,
      countsInHeadcount: true,
      clientHeadcount: 12,
      clientHeadcountAfterExit: 11,
      agreementHeadcount: 10,
      agreementHeadcountAfterExit: 9,
    });
    expect(out.agreement).toMatchObject({
      effectiveOn: '2024-01-01',
      expiresOn: null,
    });
  });

  it('handles a deployment on hold with no contract: it does not count and nothing is committed', async () => {
    const { db, service } = setup();
    db.employeeDeployment.findFirst.mockResolvedValue({
      id: 'dep-1',
      clientId: 'c1',
      agreementId: null,
      status: 'ON_HOLD',
      client: { id: 'c1', code: 'CL-0001', name: 'Deepa Mills' },
      agreement: null,
    });
    db.employeeDeployment.count
      .mockResolvedValueOnce(4)
      .mockResolvedValueOnce(0);
    const out = await service.contractImpact(OWNER, 'dep-1');
    expect(out).toMatchObject({
      agreement: null,
      committedHeadcount: null,
      underCommitmentAfterExit: false,
      countsInHeadcount: false,
      clientHeadcountAfterExit: 4,
      agreementHeadcount: null,
      agreementHeadcountAfterExit: null,
    });
  });
});

describe('EmployeeDeploymentLifecycleService settlement', () => {
  const ENDED = {
    id: 'dep-1',
    userId: 'u1',
    clientId: 'c1',
    status: 'ENDED',
    endsOn: day('2024-03-20'),
  };

  it('reads a draft with the unrecovered notice amount worked out, and is 404 with none', async () => {
    const { db, service } = setup();
    db.employeeDeployment.findFirst.mockResolvedValue(ENDED);
    db.deploymentSettlement.findUnique.mockResolvedValue(
      settlementRow({
        noticeShortDays: 10,
        dailySalaryPaise: 100_000,
        noticeShortfallPaise: 600_000,
        noticeGivenOn: day('2024-03-01'),
        approvedAt: new Date('2024-03-22T00:00:00Z'),
      }),
    );
    const out = await service.settlement(OWNER, 'dep-1');
    expect(out).toMatchObject({
      noticeShortfallUnrecoveredPaise: 400_000,
      noticeGivenOn: '2024-03-01',
      approvedAt: '2024-03-22T00:00:00.000Z',
    });
    db.deploymentSettlement.findUnique.mockResolvedValue(null);
    await expect(service.settlement(OWNER, 'dep-1')).rejects.toThrow(
      /no settlement yet/,
    );
  });

  it('only recalculates for a deployment that has ended', async () => {
    const { db, service } = setup();
    db.employeeDeployment.findFirst.mockResolvedValue({
      ...ENDED,
      status: 'ACTIVE',
    });
    await expect(service.calculate(OWNER, 'dep-1')).rejects.toThrow(
      /has not ended/,
    );
    db.employeeDeployment.findFirst.mockResolvedValue({
      ...ENDED,
      endsOn: null,
    });
    await expect(service.calculate(OWNER, 'dep-1')).rejects.toThrow(
      /has not ended/,
    );
  });

  it('refuses a deployment that ended in a transfer, and an approved settlement', async () => {
    const transfer = setup();
    transfer.db.employeeDeployment.findFirst.mockResolvedValue(ENDED);
    transfer.db.employeeDeploymentEvent.count.mockResolvedValue(0);
    await expect(transfer.service.calculate(OWNER, 'dep-1')).rejects.toThrow(
      /ended in a transfer/,
    );
    const approved = setup();
    approved.db.employeeDeployment.findFirst.mockResolvedValue(ENDED);
    approved.db.deploymentSettlement.findUnique.mockResolvedValue({
      status: 'APPROVED',
    });
    await expect(approved.service.calculate(OWNER, 'dep-1')).rejects.toThrow(
      /approved settlement cannot be changed/,
    );
  });

  it('answers the note as a conflict when no draft can be made, and logs a recalculation otherwise', async () => {
    const none = setup();
    none.db.employeeDeployment.findFirst.mockResolvedValue(ENDED);
    none.db.deploymentSettlement.findUnique.mockResolvedValue(null);
    none.db.user.findUniqueOrThrow.mockResolvedValue({
      role: 'RECRUITER',
      employeeType: 'FULL_TIME',
      salaryPaise: 0,
      paymentFrequency: 'MONTHLY',
      joiningDate: day('2023-01-01'),
      noticePeriodDays: null,
      taxRegime: 'NEW',
    });
    await expect(none.service.calculate(OWNER, 'dep-1')).rejects.toThrow(
      /No salary is set/,
    );

    const ok = setup();
    ok.db.employeeDeployment.findFirst.mockResolvedValue(ENDED);
    ok.db.deploymentSettlement.findUnique.mockResolvedValue({
      status: 'DRAFT',
    });
    const out = await ok.service.calculate(OWNER, 'dep-1');
    expect(out.status).toBe('DRAFT');
    expect(eventKinds(ok.db)).toEqual(['SETTLEMENT_RECALCULATED']);
  });

  describe('approve', () => {
    function withDraft(db: Ctx['db'], draft: Record<string, unknown> | null) {
      db.employeeDeployment.findFirst.mockResolvedValue(ENDED);
      db.deploymentSettlement.findUnique.mockResolvedValue(draft);
      db.deploymentSettlement.findUniqueOrThrow.mockResolvedValue(
        settlementRow({
          status: 'APPROVED',
          approvedAt: new Date('2024-03-22T00:00:00Z'),
        }),
      );
    }
    const draft = {
      status: 'DRAFT',
      month: day('2024-03-01'),
      coveredByPayslip: false,
      incentiveIds: [],
    };

    it('refuses when a payslip now pays the month the draft thought was pending', async () => {
      const { db, service } = setup();
      withDraft(db, draft);
      db.payslip.count.mockResolvedValue(1);
      await expect(service.approve(OWNER, 'dep-1')).rejects.toThrow(
        /A payslip now pays this month/,
      );
      expect(db.deploymentSettlement.updateMany).not.toHaveBeenCalled();
    });

    it('approves with the approver and logs it, paying no incentives when none were counted', async () => {
      const { db, service } = setup();
      withDraft(db, draft);
      const out = await service.approve(OWNER, 'dep-1');
      expect(out.status).toBe('APPROVED');
      expect(db.deploymentSettlement.updateMany).toHaveBeenCalledWith({
        where: { deploymentId: 'dep-1', status: 'DRAFT' },
        data: expect.objectContaining({
          status: 'APPROVED',
          approvedById: 'boss-1',
        }),
      });
      expect(eventKinds(db)).toEqual(['SETTLEMENT_APPROVED']);
      expect(db.incentive.updateMany).not.toHaveBeenCalled();
    });

    it('skips the payslip check when the draft already knew a payslip covered the month', async () => {
      const { db, service } = setup();
      withDraft(db, { ...draft, coveredByPayslip: true });
      await service.approve(OWNER, 'dep-1');
      expect(db.payslip.count).not.toHaveBeenCalled();
    });

    it('is 409 when the approved incentives changed since the draft', async () => {
      const { db, service } = setup();
      withDraft(db, { ...draft, incentiveIds: ['inc-1', 'inc-2'] });
      vi.mocked(payableIncentives).mockResolvedValue(
        new Map([['u1', { ids: ['inc-1'], totalPaise: 10 }]]),
      );
      await expect(service.approve(OWNER, 'dep-1')).rejects.toThrow(
        /approved incentives changed/,
      );
      const other = setup();
      withDraft(other.db, { ...draft, incentiveIds: ['inc-1'] });
      vi.mocked(payableIncentives).mockResolvedValue(
        new Map([['u1', { ids: ['inc-9'], totalPaise: 10 }]]),
      );
      await expect(other.service.approve(OWNER, 'dep-1')).rejects.toThrow(
        /approved incentives changed/,
      );
    });

    it('pays the counted incentives by hand with a PAID event for each, in the same transaction', async () => {
      const { db, service } = setup();
      withDraft(db, { ...draft, incentiveIds: ['inc-2', 'inc-1'] });
      vi.mocked(payableIncentives).mockResolvedValue(
        new Map([['u1', { ids: ['inc-1', 'inc-2'], totalPaise: 20 }]]),
      );
      db.incentive.updateMany.mockResolvedValue({ count: 2 });
      await service.approve(OWNER, 'dep-1');
      expect(db.incentive.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['inc-1', 'inc-2'] }, status: 'APPROVED' },
        data: expect.objectContaining({
          status: 'PAID',
          paidVia: 'DIRECT',
          reference: 'Final settlement',
          paidById: 'boss-1',
        }),
      });
      const events = (
        db.incentiveEvent.createMany.mock.calls[0]![0] as {
          data: { incentiveId: string }[];
        }
      ).data;
      expect(events.map((e) => e.incentiveId)).toEqual(['inc-1', 'inc-2']);
    });

    it('is 409 when an incentive was paid meanwhile (the guarded update paid fewer)', async () => {
      const { db, service } = setup();
      withDraft(db, { ...draft, incentiveIds: ['inc-1'] });
      vi.mocked(payableIncentives).mockResolvedValue(
        new Map([['u1', { ids: ['inc-1'], totalPaise: 10 }]]),
      );
      db.incentive.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.approve(OWNER, 'dep-1')).rejects.toThrow(
        /approved incentives changed/,
      );
      expect(db.incentiveEvent.createMany).not.toHaveBeenCalled();
    });

    it('is 404 with no draft and 409 once approved', async () => {
      const none = setup();
      withDraft(none.db, null);
      none.db.deploymentSettlement.updateMany.mockResolvedValue({ count: 0 });
      none.db.deploymentSettlement.count.mockResolvedValue(0);
      await expect(none.service.approve(OWNER, 'dep-1')).rejects.toThrow(
        /no settlement yet/,
      );
      const locked = setup();
      withDraft(locked.db, { ...draft, status: 'APPROVED' });
      locked.db.deploymentSettlement.updateMany.mockResolvedValue({ count: 0 });
      locked.db.deploymentSettlement.count.mockResolvedValue(1);
      await expect(locked.service.approve(OWNER, 'dep-1')).rejects.toThrow(
        /approved settlement cannot be changed/,
      );
    });
  });
});
