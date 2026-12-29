import {
  BadRequestException,
  ConflictException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import type { AttendanceRulesService } from '../attendance-rules/attendance-rules.service.js';
import { flagUnderCommitment } from '../clients/headcount-commitment.js';
import { lockClient } from '../clients/lock-client.js';
import { deployedOn } from '../common/deployed-on.js';
import { employeeDeploymentScope } from '../common/data-scope.js';
import { Prisma } from '../generated/prisma/client.js';
import { payableIncentives } from '../incentives/incentive-payroll.js';
import type { LeavePolicyService } from '../leave-policy/leave-policy.service.js';
import { unpaidHalfDaysIn, workingDaysIn } from '../payroll/unpaid-leave.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { settlementAmounts } from './deployment-settlement.js';
import { EmployeeDeploymentLifecycleService } from './employee-deployment-lifecycle.service.js';
import {
  DEPLOYMENT_SELECT,
  type EmployeeDeploymentsService,
} from './employee-deployments.service.js';

vi.mock('../clients/lock-client.js', () => ({
  lockClient: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../clients/headcount-commitment.js', () => ({
  flagUnderCommitment: vi.fn().mockResolvedValue(null),
}));
vi.mock('../incentives/incentive-payroll.js', () => ({
  payableIncentives: vi.fn(),
}));
vi.mock('../payroll/unpaid-leave.js', async (original) => ({
  ...(await original<typeof import('../payroll/unpaid-leave.js')>()),
  workingDaysIn: vi.fn(),
  unpaidHalfDaysIn: vi.fn(),
}));
vi.mock('./deployment-settlement.js', () => ({
  settlementAmounts: vi.fn(),
}));

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const AGENCY = '00000000-0000-4000-8000-000000000001';
const as = (role: Role, n = 1) => ({ agencyId: AGENCY, id: id(n), role });
const OWNER = as('BOSS');
const ACCOUNTS = as('ACCOUNTS', 3);
const MANAGER = as('MANAGER', 2);
const DEP = id(50);
const CLIENT = id(20);
const NEW_CLIENT = id(21);
const USER = id(7);
const dbDate = (day: string) => new Date(`${day}T00:00:00.000Z`);

const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: '7.10.0',
  });

const deploymentRow = (over: Record<string, unknown> = {}) => ({
  id: DEP,
  site: 'Pune plant',
  branch: null,
  department: null,
  startsOn: dbDate('2026-10-01'),
  endsOn: null,
  status: 'ACTIVE',
  note: null,
  joiningConfirmedOn: null,
  createdAt: new Date('2026-10-01T04:00:00.000Z'),
  updatedAt: new Date('2026-10-02T04:00:00.000Z'),
  user: { id: USER, name: 'Deepa' },
  client: { id: CLIENT, code: 'CLI-0001', name: 'Acme' },
  agreement: null,
  ...over,
});

const locked = (over: Record<string, unknown> = {}) => ({
  id: DEP,
  userId: USER,
  clientId: CLIENT,
  agreementId: id(30),
  status: 'ACTIVE',
  startsOn: dbDate('2026-10-01'),
  endsOn: null,
  ...over,
});

const settlementRow = (over: Record<string, unknown> = {}) => ({
  id: id(60),
  deploymentId: DEP,
  status: 'DRAFT',
  lastWorkingDay: dbDate('2026-12-05'),
  month: dbDate('2026-12-01'),
  monthlySalaryPaise: 3000000,
  workedDays: 4,
  workingDays: 23,
  coveredByPayslip: false,
  salaryDuePaise: 521739,
  unpaidLeaveHalfDays: 0,
  unpaidLeavePaise: 0,
  deductionsPaise: 0,
  deductionLines: [],
  noticePeriodDays: 30,
  noticeGivenOn: null,
  noticeShortDays: 0,
  dailySalaryPaise: 100000,
  noticeShortfallPaise: 0,
  earningsPaise: 0,
  earningLines: [],
  incentivesPaise: 0,
  tdsPaise: 0,
  tdsRegime: null,
  netPaise: 521739,
  computedAt: new Date('2026-12-06T04:00:00.000Z'),
  approvedAt: null,
  approvedBy: null,
  disbursements: [],
  ...over,
});

/** An approved settlement of the same person, as `approvedSettlementsOf` reads it. */
const settledRow = (over: Record<string, unknown> = {}) => ({
  id: 's1',
  userId: USER,
  month: dbDate('2026-12-01'),
  lastWorkingDay: dbDate('2026-12-10'),
  coveredByPayslip: false,
  monthlySalaryPaise: 3_000_000,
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

const amounts = (over: Record<string, unknown> = {}) => ({
  salaryDuePaise: 521739,
  unpaidLeavePaise: 0,
  deductionsPaise: 0,
  lines: [],
  noticeShortDays: 0,
  dailySalaryPaise: 100000,
  noticeShortfallPaise: 0,
  earningsPaise: 0,
  earningLines: [],
  incentivesPaise: 0,
  tdsPaise: 0,
  netPaise: 521739,
  ...over,
});

type Mock = ReturnType<typeof vi.fn>;
type TxMock = Record<string, Record<string, Mock>>;

describe('EmployeeDeploymentLifecycleService', () => {
  let tx: TxMock;
  let queryRaw: Mock;
  let prisma: Record<string, unknown>;
  let deployments: {
    writable: Mock;
    visibleClient: Mock;
    assertAgreement: Mock;
    assertTimesheetsHold: Mock;
  };
  let leavePolicy: { rules: Mock };
  let overtimeFor: Mock;
  let service: EmployeeDeploymentLifecycleService;
  let visibleFind: Mock;
  let eventsFindMany: Mock;
  let eventsCount: Mock;
  let relatedFindMany: Mock;
  let depCount: Mock;

  const events = () =>
    tx.employeeDeploymentEvent.create.mock.calls.map(
      (c) => (c[0] as { data: Record<string, unknown> }).data,
    );

  beforeEach(() => {
    vi.useFakeTimers();
    // 6 Dec 2026 09:30 India time.
    vi.setSystemTime(new Date('2026-12-06T04:00:00.000Z'));
    vi.mocked(lockClient).mockReset().mockResolvedValue(undefined);
    vi.mocked(flagUnderCommitment).mockReset().mockResolvedValue(null);
    vi.mocked(payableIncentives).mockReset().mockResolvedValue(new Map());
    vi.mocked(workingDaysIn).mockReset().mockReturnValue(23);
    vi.mocked(unpaidHalfDaysIn).mockReset().mockReturnValue(0);
    vi.mocked(settlementAmounts)
      .mockReset()
      .mockReturnValue(amounts() as never);

    tx = {
      employeeDeployment: {
        findUniqueOrThrow: vi
          .fn()
          .mockResolvedValue({ joiningConfirmedOn: null, noticeGivenOn: null }),
        update: vi.fn().mockResolvedValue(deploymentRow()),
        create: vi.fn().mockResolvedValue(deploymentRow({ id: id(51) })),
      },
      employeeDeploymentChange: { create: vi.fn().mockResolvedValue({}) },
      employeeDeploymentEvent: {
        create: vi.fn().mockResolvedValue({}),
        count: vi.fn().mockResolvedValue(1),
      },
      user: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: USER,
          role: 'RECRUITER',
          department: 'Ops',
          employeeType: 'FULL_TIME',
          salaryPaise: 3000000,
          paymentFrequency: 'MONTHLY',
          joiningDate: dbDate('2025-01-01'),
          noticePeriodDays: 30,
          taxRegime: 'NEW',
        }),
      },
      leaveRequest: { findMany: vi.fn().mockResolvedValue([]) },
      payslip: {
        count: vi.fn().mockResolvedValue(0),
        aggregate: vi.fn().mockResolvedValue({ _sum: {} }),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      attendanceDay: { findMany: vi.fn().mockResolvedValue([]) },
      deductionComponent: { findMany: vi.fn().mockResolvedValue([]) },
      deductionOverride: { findMany: vi.fn().mockResolvedValue([]) },
      earningComponent: { findMany: vi.fn().mockResolvedValue([]) },
      payslipDeduction: { groupBy: vi.fn().mockResolvedValue([]) },
      taxRegimeConfig: { findFirst: vi.fn().mockResolvedValue(null) },
      deploymentSettlement: {
        findUnique: vi.fn().mockResolvedValue(null),
        findUniqueOrThrow: vi.fn().mockResolvedValue(settlementRow()),
        upsert: vi.fn().mockResolvedValue(settlementRow()),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        count: vi.fn().mockResolvedValue(0),
        findMany: vi.fn().mockResolvedValue([]),
      },
      incentive: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      incentiveEvent: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
      payrollCyclePolicy: { findMany: vi.fn().mockResolvedValue([]) },
    };
    queryRaw = vi.fn().mockResolvedValue([]);
    Object.assign(tx, { $queryRaw: queryRaw });
    visibleFind = vi.fn().mockResolvedValue({
      id: DEP,
      userId: USER,
      clientId: CLIENT,
      status: 'ENDED',
      endsOn: dbDate('2026-12-05'),
    });
    eventsFindMany = vi.fn().mockResolvedValue([]);
    eventsCount = vi.fn().mockResolvedValue(0);
    relatedFindMany = vi.fn().mockResolvedValue([]);
    depCount = vi.fn().mockResolvedValue(0);
    prisma = {
      employeeDeployment: {
        findFirst: visibleFind,
        findMany: relatedFindMany,
        count: depCount,
      },
      employeeDeploymentEvent: { findMany: eventsFindMany, count: eventsCount },
      deploymentSettlement: { findUnique: vi.fn() },
      $transaction: vi.fn(async (arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (t: typeof tx) => unknown)(tx)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    deployments = {
      writable: vi.fn().mockResolvedValue(locked()),
      visibleClient: vi.fn().mockResolvedValue(undefined),
      assertAgreement: vi.fn().mockResolvedValue(undefined),
      assertTimesheetsHold: vi.fn().mockResolvedValue(undefined),
    };
    overtimeFor = vi.fn().mockResolvedValue(new Map());
    leavePolicy = { rules: vi.fn().mockResolvedValue({ rules: 'x' }) };
    service = new EmployeeDeploymentLifecycleService(
      prisma as unknown as PrismaService,
      deployments as unknown as EmployeeDeploymentsService,
      leavePolicy as unknown as LeavePolicyService,
      { overtimeFor } as unknown as AttendanceRulesService,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('confirmJoining', () => {
    it('stores the day, logs one event and returns the deployment', async () => {
      const out = await service.confirmJoining(OWNER, DEP, {
        confirmedOn: '2026-10-05',
      });
      expect(lockClient).toHaveBeenCalledWith(tx, CLIENT);
      expect(tx.employeeDeployment.update).toHaveBeenCalledWith({
        where: { id: DEP },
        data: { joiningConfirmedOn: dbDate('2026-10-05') },
        select: DEPLOYMENT_SELECT,
      });
      expect(events()).toEqual([
        {
          deploymentId: DEP,
          kind: 'JOINING_CONFIRMED',
          effectiveOn: dbDate('2026-10-05'),
          reason: null,
          relatedDeploymentId: null,
          createdById: OWNER.id,
        },
      ]);
      expect(out.startsOn).toBe('2026-10-01');
    });

    it('is a 404 before any transaction when the deployment is out of scope', async () => {
      deployments.writable.mockRejectedValueOnce(
        new NotFoundException('This deployment was not found.'),
      );
      await expect(
        service.confirmJoining(MANAGER, DEP, { confirmedOn: '2026-10-05' }),
      ).rejects.toThrow('This deployment was not found.');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('is a 409 when the locked deployment is no longer ACTIVE', async () => {
      deployments.writable
        .mockResolvedValueOnce(locked())
        .mockResolvedValueOnce(locked({ status: 'ON_HOLD' }));
      await expect(
        service.confirmJoining(OWNER, DEP, { confirmedOn: '2026-10-05' }),
      ).rejects.toThrow(
        new ConflictException('Only an active deployment can be confirmed.'),
      );
      expect(tx.employeeDeployment.update).not.toHaveBeenCalled();
      expect(events()).toEqual([]);
    });

    it('confirming twice is a 409', async () => {
      tx.employeeDeployment.findUniqueOrThrow.mockResolvedValueOnce({
        joiningConfirmedOn: dbDate('2026-10-05'),
      });
      await expect(
        service.confirmJoining(OWNER, DEP, { confirmedOn: '2026-10-06' }),
      ).rejects.toThrow(
        new ConflictException('The joining is already confirmed.'),
      );
      expect(tx.employeeDeployment.update).not.toHaveBeenCalled();
    });

    it('refuses a future day and allows today (India)', async () => {
      await expect(
        service.confirmJoining(OWNER, DEP, { confirmedOn: '2026-12-07' }),
      ).rejects.toThrow(
        new BadRequestException('This date cannot be in the future.'),
      );
      await expect(
        service.confirmJoining(OWNER, DEP, { confirmedOn: '2026-12-06' }),
      ).resolves.toBeDefined();
    });

    it('refuses a day before the start and allows the start day itself', async () => {
      await expect(
        service.confirmJoining(OWNER, DEP, { confirmedOn: '2026-09-30' }),
      ).rejects.toThrow(
        new BadRequestException(
          'The joining cannot be confirmed before the start.',
        ),
      );
      expect(tx.employeeDeployment.update).not.toHaveBeenCalled();
      await expect(
        service.confirmJoining(OWNER, DEP, { confirmedOn: '2026-10-01' }),
      ).resolves.toBeDefined();
    });

    it('without a day uses the India business day, not the UTC one', async () => {
      vi.setSystemTime(new Date('2026-12-05T20:00:00.000Z')); // 6 Dec 01:30 IST
      await service.confirmJoining(OWNER, DEP, {});
      expect(tx.employeeDeployment.update.mock.calls[0][0].data).toEqual({
        joiningConfirmedOn: dbDate('2026-12-06'),
      });
      expect(events()[0].effectiveOn).toEqual(dbDate('2026-12-06'));
    });

    it('treats a null day like a left-out day', async () => {
      await service.confirmJoining(OWNER, DEP, { confirmedOn: null });
      expect(events()[0].effectiveOn).toEqual(dbDate('2026-12-06'));
    });
  });

  describe('transfer', () => {
    const dto = {
      clientId: NEW_CLIENT,
      site: 'Mumbai',
      startsOn: '2026-11-01',
      reason: 'Client change',
    };

    it('ends the old deployment, starts the new one and logs both sides in one transaction', async () => {
      vi.mocked(flagUnderCommitment).mockResolvedValue(1);
      const out = await service.transfer(OWNER, DEP, {
        ...dto,
        agreementId: id(31),
        branch: 'West',
        department: 'Ops',
      } as never);
      // Both clients locked, in sorted id order.
      expect(vi.mocked(lockClient).mock.calls.map((c) => c[1])).toEqual([
        CLIENT,
        NEW_CLIENT,
      ]);
      expect(deployments.visibleClient).toHaveBeenNthCalledWith(
        1,
        OWNER,
        NEW_CLIENT,
      );
      expect(deployments.visibleClient).toHaveBeenNthCalledWith(
        2,
        OWNER,
        NEW_CLIENT,
        tx,
      );
      expect(deployments.assertAgreement).toHaveBeenCalledWith(
        NEW_CLIENT,
        id(31),
        tx,
      );
      // The old one ends the day before the new one starts.
      expect(deployments.assertTimesheetsHold).toHaveBeenCalledWith(
        tx,
        DEP,
        expect.objectContaining({ id: DEP }),
        '2026-10-01',
        '2026-10-31',
      );
      expect(tx.employeeDeployment.update).toHaveBeenCalledWith({
        where: { id: DEP },
        data: { status: 'ENDED', endsOn: dbDate('2026-10-31') },
        select: DEPLOYMENT_SELECT,
      });
      expect(tx.employeeDeploymentChange.create).toHaveBeenCalledWith({
        data: {
          deploymentId: DEP,
          fromStatus: 'ACTIVE',
          toStatus: 'ENDED',
          changedById: OWNER.id,
        },
      });
      const created = tx.employeeDeployment.create.mock.calls[0][0].data;
      expect(created).toMatchObject({
        userId: USER,
        clientId: NEW_CLIENT,
        agreementId: id(31),
        site: 'Mumbai',
        branch: 'West',
        department: 'Ops',
        startsOn: dbDate('2026-11-01'),
        status: 'ACTIVE',
        createdById: OWNER.id,
        changes: {
          create: {
            fromStatus: null,
            toStatus: 'ACTIVE',
            changedById: OWNER.id,
          },
        },
      });
      expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
      const [out1, in1] = events();
      expect(out1).toMatchObject({
        deploymentId: DEP,
        kind: 'TRANSFER_OUT',
        effectiveOn: dbDate('2026-11-01'),
        reason: 'Client change',
        relatedDeploymentId: created.id,
      });
      expect(in1).toMatchObject({
        deploymentId: created.id,
        kind: 'TRANSFER_IN',
        reason: 'Client change',
        relatedDeploymentId: DEP,
      });
      expect(flagUnderCommitment).toHaveBeenCalledWith(tx, OWNER, id(30), DEP);
      expect(out.from.id).toBe(DEP);
      expect(out.to.id).toBe(id(51));
    });

    it('locks the client once when the transfer stays inside it', async () => {
      await service.transfer(OWNER, DEP, { ...dto, clientId: CLIENT } as never);
      expect(lockClient).toHaveBeenCalledTimes(1);
      expect(lockClient).toHaveBeenCalledWith(tx, CLIENT);
    });

    it('stores nulls for the optional fields of the new deployment', async () => {
      await service.transfer(OWNER, DEP, dto as never);
      expect(tx.employeeDeployment.create.mock.calls[0][0].data).toMatchObject({
        agreementId: null,
        branch: null,
        department: null,
      });
    });

    it('must start after the old start (same day is refused, next day is allowed)', async () => {
      const refusal = new BadRequestException(
        'The transfer date must be after the start of the current deployment.',
      );
      await expect(
        service.transfer(OWNER, DEP, {
          ...dto,
          startsOn: '2026-10-01',
        } as never),
      ).rejects.toThrow(refusal);
      expect(tx.employeeDeployment.update).not.toHaveBeenCalled();
      await expect(
        service.transfer(OWNER, DEP, {
          ...dto,
          startsOn: '2026-10-02',
        } as never),
      ).resolves.toBeDefined();
    });

    it('may not start in the future, but may start today', async () => {
      await expect(
        service.transfer(OWNER, DEP, {
          ...dto,
          startsOn: '2026-12-07',
        } as never),
      ).rejects.toThrow(
        new BadRequestException('This date cannot be in the future.'),
      );
      await expect(
        service.transfer(OWNER, DEP, {
          ...dto,
          startsOn: '2026-12-06',
        } as never),
      ).resolves.toBeDefined();
    });

    it('is a 404 for a target client the caller cannot see, before the transaction', async () => {
      deployments.visibleClient.mockRejectedValueOnce(
        new NotFoundException('This client was not found.'),
      );
      await expect(
        service.transfer(MANAGER, DEP, dto as never),
      ).rejects.toThrow('This client was not found.');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('is a 404 when the deployment is out of scope', async () => {
      deployments.writable.mockRejectedValueOnce(
        new NotFoundException('This deployment was not found.'),
      );
      await expect(
        service.transfer(MANAGER, DEP, dto as never),
      ).rejects.toThrow('This deployment was not found.');
      expect(deployments.visibleClient).not.toHaveBeenCalled();
    });

    it('a contract of another client bubbles up and nothing is created', async () => {
      deployments.assertAgreement.mockRejectedValueOnce(
        new NotFoundException('This contract was not found for this client.'),
      );
      await expect(
        service.transfer(OWNER, DEP, { ...dto, agreementId: id(99) } as never),
      ).rejects.toThrow('This contract was not found for this client.');
      expect(tx.employeeDeployment.create).not.toHaveBeenCalled();
    });

    it('is a 409 when the locked deployment is not ACTIVE any more', async () => {
      deployments.writable
        .mockResolvedValueOnce(locked())
        .mockResolvedValueOnce(locked({ status: 'ON_HOLD' }));
      await expect(service.transfer(OWNER, DEP, dto as never)).rejects.toThrow(
        new ConflictException('Only an active deployment can be transferred.'),
      );
      expect(tx.employeeDeployment.update).not.toHaveBeenCalled();
    });

    it('is refused when timesheet days would be stranded', async () => {
      deployments.assertTimesheetsHold.mockRejectedValueOnce(
        new ConflictException(
          'Timesheet days are recorded outside these dates.',
        ),
      );
      await expect(service.transfer(OWNER, DEP, dto as never)).rejects.toThrow(
        ConflictException,
      );
      expect(tx.employeeDeployment.create).not.toHaveBeenCalled();
      expect(events()).toEqual([]);
    });

    it('maps a second active deployment to the 409 sentence and rethrows other errors', async () => {
      tx.employeeDeployment.create.mockRejectedValueOnce(uniqueViolation());
      await expect(service.transfer(OWNER, DEP, dto as never)).rejects.toThrow(
        new ConflictException(
          'This employee already has an active deployment. End it or put it on hold first.',
        ),
      );
      const boom = new Error('boom');
      tx.employeeDeployment.create.mockRejectedValueOnce(boom);
      await expect(service.transfer(OWNER, DEP, dto as never)).rejects.toBe(
        boom,
      );
    });
  });

  describe('exit', () => {
    const dto = { lastWorkingDay: '2026-12-05', reason: 'Resigned' };

    beforeEach(() => {
      tx.employeeDeployment.update.mockResolvedValue(
        deploymentRow({ status: 'ENDED', endsOn: dbDate('2026-12-05') }),
      );
    });

    it('ends the deployment, logs the change and exit event, drafts the settlement', async () => {
      vi.mocked(flagUnderCommitment).mockResolvedValue(2);
      const out = await service.exit(OWNER, DEP, dto);
      expect(lockClient).toHaveBeenCalledWith(tx, CLIENT);
      expect(deployments.assertTimesheetsHold).toHaveBeenCalledWith(
        tx,
        DEP,
        expect.objectContaining({ id: DEP }),
        '2026-10-01',
        '2026-12-05',
      );
      expect(tx.employeeDeployment.update).toHaveBeenCalledWith({
        where: { id: DEP },
        data: {
          status: 'ENDED',
          endsOn: dbDate('2026-12-05'),
          noticeGivenOn: null,
        },
        select: DEPLOYMENT_SELECT,
      });
      expect(tx.employeeDeploymentChange.create).toHaveBeenCalledWith({
        data: {
          deploymentId: DEP,
          fromStatus: 'ACTIVE',
          toStatus: 'ENDED',
          changedById: OWNER.id,
        },
      });
      expect(events()).toEqual([
        {
          deploymentId: DEP,
          kind: 'EXIT',
          effectiveOn: dbDate('2026-12-05'),
          reason: 'Resigned',
          relatedDeploymentId: null,
          createdById: OWNER.id,
        },
      ]);
      expect(tx.deploymentSettlement.upsert).toHaveBeenCalledTimes(1);
      expect(flagUnderCommitment).toHaveBeenCalledWith(tx, OWNER, id(30), DEP);
      expect(out.deployment.endsOn).toBe('2026-12-05');
      expect(out.settlement?.month).toBe('2026-12');
      expect(out.settlementNote).toBeNull();
      expect(out.underCommitmentBy).toBe(2);
    });

    it('stores the notice day when one was given', async () => {
      await service.exit(OWNER, DEP, { ...dto, noticeGivenOn: '2026-11-05' });
      expect(
        tx.employeeDeployment.update.mock.calls[0][0].data.noticeGivenOn,
      ).toEqual(dbDate('2026-11-05'));
    });

    it('an ON_HOLD person leaves the commitment count alone', async () => {
      deployments.writable.mockResolvedValue(locked({ status: 'ON_HOLD' }));
      const out = await service.exit(OWNER, DEP, dto);
      expect(flagUnderCommitment).not.toHaveBeenCalled();
      expect(out.underCommitmentBy).toBeNull();
      expect(
        tx.employeeDeploymentChange.create.mock.calls[0][0].data,
      ).toMatchObject({ fromStatus: 'ON_HOLD', toStatus: 'ENDED' });
    });

    it('refuses a last working day before the start; the start day itself is allowed', async () => {
      await expect(
        service.exit(OWNER, DEP, { ...dto, lastWorkingDay: '2026-09-30' }),
      ).rejects.toThrow(
        new BadRequestException(
          'The last working day cannot be before the start.',
        ),
      );
      expect(tx.employeeDeployment.update).not.toHaveBeenCalled();
      await expect(
        service.exit(OWNER, DEP, { ...dto, lastWorkingDay: '2026-10-01' }),
      ).resolves.toBeDefined();
    });

    it('refuses a future last working day; today is allowed', async () => {
      await expect(
        service.exit(OWNER, DEP, { ...dto, lastWorkingDay: '2026-12-07' }),
      ).rejects.toThrow(
        new BadRequestException('This date cannot be in the future.'),
      );
      await expect(
        service.exit(OWNER, DEP, { ...dto, lastWorkingDay: '2026-12-06' }),
      ).resolves.toBeDefined();
    });

    it('refuses notice before the start or after the last working day, allows the last day', async () => {
      await expect(
        service.exit(OWNER, DEP, { ...dto, noticeGivenOn: '2026-09-30' }),
      ).rejects.toThrow(
        new BadRequestException('The notice cannot be given before the start.'),
      );
      await expect(
        service.exit(OWNER, DEP, { ...dto, noticeGivenOn: '2026-12-06' }),
      ).rejects.toThrow(
        new BadRequestException(
          'Notice cannot be given after the last working day.',
        ),
      );
      await expect(
        service.exit(OWNER, DEP, { ...dto, noticeGivenOn: '2026-12-05' }),
      ).resolves.toBeDefined();
    });

    it('is a 404 outside the scope, an ended deployment is a 409, both before any write', async () => {
      deployments.writable.mockRejectedValueOnce(
        new NotFoundException('This deployment was not found.'),
      );
      await expect(service.exit(MANAGER, DEP, dto)).rejects.toThrow(
        NotFoundException,
      );
      deployments.writable.mockRejectedValueOnce(
        new ConflictException('An ended deployment cannot be changed.'),
      );
      await expect(service.exit(OWNER, DEP, dto)).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('timesheets that would be stranded stop the exit', async () => {
      deployments.assertTimesheetsHold.mockRejectedValueOnce(
        new ConflictException(
          'Timesheet days are recorded outside these dates.',
        ),
      );
      await expect(service.exit(OWNER, DEP, dto)).rejects.toThrow(
        ConflictException,
      );
      expect(tx.employeeDeployment.update).not.toHaveBeenCalled();
    });

    it('shows the settlement only to roles that may read it', async () => {
      const recruiter = await service.exit(as('RECRUITER', 9), DEP, dto);
      expect(recruiter.settlement).toBeNull();
      expect(recruiter.settlementNote).toBeNull();
      const accounts = await service.exit(ACCOUNTS, DEP, dto);
      expect(accounts.settlement).not.toBeNull();
    });

    it('with no draft (weekly pay) gives the note to a privileged role and nothing to others', async () => {
      tx.user.findUniqueOrThrow.mockResolvedValue({
        paymentFrequency: 'WEEKLY',
        salaryPaise: 3000000,
      });
      const owner = await service.exit(OWNER, DEP, dto);
      expect(owner.settlement).toBeNull();
      expect(owner.settlementNote).toBe(
        'Weekly-paid people have no settlement draft.',
      );
      const manager = await service.exit(MANAGER, DEP, dto);
      expect(manager.settlementNote).toBeNull();
      expect(tx.deploymentSettlement.upsert).not.toHaveBeenCalled();
    });
  });

  describe('bulkExit', () => {
    const body = { lastWorkingDay: '2026-12-05', reason: 'Project over' };

    it('reports each person, keeps going after a client-side failure and keeps the input order', async () => {
      const A = id(71);
      const B = id(72);
      const C = id(73);
      tx.employeeDeployment.update.mockResolvedValue(
        deploymentRow({ status: 'ENDED', endsOn: dbDate('2026-12-05') }),
      );
      deployments.writable
        // A: outer + inner
        .mockResolvedValueOnce(locked({ id: A }))
        .mockResolvedValueOnce(locked({ id: A }))
        // B: out of scope
        .mockRejectedValueOnce(
          new NotFoundException('This deployment was not found.'),
        )
        // C: already ended
        .mockRejectedValueOnce(
          new ConflictException('An ended deployment cannot be changed.'),
        );
      const out = await service.bulkExit(OWNER, {
        deploymentIds: [A, B, C],
        ...body,
      });
      expect(out.exited).toBe(1);
      expect(out.failed).toBe(2);
      expect(out.results.map((r) => [r.deploymentId, r.ok])).toEqual([
        [A, true],
        [B, false],
        [C, false],
      ]);
      expect(out.results[1]).toEqual({
        deploymentId: B,
        ok: false,
        exit: null,
        error: 'This deployment was not found.',
      });
      expect(out.results[2].error).toBe(
        'An ended deployment cannot be changed.',
      );
      expect(out.results[0].exit?.deployment.endsOn).toBe('2026-12-05');
    });

    it('returns an empty report for no ids', async () => {
      expect(
        await service.bulkExit(OWNER, { deploymentIds: [], ...body }),
      ).toEqual({ results: [], exited: 0, failed: 0 });
    });

    it('records a generic error for a server-side failure and keeps going', async () => {
      tx.employeeDeployment.update.mockResolvedValue(
        deploymentRow({ status: 'ENDED', endsOn: dbDate('2026-12-05') }),
      );
      deployments.writable
        .mockRejectedValueOnce(new HttpException('busy', 503))
        .mockRejectedValueOnce(new Error('secret db detail'))
        .mockResolvedValueOnce(locked({ id: id(73) }))
        .mockResolvedValueOnce(locked({ id: id(73) }));
      const out = await service.bulkExit(OWNER, {
        deploymentIds: [id(71), id(72), id(73)],
        ...body,
      });
      expect(out.exited).toBe(1);
      expect(out.failed).toBe(2);
      expect(out.results.map((r) => r.ok)).toEqual([false, false, true]);
      for (const r of out.results.slice(0, 2)) {
        expect(r.error).toBe('This exit could not be completed. Try it again.');
      }
      expect(JSON.stringify(out)).not.toContain('secret db detail');
      expect(deployments.writable).toHaveBeenCalledTimes(4);
    });
  });

  describe('events', () => {
    const query = { page: 1, pageSize: 20 } as never;
    const eventRow = (over: Record<string, unknown> = {}) => ({
      id: id(80),
      kind: 'TRANSFER_OUT',
      effectiveOn: dbDate('2026-11-01'),
      reason: 'Client change',
      relatedDeploymentId: null,
      createdAt: new Date('2026-11-01T05:00:00.000Z'),
      createdBy: { id: OWNER.id, name: 'Deepa', role: 'BOSS' },
      ...over,
    });

    it('is a 404 when the deployment is outside the caller scope', async () => {
      visibleFind.mockResolvedValueOnce(null);
      await expect(service.events(MANAGER, DEP, query)).rejects.toThrow(
        new NotFoundException('This deployment was not found.'),
      );
      expect(visibleFind).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { AND: [{ id: DEP }, employeeDeploymentScope(MANAGER)] },
        }),
      );
      expect(eventsFindMany).not.toHaveBeenCalled();
    });

    it('lists newest first with the same where for the rows and the count', async () => {
      eventsFindMany.mockResolvedValueOnce([eventRow()]);
      eventsCount.mockResolvedValueOnce(1);
      const page = await service.events(OWNER, DEP, query);
      const args = eventsFindMany.mock.calls[0][0];
      expect(args.where).toEqual({ deploymentId: DEP });
      expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'asc' }]);
      expect(args.take).toBe(20);
      expect(eventsCount).toHaveBeenCalledWith({
        where: { deploymentId: DEP },
      });
      expect(page.items[0]).toMatchObject({
        kind: 'TRANSFER_OUT',
        effectiveOn: '2026-11-01',
        createdAt: '2026-11-01T05:00:00.000Z',
        related: null,
      });
      expect(page.items[0]).not.toHaveProperty('relatedDeploymentId');
    });

    it('shows a related deployment only when it is inside the caller scope', async () => {
      const inScope = id(81);
      const outScope = id(82);
      eventsFindMany.mockResolvedValueOnce([
        eventRow({ id: id(90), relatedDeploymentId: inScope }),
        eventRow({ id: id(91), relatedDeploymentId: outScope }),
      ]);
      eventsCount.mockResolvedValueOnce(2);
      // The scoped lookup returns only the visible one.
      relatedFindMany.mockResolvedValueOnce([
        { id: inScope, site: 'Mumbai', client: { name: 'Beta' } },
      ]);
      const page = await service.events(MANAGER, DEP, query);
      expect(relatedFindMany).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: { in: [inScope, outScope] } },
            employeeDeploymentScope(MANAGER),
          ],
        },
        select: { id: true, site: true, client: { select: { name: true } } },
      });
      expect(page.items[0].related).toEqual({
        id: inScope,
        clientName: 'Beta',
        site: 'Mumbai',
      });
      expect(page.items[1].related).toBeNull();
    });

    it('an empty page past the end keeps the total', async () => {
      eventsFindMany.mockResolvedValueOnce([]);
      eventsCount.mockResolvedValueOnce(4);
      const page = await service.events(OWNER, DEP, {
        page: 9,
        pageSize: 20,
      } as never);
      expect(page).toEqual({ items: [], total: 4, page: 9, pageSize: 20 });
      expect(relatedFindMany.mock.calls[0][0].where.AND[0]).toEqual({
        id: { in: [] },
      });
    });
  });

  describe('contractImpact', () => {
    const impactRow = (over: Record<string, unknown> = {}) => ({
      id: DEP,
      clientId: CLIENT,
      agreementId: id(30),
      status: 'ACTIVE',
      startsOn: dbDate('2026-01-01'),
      endsOn: null,
      client: { id: CLIENT, code: 'CLI-0001', name: 'Acme' },
      agreement: {
        id: id(30),
        title: 'Staffing 2026',
        kind: 'SERVICE',
        status: 'ACTIVE',
        effectiveOn: dbDate('2026-01-01'),
        expiresOn: null,
        committedHeadcount: 5,
      },
      ...over,
    });

    it('is a 404 outside the scope', async () => {
      visibleFind.mockResolvedValueOnce(null);
      await expect(service.contractImpact(MANAGER, DEP)).rejects.toThrow(
        new NotFoundException('This deployment was not found.'),
      );
      expect(visibleFind.mock.calls[0][0].where).toEqual({
        AND: [{ id: DEP }, employeeDeploymentScope(MANAGER)],
      });
    });

    it('is under commitment when the exit takes the contract below it', async () => {
      visibleFind.mockResolvedValueOnce(impactRow());
      depCount.mockResolvedValueOnce(9).mockResolvedValueOnce(5);
      const out = await service.contractImpact(OWNER, DEP);
      expect(depCount).toHaveBeenNthCalledWith(1, {
        where: { clientId: CLIENT, ...deployedOn('2026-12-06') },
      });
      expect(depCount).toHaveBeenNthCalledWith(2, {
        where: { agreementId: id(30), ...deployedOn('2026-12-06') },
      });
      expect(out).toMatchObject({
        deploymentId: DEP,
        committedHeadcount: 5,
        underCommitmentAfterExit: true,
        countsInHeadcount: true,
        clientHeadcount: 9,
        clientHeadcountAfterExit: 8,
        agreementHeadcount: 5,
        agreementHeadcountAfterExit: 4,
        agreement: {
          id: id(30),
          title: 'Staffing 2026',
          effectiveOn: '2026-01-01',
          expiresOn: null,
        },
      });
    });

    it('stays within the commitment while the contract keeps one above it', async () => {
      visibleFind.mockResolvedValueOnce(impactRow());
      depCount.mockResolvedValueOnce(9).mockResolvedValueOnce(6);
      const out = await service.contractImpact(OWNER, DEP);
      expect(out.agreementHeadcountAfterExit).toBe(5);
      expect(out.underCommitmentAfterExit).toBe(false);
    });

    it('is never under commitment with no committed headcount', async () => {
      visibleFind.mockResolvedValueOnce(
        impactRow({
          agreement: {
            ...impactRow().agreement,
            committedHeadcount: null,
          },
        }),
      );
      depCount.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
      const out = await service.contractImpact(OWNER, DEP);
      expect(out.committedHeadcount).toBeNull();
      expect(out.underCommitmentAfterExit).toBe(false);
    });

    it('a deployment with no contract counts nothing on the agreement side', async () => {
      visibleFind.mockResolvedValueOnce(
        impactRow({ agreementId: null, agreement: null }),
      );
      depCount.mockResolvedValueOnce(3).mockResolvedValueOnce(0);
      const out = await service.contractImpact(OWNER, DEP);
      expect(depCount).toHaveBeenNthCalledWith(2, {
        where: { id: { in: [] } },
      });
      expect(out).toMatchObject({
        agreement: null,
        agreementHeadcount: null,
        agreementHeadcountAfterExit: null,
        underCommitmentAfterExit: false,
        clientHeadcountAfterExit: 2,
      });
    });

    it.each([
      ['ended yesterday', { endsOn: dbDate('2026-12-05') }],
      ['has not started yet', { startsOn: dbDate('2026-12-07') }],
    ])(
      'someone whose active deployment %s is not in the headcount (D-22508b)',
      async (_, dates) => {
        visibleFind.mockResolvedValueOnce(impactRow(dates));
        depCount.mockResolvedValueOnce(3).mockResolvedValueOnce(5);
        const out = await service.contractImpact(OWNER, DEP);
        expect(out).toMatchObject({
          countsInHeadcount: false,
          clientHeadcountAfterExit: 3,
          agreementHeadcountAfterExit: 5,
        });
      },
    );

    it('an ON_HOLD person is not in the headcount, so leaving changes nothing', async () => {
      visibleFind.mockResolvedValueOnce(impactRow({ status: 'ON_HOLD' }));
      depCount.mockResolvedValueOnce(3).mockResolvedValueOnce(5);
      const out = await service.contractImpact(OWNER, DEP);
      expect(out).toMatchObject({
        countsInHeadcount: false,
        clientHeadcountAfterExit: 3,
        agreementHeadcountAfterExit: 5,
        underCommitmentAfterExit: false,
      });
    });
  });

  describe('settlement', () => {
    it('is a 404 outside the scope and when there is no row yet', async () => {
      visibleFind.mockResolvedValueOnce(null);
      await expect(service.settlement(MANAGER, DEP)).rejects.toThrow(
        new NotFoundException('This deployment was not found.'),
      );
      (
        prisma.deploymentSettlement as { findUnique: Mock }
      ).findUnique.mockResolvedValueOnce(null);
      await expect(service.settlement(OWNER, DEP)).rejects.toThrow(
        new NotFoundException('This deployment has no settlement yet.'),
      );
    });

    it('maps the row: month, notice shortfall left unrecovered, ISO times', async () => {
      (
        prisma.deploymentSettlement as { findUnique: Mock }
      ).findUnique.mockResolvedValueOnce(
        settlementRow({
          noticeShortDays: 3,
          dailySalaryPaise: 100000,
          noticeShortfallPaise: 250000,
          noticeGivenOn: dbDate('2026-11-20'),
          approvedAt: new Date('2026-12-06T06:00:00.000Z'),
        }),
      );
      const out = await service.settlement(OWNER, DEP);
      expect(out).toMatchObject({
        month: '2026-12',
        lastWorkingDay: '2026-12-05',
        noticeGivenOn: '2026-11-20',
        noticeShortfallUnrecoveredPaise: 50000,
        computedAt: '2026-12-06T04:00:00.000Z',
        approvedAt: '2026-12-06T06:00:00.000Z',
      });
    });

    it.each([
      ['a draft', {}, null, null],
      ['approved and not paid', { status: 'APPROVED' }, 'UNPAID', null],
      [
        'approved with nothing to pay',
        { status: 'APPROVED', netPaise: 0 },
        'NOTHING_DUE',
        null,
      ],
      [
        'paid',
        {
          status: 'APPROVED',
          disbursements: [{ paidOn: dbDate('2026-12-08') }],
        },
        'PAID',
        '2026-12-08',
      ],
    ])(
      'says what the bank did about %s (D-22508b)',
      async (_, over, paymentState, paidOn) => {
        const findUnique = (prisma.deploymentSettlement as { findUnique: Mock })
          .findUnique;
        findUnique.mockResolvedValueOnce(settlementRow(over));
        const out = await service.settlement(OWNER, DEP);
        expect(out).toMatchObject({ paymentState, paidOn });
        expect(out).not.toHaveProperty('disbursements');
        // A failed or reversed payment is not a payment.
        expect(findUnique.mock.lastCall?.[0].select.disbursements).toEqual({
          where: { status: 'PAID' },
          select: { paidOn: true },
          take: 1,
        });
      },
    );

    it('shows a deduction line without its component series (T-2507)', async () => {
      (
        prisma.deploymentSettlement as { findUnique: Mock }
      ).findUnique.mockResolvedValueOnce(
        settlementRow({
          deductionLines: [{ seriesId: 'pf', name: 'PF', amountPaise: 1 }],
        }),
      );
      const out = await service.settlement(ACCOUNTS, DEP);
      expect(out.deductionLines).toStrictEqual([
        { name: 'PF', amountPaise: 1 },
      ]);
    });

    it('keeps no notice and no approval as null', async () => {
      (
        prisma.deploymentSettlement as { findUnique: Mock }
      ).findUnique.mockResolvedValueOnce(settlementRow());
      const out = await service.settlement(OWNER, DEP);
      expect(out.noticeGivenOn).toBeNull();
      expect(out.approvedAt).toBeNull();
      expect(out.noticeShortfallUnrecoveredPaise).toBe(0);
    });
  });

  describe('calculate', () => {
    it('is a 404 outside the scope', async () => {
      visibleFind.mockResolvedValueOnce(null);
      await expect(service.calculate(MANAGER, DEP)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('refuses a deployment that has not ended or has no end day', async () => {
      const refusal = new ConflictException('The deployment has not ended.');
      visibleFind.mockResolvedValueOnce({
        id: DEP,
        userId: USER,
        clientId: CLIENT,
        status: 'ACTIVE',
        endsOn: null,
      });
      await expect(service.calculate(OWNER, DEP)).rejects.toThrow(refusal);
      visibleFind.mockResolvedValueOnce({
        id: DEP,
        userId: USER,
        clientId: CLIENT,
        status: 'ENDED',
        endsOn: null,
      });
      await expect(service.calculate(OWNER, DEP)).rejects.toThrow(refusal);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses an archived client through the client lock', async () => {
      vi.mocked(lockClient).mockRejectedValueOnce(
        new NotFoundException('This client was not found.'),
      );
      await expect(service.calculate(OWNER, DEP)).rejects.toThrow(
        'This client was not found.',
      );
      expect(tx.deploymentSettlement.upsert).not.toHaveBeenCalled();
    });

    it('refuses a deployment that ended in a transfer', async () => {
      tx.employeeDeploymentEvent.count.mockResolvedValueOnce(0);
      await expect(service.calculate(OWNER, DEP)).rejects.toThrow(
        new ConflictException(
          'This deployment ended in a transfer, not an exit. A settlement is drafted when the person exits.',
        ),
      );
      expect(tx.employeeDeploymentEvent.count).toHaveBeenCalledWith({
        where: { deploymentId: DEP, kind: 'EXIT' },
      });
    });

    it('never changes an approved settlement', async () => {
      tx.deploymentSettlement.findUnique.mockResolvedValueOnce({
        status: 'APPROVED',
      });
      await expect(service.calculate(OWNER, DEP)).rejects.toThrow(
        new ConflictException('An approved settlement cannot be changed.'),
      );
      expect(tx.deploymentSettlement.upsert).not.toHaveBeenCalled();
    });

    it('is a 409 with the draft note when no draft can be made (weekly pay, no salary)', async () => {
      tx.user.findUniqueOrThrow.mockResolvedValueOnce({
        paymentFrequency: 'WEEKLY',
        salaryPaise: 1,
      });
      await expect(service.calculate(OWNER, DEP)).rejects.toThrow(
        new ConflictException('Weekly-paid people have no settlement draft.'),
      );
      expect(events()).toEqual([]);
    });

    it('rebuilds the draft for the end day and logs SETTLEMENT_RECALCULATED on it', async () => {
      const out = await service.calculate(OWNER, DEP);
      expect(tx.deploymentSettlement.upsert.mock.calls[0][0].where).toEqual({
        deploymentId: DEP,
      });
      expect(events()).toEqual([
        {
          deploymentId: DEP,
          kind: 'SETTLEMENT_RECALCULATED',
          effectiveOn: dbDate('2026-12-05'),
          reason: null,
          relatedDeploymentId: null,
          createdById: OWNER.id,
        },
      ]);
      expect(out.month).toBe('2026-12');
    });
  });

  describe('approve', () => {
    const draft = (over: Record<string, unknown> = {}) => ({
      status: 'DRAFT',
      month: dbDate('2026-12-01'),
      coveredByPayslip: false,
      // What the same rules work out now (the mocked `amounts()` and days).
      monthlySalaryPaise: 3000000,
      workedDays: 23,
      workingDays: 23,
      salaryDuePaise: 521739,
      unpaidLeaveHalfDays: 0,
      unpaidLeavePaise: 0,
      earningsPaise: 0,
      incentivesPaise: 0,
      deductionsPaise: 0,
      tdsPaise: 0,
      noticeShortfallPaise: 0,
      netPaise: 521739,
      incentiveIds: [],
      ...over,
    });
    const OUTDATED =
      'The figures changed since this settlement was calculated. Recalculate this settlement first.';

    it('is a 404 outside the scope and before a lock', async () => {
      visibleFind.mockResolvedValueOnce(null);
      await expect(service.approve(MANAGER, DEP)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('an archived client stops the approval at the client lock', async () => {
      vi.mocked(lockClient).mockRejectedValueOnce(
        new NotFoundException('This client was not found.'),
      );
      await expect(service.approve(OWNER, DEP)).rejects.toThrow(
        'This client was not found.',
      );
      expect(tx.deploymentSettlement.updateMany).not.toHaveBeenCalled();
    });

    it('approves a draft once, stamping who and when, with an event', async () => {
      tx.deploymentSettlement.findUnique.mockResolvedValueOnce(draft());
      const out = await service.approve(ACCOUNTS, DEP);
      expect(tx.payslip.count).toHaveBeenCalledWith({
        where: {
          userId: USER,
          month: dbDate('2026-12-01'),
          weekStart: null,
          archivedAt: null,
        },
      });
      expect(tx.deploymentSettlement.updateMany).toHaveBeenCalledWith({
        where: { deploymentId: DEP, status: 'DRAFT' },
        data: {
          status: 'APPROVED',
          approvedAt: new Date('2026-12-06T04:00:00.000Z'),
          approvedById: ACCOUNTS.id,
        },
      });
      expect(events()).toEqual([
        {
          deploymentId: DEP,
          kind: 'SETTLEMENT_APPROVED',
          effectiveOn: dbDate('2026-12-06'),
          reason: null,
          relatedDeploymentId: null,
          createdById: ACCOUNTS.id,
        },
      ]);
      expect(out.id).toBe(id(60));
    });

    it('approves a covered draft while the payslip still covers it, and refuses it once that payslip is void (T-2507)', async () => {
      tx.deploymentSettlement.findUnique.mockResolvedValue(
        draft({ coveredByPayslip: true }),
      );
      tx.payslip.count.mockResolvedValueOnce(1);
      await expect(service.approve(OWNER, DEP)).resolves.toBeDefined();
      tx.payslip.count.mockResolvedValueOnce(0);
      await expect(service.approve(OWNER, DEP)).rejects.toThrow(OUTDATED);
    });

    it.each([
      ['no overtime', { earningsPaise: 100, netPaise: 521639 }],
      ['a deduction taken twice', { deductionsPaise: 20000, netPaise: 501739 }],
      ['another TDS', { tdsPaise: 500, netPaise: 521239 }],
      ['unpaid leave the policy pays', { unpaidLeavePaise: 9, netPaise: 1 }],
      ['another salary', { monthlySalaryPaise: 2900000 }],
    ])(
      'refuses a draft that was worked out with %s and writes nothing (T-2507)',
      async (_, over) => {
        tx.deploymentSettlement.findUnique.mockResolvedValue(draft(over));
        await expect(service.approve(OWNER, DEP)).rejects.toThrow(
          new ConflictException(OUTDATED),
        );
        expect(tx.deploymentSettlement.upsert).not.toHaveBeenCalled();
        expect(tx.deploymentSettlement.updateMany).not.toHaveBeenCalled();
      },
    );

    it('refuses a draft when the person has no monthly salary any more (T-2507)', async () => {
      tx.deploymentSettlement.findUnique.mockResolvedValue(draft());
      tx.user.findUniqueOrThrow.mockResolvedValue({
        id: USER,
        paymentFrequency: 'WEEKLY',
        salaryPaise: 3000000,
      });
      await expect(service.approve(OWNER, DEP)).rejects.toThrow(OUTDATED);
    });

    it('locks the person, then refuses a draft that pays days another approved settlement paid (T-2507)', async () => {
      visibleFind.mockResolvedValue({
        id: DEP,
        userId: USER,
        clientId: CLIENT,
        status: 'ENDED',
        endsOn: dbDate('2026-12-20'),
      });
      tx.deploymentSettlement.findUnique.mockResolvedValue(
        draft({ workedDays: 17 }),
      );
      tx.deploymentSettlement.findMany.mockResolvedValue([settledRow()]);
      vi.mocked(workingDaysIn).mockReturnValue(8);
      await expect(service.approve(OWNER, DEP)).rejects.toThrow(
        new ConflictException(OUTDATED),
      );
      expect(queryRaw.mock.calls[0]).toEqual([
        // Not FOR UPDATE: that waits for the key-share lock of an approver's foreign key and deadlocks with a run.
        expect.arrayContaining([
          expect.stringContaining('FROM "users"'),
          expect.stringContaining('FOR NO KEY UPDATE'),
        ]),
        USER,
      ]);
      // The days after the settled ones only.
      expect(workingDaysIn).toHaveBeenLastCalledWith(
        '2026-12-11',
        '2026-12-20',
        { rules: 'x' },
      );
      expect(tx.deploymentSettlement.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: { in: [USER] },
            month: { gte: dbDate('2026-04-01'), lt: dbDate('2027-04-01') },
            status: 'APPROVED',
            deploymentId: { not: DEP },
          },
        }),
      );
      expect(tx.deploymentSettlement.updateMany).not.toHaveBeenCalled();
    });

    it.each([
      ['the days left after an earlier exit', '2026-12-02', 8],
      ['no days, after a later exit paid them all', '2026-12-20', 0],
    ])('approves a draft with %s (T-2507)', async (_, last, own) => {
      tx.deploymentSettlement.findUnique.mockResolvedValue(
        draft({ workedDays: own, workingDays: 8 }),
      );
      tx.deploymentSettlement.findMany.mockResolvedValue([
        settledRow({ lastWorkingDay: dbDate(last) }),
      ]);
      vi.mocked(workingDaysIn).mockReturnValue(8);
      await service.approve(OWNER, DEP);
      expect(tx.deploymentSettlement.updateMany).toHaveBeenCalledTimes(1);
    });

    it('refuses when a payslip now pays the month', async () => {
      tx.deploymentSettlement.findUnique.mockResolvedValueOnce(draft());
      tx.payslip.count.mockResolvedValueOnce(1);
      await expect(service.approve(OWNER, DEP)).rejects.toThrow(
        new ConflictException(
          'A payslip now pays this month. Recalculate the settlement first.',
        ),
      );
      expect(tx.deploymentSettlement.updateMany).not.toHaveBeenCalled();
    });

    it('refuses when the approved incentives changed, in any order the same set is equal', async () => {
      tx.deploymentSettlement.findUnique.mockResolvedValueOnce(
        draft({ incentiveIds: ['i1', 'i2'] }),
      );
      vi.mocked(payableIncentives).mockResolvedValue(
        new Map([[USER, { ids: ['i1'], totalPaise: 100 }]]) as never,
      );
      await expect(service.approve(OWNER, DEP)).rejects.toThrow(
        new ConflictException(
          'The approved incentives changed. Recalculate the settlement first.',
        ),
      );
      expect(tx.deploymentSettlement.updateMany).not.toHaveBeenCalled();

      tx.deploymentSettlement.findUnique.mockResolvedValueOnce(
        draft({ incentiveIds: ['i2', 'i1'] }),
      );
      vi.mocked(payableIncentives).mockResolvedValue(
        new Map([[USER, { ids: ['i1', 'i2'], totalPaise: 100 }]]) as never,
      );
      tx.incentive.updateMany.mockResolvedValueOnce({ count: 2 });
      await expect(service.approve(OWNER, DEP)).resolves.toBeDefined();
    });

    it('refuses when new incentives are owed that the draft did not count', async () => {
      tx.deploymentSettlement.findUnique.mockResolvedValueOnce(draft());
      vi.mocked(payableIncentives).mockResolvedValue(
        new Map([[USER, { ids: ['i9'], totalPaise: 100 }]]) as never,
      );
      await expect(service.approve(OWNER, DEP)).rejects.toThrow(
        'The approved incentives changed.',
      );
    });

    it('pays the counted incentives by hand with one PAID event each', async () => {
      tx.deploymentSettlement.findUnique.mockResolvedValueOnce(
        draft({ incentiveIds: ['i1', 'i2'] }),
      );
      vi.mocked(payableIncentives).mockResolvedValue(
        new Map([[USER, { ids: ['i1', 'i2'], totalPaise: 300 }]]) as never,
      );
      tx.incentive.updateMany.mockResolvedValueOnce({ count: 2 });
      await service.approve(OWNER, DEP);
      expect(payableIncentives).toHaveBeenCalledWith(
        tx,
        [USER],
        new Date('2026-12-06T04:00:00.000Z'),
      );
      expect(tx.incentive.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['i1', 'i2'] }, status: 'APPROVED' },
        data: {
          status: 'PAID',
          paidVia: 'DIRECT',
          paidOn: dbDate('2026-12-06'),
          method: 'OTHER',
          reference: 'Final settlement',
          paidById: OWNER.id,
        },
      });
      expect(tx.incentiveEvent.createMany).toHaveBeenCalledWith({
        data: ['i1', 'i2'].map((incentiveId) => ({
          incentiveId,
          kind: 'PAID',
          fromStatus: 'APPROVED',
          toStatus: 'PAID',
          note: 'Paid in the final settlement.',
          byId: OWNER.id,
        })),
      });
    });

    it('rolls back (409) when only some incentives could be paid', async () => {
      tx.deploymentSettlement.findUnique.mockResolvedValueOnce(
        draft({ incentiveIds: ['i1', 'i2'] }),
      );
      vi.mocked(payableIncentives).mockResolvedValue(
        new Map([[USER, { ids: ['i1', 'i2'], totalPaise: 300 }]]) as never,
      );
      tx.incentive.updateMany.mockResolvedValueOnce({ count: 1 });
      await expect(service.approve(OWNER, DEP)).rejects.toThrow(
        'The approved incentives changed.',
      );
      expect(tx.incentiveEvent.createMany).not.toHaveBeenCalled();
      expect(tx.deploymentSettlement.updateMany).not.toHaveBeenCalled();
    });

    it('pays nothing and writes no incentive rows when none were counted', async () => {
      tx.deploymentSettlement.findUnique.mockResolvedValueOnce(draft());
      await service.approve(OWNER, DEP);
      expect(tx.incentive.updateMany).not.toHaveBeenCalled();
      expect(tx.incentiveEvent.createMany).not.toHaveBeenCalled();
    });

    it('is a 404 when there is no settlement row at all', async () => {
      tx.deploymentSettlement.findUnique.mockResolvedValueOnce(null);
      tx.deploymentSettlement.updateMany.mockResolvedValueOnce({ count: 0 });
      tx.deploymentSettlement.count.mockResolvedValueOnce(0);
      await expect(service.approve(OWNER, DEP)).rejects.toThrow(
        new NotFoundException('This deployment has no settlement yet.'),
      );
      expect(events()).toEqual([]);
    });

    it('is a 409 when the settlement is already approved, with nothing paid again', async () => {
      tx.deploymentSettlement.findUnique.mockResolvedValueOnce(
        draft({ status: 'APPROVED' }),
      );
      tx.deploymentSettlement.updateMany.mockResolvedValueOnce({ count: 0 });
      tx.deploymentSettlement.count.mockResolvedValueOnce(1);
      await expect(service.approve(OWNER, DEP)).rejects.toThrow(
        new ConflictException('An approved settlement cannot be changed.'),
      );
      expect(payableIncentives).not.toHaveBeenCalled();
      expect(tx.payslip.count).not.toHaveBeenCalled();
    });
  });

  describe('settlement draft (through exit and calculate)', () => {
    const exitDto = { lastWorkingDay: '2026-12-15', reason: 'Resigned' };
    const run = () => service.calculate(OWNER, DEP);

    beforeEach(() => {
      visibleFind.mockResolvedValue({
        id: DEP,
        userId: USER,
        clientId: CLIENT,
        status: 'ENDED',
        endsOn: dbDate('2026-12-15'),
      });
      vi.setSystemTime(new Date('2026-12-20T04:00:00.000Z'));
    });

    it('weekly-paid people and people with no salary get a note and no row', async () => {
      for (const [person, note] of [
        [
          { paymentFrequency: 'WEEKLY', salaryPaise: 3000000 },
          'Weekly-paid people have no settlement draft.',
        ],
        [
          { paymentFrequency: 'MONTHLY', salaryPaise: 0 },
          'No salary is set, so no settlement draft was made.',
        ],
        [
          { paymentFrequency: 'MONTHLY', salaryPaise: null },
          'No salary is set, so no settlement draft was made.',
        ],
      ] as const) {
        tx.user.findUniqueOrThrow.mockResolvedValueOnce(person);
        await expect(run()).rejects.toThrow(note);
      }
      expect(tx.leaveRequest.findMany).not.toHaveBeenCalled();
      expect(tx.deploymentSettlement.upsert).not.toHaveBeenCalled();
    });

    it('works the month from its first day for someone who joined before it', async () => {
      await run();
      expect(leavePolicy.rules).toHaveBeenCalledWith(
        AGENCY,
        '2026-12-01',
        '2026-12-31',
        // The whole person, so their weekly offs resolve by employee, group and department (T-2331a).
        expect.objectContaining({
          id: expect.any(String) as string,
          department: 'Ops',
        }),
        tx,
      );
      expect(workingDaysIn).toHaveBeenNthCalledWith(
        1,
        '2026-12-01',
        '2026-12-31',
        { rules: 'x' },
      );
      expect(workingDaysIn).toHaveBeenNthCalledWith(
        2,
        '2026-12-01',
        '2026-12-15',
        { rules: 'x' },
      );
    });

    it.each([
      ['an earlier exit', '2026-12-10', 8, 2],
      ['a later exit', '2026-12-20', 0, 2],
    ])(
      'pays only the days and leave that %s in the month left (T-2507)',
      async (_, last, days, half) => {
        tx.deploymentSettlement.findMany.mockResolvedValue([
          settledRow({ lastWorkingDay: dbDate(last), unpaidLeaveHalfDays: 2 }),
        ]);
        vi.mocked(workingDaysIn).mockReturnValueOnce(26).mockReturnValueOnce(8);
        vi.mocked(unpaidHalfDaysIn).mockReturnValueOnce(4);
        await run();
        expect(vi.mocked(settlementAmounts).mock.calls[0][0]).toMatchObject({
          workedDays: days,
          workingDays: 26,
          unpaidHalfDays: half,
          settled: { days: 9, salaryPaise: 900_000, leaveHalfDays: 2 },
        });
      },
    );

    it('counts from the day the person joined again after a settled exit, and still nets its leave (T-2507)', async () => {
      tx.user.findUniqueOrThrow.mockResolvedValue({
        id: USER,
        role: 'RECRUITER',
        department: 'Ops',
        employeeType: 'FULL_TIME',
        salaryPaise: 3000000,
        paymentFrequency: 'MONTHLY',
        joiningDate: dbDate('2026-12-13'),
        noticePeriodDays: 30,
        taxRegime: 'NEW',
      });
      tx.deploymentSettlement.findMany.mockResolvedValue([settledRow()]);
      await run();
      expect(workingDaysIn).toHaveBeenNthCalledWith(
        2,
        '2026-12-13',
        '2026-12-15',
        { rules: 'x' },
      );
      expect(unpaidHalfDaysIn).toHaveBeenCalledWith(
        [],
        '2026-12-01',
        '2026-12-15',
        { rules: 'x' },
      );
    });

    it("counts what the year's settlements took against the yearly ceilings, by series or by an old line's name (T-2507)", async () => {
      tx.deductionComponent.findMany.mockResolvedValueOnce([
        {
          id: 'v2',
          seriesId: 'pt',
          effectiveFrom: dbDate('2026-01-01'),
          name: 'Deepa PT',
          kind: 'FLAT_PAISE',
          value: 20_000,
          capPaise: null,
          yearlyCapPaise: 250_000,
          appliesToRoles: [],
          appliesToEmployeeTypes: [],
          appliesToDepartments: [],
          active: true,
        },
      ]);
      tx.payslipDeduction.groupBy.mockResolvedValueOnce([
        { componentId: 'v2', _sum: { amountPaise: 60_000 } },
      ]);
      tx.deploymentSettlement.findMany.mockResolvedValue([
        settledRow({
          month: dbDate('2026-09-01'),
          lastWorkingDay: dbDate('2026-09-10'),
          deductionLines: [{ name: 'Deepa PT', amountPaise: 20_000 }],
        }),
        settledRow({
          id: 's2',
          deductionLines: [
            { seriesId: 'pt', name: 'Old name', amountPaise: 20_000 },
          ],
        }),
      ]);
      await run();
      const input = vi.mocked(settlementAmounts).mock.calls[0][0];
      expect(input.paidThisYear).toEqual(new Map([['pt', 100_000]]));
      expect(input.settled.taken).toEqual(new Map([['pt', 20_000]]));
    });

    it('takes unpaid leave and overtime by the cycle policy, and overtime from the day after a settled one (T-2507)', async () => {
      tx.payrollCyclePolicy.findMany.mockResolvedValue([
        {
          version: 1,
          scopeKind: 'AGENCY',
          scopeValue: '',
          effectiveFrom: dbDate('2026-01-01'),
          cycleStartDay: 1,
          overtimeMultiplierBp: 15_000,
          overtimeStandardMinutes: 480,
          unpaidLeaveDeducts: false,
        },
      ]);
      const day = (on: string, hours: number) => ({
        userId: USER,
        day: dbDate(on),
        checkInAt: new Date(`${on}T04:00:00.000Z`),
        checkOutAt: new Date(
          Date.parse(`${on}T04:00:00.000Z`) + hours * 3_600_000,
        ),
        breaks: [],
      });
      tx.attendanceDay.findMany.mockResolvedValue([
        day('2026-12-11', 10),
        day('2026-12-12', 7),
      ]);
      tx.deploymentSettlement.findMany.mockResolvedValue([settledRow()]);
      await run();
      expect(tx.attendanceDay.findMany.mock.calls[0][0].where).toMatchObject({
        userId: { in: [USER] },
        day: { gte: dbDate('2026-12-11'), lte: dbDate('2026-12-15') },
      });
      expect(vi.mocked(settlementAmounts).mock.calls[0][0]).toMatchObject({
        unpaidLeaveDeducts: false,
        // 3,000,000 x 120 minutes x 1.5 / (23 days x 480 minutes)
        overtimePaise: 48_913,
      });
    });

    it('locks the person without their key before it drafts (T-2507)', async () => {
      await run();
      expect(queryRaw).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.stringContaining('FROM "users"'),
          expect.stringContaining('FOR NO KEY UPDATE'),
        ]),
        USER,
      );
    });

    it('reads no attendance and pays no overtime when nothing sets a multiplier (T-2507)', async () => {
      await run();
      expect(tx.attendanceDay.findMany).not.toHaveBeenCalled();
      expect(vi.mocked(settlementAmounts).mock.calls[0][0].overtimePaise).toBe(
        0,
      );
    });

    it.each([
      ['the day after the last cycle ended', false, null, '2026-11-26'],
      ['the 1st when last month was settled', true, null, '2026-12-01'],
      [
        'the day after the last day the last payslip read',
        false,
        '2026-11-20',
        '2026-11-21',
      ],
    ])(
      'reads unpaid leave from %s (T-2507)',
      async (_, settled, read, from) => {
        tx.payrollCyclePolicy.findMany.mockResolvedValue([
          {
            version: 1,
            scopeKind: 'AGENCY',
            scopeValue: '',
            effectiveFrom: dbDate('2026-01-01'),
            cycleStartDay: 26,
          },
        ]);
        tx.deploymentSettlement.findMany.mockResolvedValue(
          settled
            ? [
                settledRow({
                  month: dbDate('2026-11-01'),
                  lastWorkingDay: dbDate('2026-11-28'),
                }),
              ]
            : [],
        );
        tx.payslip.findFirst.mockResolvedValue(
          read && { readThrough: dbDate(read) },
        );
        await run();
        expect(unpaidHalfDaysIn).toHaveBeenCalledWith([], from, '2026-12-15', {
          rules: 'x',
        });
        // Salary is still the days of the calendar month.
        expect(workingDaysIn).toHaveBeenNthCalledWith(
          2,
          '2026-12-01',
          '2026-12-15',
          { rules: 'x' },
        );
      },
    );

    it('starts counting at the joining day when the person joined mid-month', async () => {
      tx.user.findUniqueOrThrow.mockResolvedValueOnce({
        role: 'RECRUITER',
        department: null,
        employeeType: 'FULL_TIME',
        salaryPaise: 3000000,
        paymentFrequency: 'MONTHLY',
        joiningDate: dbDate('2026-12-10'),
        noticePeriodDays: 30,
        taxRegime: 'NEW',
      });
      await run();
      expect(workingDaysIn).toHaveBeenNthCalledWith(
        2,
        '2026-12-10',
        '2026-12-15',
        { rules: 'x' },
      );
      expect(tx.leaveRequest.findMany.mock.calls[0][0].where).toMatchObject({
        endDate: { gte: dbDate('2026-12-10') },
      });
    });

    it('counts no worked days (and skips the count) for someone who joined after the last day', async () => {
      tx.user.findUniqueOrThrow.mockResolvedValueOnce({
        role: 'RECRUITER',
        department: null,
        employeeType: 'FULL_TIME',
        salaryPaise: 3000000,
        paymentFrequency: 'MONTHLY',
        joiningDate: dbDate('2026-12-20'),
        noticePeriodDays: 30,
        taxRegime: 'NEW',
      });
      await run();
      expect(workingDaysIn).toHaveBeenCalledTimes(1);
      expect(vi.mocked(settlementAmounts).mock.calls[0][0].workedDays).toBe(0);
    });

    it('treats a person with no joining date as having worked from the month start', async () => {
      tx.user.findUniqueOrThrow.mockResolvedValueOnce({
        role: 'RECRUITER',
        department: null,
        employeeType: 'FULL_TIME',
        salaryPaise: 3000000,
        paymentFrequency: 'MONTHLY',
        joiningDate: null,
        noticePeriodDays: 30,
        taxRegime: 'NEW',
      });
      await run();
      expect(workingDaysIn).toHaveBeenNthCalledWith(
        2,
        '2026-12-01',
        '2026-12-15',
        { rules: 'x' },
      );
    });

    it('asks for approved unpaid leave overlapping the period, at most 62 rows, and passes dates as strings', async () => {
      tx.leaveRequest.findMany.mockResolvedValueOnce([
        {
          userId: USER,
          startDate: dbDate('2026-12-03'),
          endDate: dbDate('2026-12-04'),
          startHalf: false,
          endHalf: false,
          halfDays: 4,
        },
      ]);
      vi.mocked(unpaidHalfDaysIn).mockReturnValueOnce(4);
      await run();
      expect(tx.leaveRequest.findMany).toHaveBeenCalledWith({
        where: {
          userId: { in: [USER] },
          status: 'APPROVED',
          leaveType: { paid: false },
          startDate: { lte: dbDate('2026-12-15') },
          endDate: { gte: dbDate('2026-12-01') },
        },
        select: {
          userId: true,
          startDate: true,
          endDate: true,
          startHalf: true,
          endHalf: true,
          halfDays: true,
        },
        take: 62,
      });
      expect(unpaidHalfDaysIn).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            startDate: '2026-12-03',
            endDate: '2026-12-04',
          }),
        ],
        '2026-12-01',
        '2026-12-15',
        { rules: 'x' },
      );
      expect(vi.mocked(settlementAmounts).mock.calls[0][0].unpaidHalfDays).toBe(
        4,
      );
    });

    it('when a payslip already covers the month, unpaid leave is zeroed in the row', async () => {
      tx.payslip.count.mockResolvedValueOnce(1);
      vi.mocked(unpaidHalfDaysIn).mockReturnValueOnce(6);
      await run();
      expect(vi.mocked(settlementAmounts).mock.calls[0][0]).toMatchObject({
        coveredByPayslip: true,
        unpaidHalfDays: 6,
      });
      const data = tx.deploymentSettlement.upsert.mock.calls[0][0].create;
      expect(data).toMatchObject({
        coveredByPayslip: true,
        unpaidLeaveHalfDays: 0,
      });
      expect(tx.payslip.count).toHaveBeenCalledWith({
        where: {
          userId: USER,
          month: dbDate('2026-12-01'),
          weekStart: null,
          archivedAt: null,
        },
      });
    });

    it('reads agency components with the agency and archive filter, bounded', async () => {
      await run();
      const args = tx.deductionComponent.findMany.mock.calls[0][0];
      expect(args.where).toEqual({ agencyId: AGENCY, archivedAt: null });
      expect(args.take).toBeGreaterThan(0);
      const earningArgs = tx.earningComponent.findMany.mock.calls[0][0];
      expect(earningArgs.where).toEqual({
        agencyId: AGENCY,
        archivedAt: null,
      });
      expect(earningArgs.take).toBeGreaterThan(0);
      expect(tx.deductionOverride.findMany.mock.calls[0][0].where).toEqual({
        archivedAt: null,
        userId: USER,
      });
    });

    it('prices the earning version in force for the exit month, and skips one switched off', async () => {
      const earning = (
        id: string,
        seriesId: string,
        from: string,
        over: Record<string, unknown> = {},
      ) => ({
        id,
        seriesId,
        effectiveFrom: dbDate(from),
        name: `Allowance ${seriesId}`,
        kind: 'FLAT_PAISE',
        value: 1000,
        capPaise: null,
        active: true,
        ...over,
      });
      tx.earningComponent.findMany.mockResolvedValueOnce([
        earning('a1', 'A', '2026-01-01'),
        earning('a2', 'A', '2026-12-01', { value: 2000 }),
        earning('a3', 'A', '2027-01-01', { value: 3000 }),
        earning('b1', 'B', '2026-01-01'),
        earning('b2', 'B', '2026-11-01', { active: false }),
        earning('c1', 'C', '2027-01-01'),
      ]);
      await run();
      const passed = vi
        .mocked(settlementAmounts)
        .mock.calls.at(-1)?.[0].earningComponents;
      expect(passed?.map((c) => [c.id, c.value])).toEqual([['a2', 2000]]);
    });

    it('sums the year-to-date deduction of a yearly-capped series, and skips the query with none', async () => {
      await run();
      expect(tx.payslipDeduction.groupBy).not.toHaveBeenCalled();
      tx.deductionComponent.findMany.mockResolvedValueOnce([
        {
          id: 'v1',
          seriesId: 'S1',
          effectiveFrom: dbDate('2026-04-01'),
          name: 'PF',
          kind: 'PERCENT_OF_SALARY',
          value: 1200,
          capPaise: null,
          yearlyCapPaise: 500000,
          appliesToRoles: [],
          appliesToEmployeeTypes: [],
          appliesToDepartments: [],
          active: true,
        },
      ]);
      tx.payslipDeduction.groupBy.mockResolvedValueOnce([
        { componentId: 'v1', _sum: { amountPaise: 150000 } },
        { componentId: null, _sum: { amountPaise: 999 } },
        { componentId: 'v-unknown', _sum: { amountPaise: 999 } },
      ]);
      await run();
      const groupBy = tx.payslipDeduction.groupBy.mock.calls[0][0];
      expect(groupBy.where.componentId).toEqual({ in: ['v1'] });
      // Financial year 2026-27 runs from April 2026.
      expect(groupBy.where.payslip.month).toEqual({
        gte: dbDate('2026-04-01'),
        lt: dbDate('2027-04-01'),
      });
      expect(
        vi.mocked(settlementAmounts).mock.calls.at(-1)?.[0].paidThisYear,
      ).toEqual(new Map([['S1', 150000]]));
    });

    it('passes no tax block when the agency has no config for the regime', async () => {
      await run();
      expect(tx.taxRegimeConfig.findFirst.mock.calls[0][0].where).toEqual({
        agencyId: AGENCY,
        regime: 'NEW',
      });
      expect(vi.mocked(settlementAmounts).mock.calls[0][0].tax).toBeNull();
      expect(tx.payslip.aggregate).not.toHaveBeenCalled();
    });

    it('passes the tax block with year-to-date income and TDS when a config exists', async () => {
      const rule = {
        standardDeductionPaise: 7500000,
        rebateLimitPaise: 1,
        rebateMaxPaise: 1,
        cessBasisPoints: 400,
        slabs: [],
      };
      tx.taxRegimeConfig.findFirst.mockResolvedValueOnce(rule);
      tx.payslip.aggregate.mockResolvedValueOnce({
        _sum: {
          grossPaise: 1000000,
          earningsPaise: 200000,
          unpaidLeavePaise: 50000,
          tdsPaise: 30000,
        },
      });
      await run();
      expect(tx.payslip.aggregate.mock.calls[0][0].where).toEqual({
        userId: USER,
        archivedAt: null,
        month: { gte: dbDate('2026-04-01'), lt: dbDate('2027-01-01') },
      });
      expect(vi.mocked(settlementAmounts).mock.calls[0][0].tax).toEqual({
        rule,
        paidThisYearPaise: 1150000,
        tdsThisYearPaise: 30000,
      });
    });

    it("adds an earlier settlement's income and TDS to the year (T-2507)", async () => {
      tx.taxRegimeConfig.findFirst.mockResolvedValueOnce({ slabs: [] });
      tx.deploymentSettlement.findMany.mockResolvedValue([
        settledRow({
          month: dbDate('2026-09-01'),
          salaryDuePaise: 900000,
          earningsPaise: 50000,
          incentivesPaise: 30000,
          unpaidLeavePaise: 20000,
          tdsPaise: -4000,
        }),
      ]);
      await run();
      expect(vi.mocked(settlementAmounts).mock.calls[0][0].tax).toMatchObject({
        paidThisYearPaise: 960000,
        tdsThisYearPaise: -4000,
      });
    });

    it('treats null payslip sums as zero', async () => {
      tx.taxRegimeConfig.findFirst.mockResolvedValueOnce({ slabs: [] });
      tx.payslip.aggregate.mockResolvedValueOnce({
        _sum: {
          grossPaise: null,
          earningsPaise: null,
          unpaidLeavePaise: null,
          tdsPaise: null,
        },
      });
      await run();
      expect(vi.mocked(settlementAmounts).mock.calls[0][0].tax).toMatchObject({
        paidThisYearPaise: 0,
        tdsThisYearPaise: 0,
      });
    });

    it('stores the regime only when TDS is non zero', async () => {
      await run();
      expect(
        tx.deploymentSettlement.upsert.mock.calls[0][0].create.tdsRegime,
      ).toBeNull();
      vi.mocked(settlementAmounts).mockReturnValueOnce(
        amounts({ tdsPaise: 12000 }) as never,
      );
      await run();
      expect(
        tx.deploymentSettlement.upsert.mock.calls[1][0].create.tdsRegime,
      ).toBe('NEW');
    });

    it('stores the draft with the computed amounts, incentive ids and the notice day', async () => {
      vi.mocked(payableIncentives).mockResolvedValueOnce(
        new Map([[USER, { ids: ['i1'], totalPaise: 70000 }]]) as never,
      );
      tx.employeeDeployment.findUniqueOrThrow.mockResolvedValueOnce({
        noticeGivenOn: dbDate('2026-11-20'),
      });
      await run();
      expect(vi.mocked(settlementAmounts).mock.calls[0][0]).toMatchObject({
        monthlySalaryPaise: 3000000,
        incentivesPaise: 70000,
        noticePeriodDays: 30,
        noticeGivenOn: '2026-11-20',
        lastWorkingDay: '2026-12-15',
      });
      const args = tx.deploymentSettlement.upsert.mock.calls[0][0];
      expect(args.where).toEqual({ deploymentId: DEP });
      expect(args.create).toMatchObject({
        userId: USER,
        deploymentId: DEP,
        createdById: OWNER.id,
        lastWorkingDay: dbDate('2026-12-15'),
        month: dbDate('2026-12-01'),
        monthlySalaryPaise: 3000000,
        incentiveIds: ['i1'],
        noticeGivenOn: dbDate('2026-11-20'),
        salaryDuePaise: 521739,
        netPaise: 521739,
      });
      expect(args.update).not.toHaveProperty('createdById');
      expect(args.update.netPaise).toBe(521739);
    });

    it('exits through the same draft (exit month is the last working day month)', async () => {
      tx.employeeDeployment.update.mockResolvedValue(
        deploymentRow({ status: 'ENDED', endsOn: dbDate('2026-12-15') }),
      );
      vi.setSystemTime(new Date('2026-12-20T04:00:00.000Z'));
      await service.exit(OWNER, DEP, exitDto);
      expect(
        tx.deploymentSettlement.upsert.mock.calls[0][0].create.month,
      ).toEqual(dbDate('2026-12-01'));
    });
  });
});
