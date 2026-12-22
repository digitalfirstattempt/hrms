import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  DEFAULT_CYCLE_START_DAY,
  OVERTIME_STANDARD_MINUTES_DEFAULT,
  PAYROLL_CYCLE_VERSIONS_MAX,
  type Role,
} from '@fa/shared';
import { inAgency } from '../common/agency.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { CreatePayrollCyclePolicyDto } from './dto/create-payroll-cycle-policy.dto.js';
import { PayrollCyclePolicyService } from './payroll-cycle-policy.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const PERSON = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

const as = (role: Role = 'BOSS') => ({ id: ME, role, agencyId: AGENCY });

const NOW = new Date('2026-12-06T06:00:00Z');

function setup() {
  const policy = {
    findMany: vi.fn(),
    count: vi.fn(),
    aggregate: vi.fn(),
    create: vi.fn(),
  };
  const tx = {
    payrollCyclePolicy: policy,
    user: { findFirst: vi.fn() },
    $queryRaw: vi.fn(),
  };
  const prisma = {
    payrollCyclePolicy: policy,
    user: tx.user,
    payslip: { findFirst: vi.fn().mockResolvedValue(null) },
    deploymentSettlement: { findMany: vi.fn().mockResolvedValue([]) },
    $transaction: vi.fn(),
  };
  const service = new PayrollCyclePolicyService(
    prisma as unknown as PrismaService,
  );
  return { service, prisma, tx, policy };
}

const page = (over: Partial<PaginationQuery> = {}) =>
  Object.assign(new PaginationQuery(), { page: 1, pageSize: 20, ...over });

const row = (over: Record<string, unknown> = {}) => ({
  id: 'p1',
  version: 1,
  scopeKind: 'AGENCY',
  scopeValue: '',
  scopeLabel: null,
  scopeUser: null,
  effectiveFrom: new Date('2026-12-01T00:00:00Z'),
  cycleStartDay: 26,
  overtimeMultiplierBp: null,
  overtimeStandardMinutes: 480,
  unpaidLeaveDeducts: true,
  reason: 'New cycle',
  createdAt: new Date('2026-11-20T10:00:00Z'),
  createdBy: { name: 'Deepa' },
  ...over,
});

const slim = (id: string, effectiveFrom: string, extra = {}) => ({
  id,
  scopeKind: 'AGENCY' as const,
  scopeValue: '',
  effectiveFrom: new Date(`${effectiveFrom}T00:00:00Z`),
  cycleStartDay: 1,
  ...extra,
});

describe('PayrollCyclePolicyService.list', () => {
  it('flags the version in force and reads agency rows only', async () => {
    const { service, prisma, policy } = setup();
    prisma.$transaction.mockResolvedValue([
      [
        row({ id: 'p2', version: 2, effectiveFrom: new Date('2027-01-01') }),
        row({ id: 'p1' }),
      ],
      2,
      [slim('p1', '2026-12-01'), slim('p2', '2027-01-01')],
    ]);
    const out = await service.list(as(), page({ page: 2, pageSize: 2 }), NOW);
    expect(out.items.map((i) => [i.id, i.inForce])).toEqual([
      ['p2', false],
      ['p1', true],
    ]);
    expect(out.total).toBe(2);
    expect(out.page).toBe(2);
    expect(out.pageSize).toBe(2);
    expect(policy.findMany).toHaveBeenCalledTimes(2);
    expect(policy.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: { agencyId: AGENCY },
      skip: 2,
      take: 2,
    });
    expect(policy.findMany.mock.calls[1]?.[0]).toMatchObject({
      where: { agencyId: AGENCY },
      take: PAYROLL_CYCLE_VERSIONS_MAX,
    });
    expect(policy.count).toHaveBeenCalledWith({ where: { agencyId: AGENCY } });
  });

  it('judges in force on the India day, not the UTC day', async () => {
    const { service, prisma } = setup();
    prisma.$transaction.mockResolvedValue([
      [row({ id: 'p1', effectiveFrom: new Date('2026-12-02') })],
      1,
      [slim('p1', '2026-12-02')],
    ]);
    // 19:00 UTC on 1 Dec is 00:30 IST on 2 Dec.
    const inIndia = await service.list(
      as(),
      page(),
      new Date('2026-12-01T19:00:00Z'),
    );
    expect(inIndia.items[0]?.inForce).toBe(true);
    const before = await service.list(
      as(),
      page(),
      new Date('2026-12-01T17:00:00Z'),
    );
    expect(before.items[0]?.inForce).toBe(false);
  });

  it('marks one version per scope as in force', async () => {
    const { service, prisma } = setup();
    prisma.$transaction.mockResolvedValue([
      [row({ id: 'p1' }), row({ id: 'p2' })],
      2,
      [
        slim('p1', '2026-12-01'),
        slim('p2', '2026-12-01', {
          scopeKind: 'DEPARTMENT',
          scopeValue: 'sales',
        }),
      ],
    ]);
    const out = await service.list(as(), page(), NOW);
    expect(out.items.map((i) => i.inForce)).toEqual([true, true]);
  });

  it('returns an empty page with nothing set up', async () => {
    const { service, prisma } = setup();
    prisma.$transaction.mockResolvedValue([[], 0, []]);
    const out = await service.list(as(), page(), NOW);
    expect(out).toEqual({ items: [], total: 0, page: 1, pageSize: 20 });
  });

  it('maps the scope columns of a row to the response', async () => {
    const { service, prisma } = setup();
    prisma.$transaction.mockResolvedValue([
      [
        row({
          id: 'd',
          scopeKind: 'DEPARTMENT',
          scopeValue: 'sales',
          scopeLabel: 'Sales',
        }),
        row({
          id: 't',
          scopeKind: 'EMPLOYEE_TYPE',
          scopeValue: 'FULL_TIME',
        }),
        row({
          id: 'u',
          scopeKind: 'EMPLOYEE',
          scopeUser: { id: PERSON, name: 'Deepa' },
        }),
      ],
      3,
      [],
    ]);
    const out = await service.list(as(), page(), NOW);
    expect(out.items[0]).toMatchObject({
      department: 'Sales',
      employeeType: null,
      person: null,
      effectiveFrom: '2026-12-01',
      createdByName: 'Deepa',
      createdAt: '2026-11-20T10:00:00.000Z',
    });
    expect(out.items[1]).toMatchObject({
      department: null,
      employeeType: 'FULL_TIME',
    });
    expect(out.items[2]?.person).toEqual({ id: PERSON, name: 'Deepa' });
  });
});

describe('PayrollCyclePolicyService.forMonth', () => {
  it('throws 404 for a person outside the agency or archived', async () => {
    const { service, prisma, policy } = setup();
    prisma.user.findFirst.mockResolvedValue(null);
    const caller = as();
    await expect(service.forMonth(caller, '2026-12', PERSON)).rejects.toThrow(
      new NotFoundException('This person was not found.'),
    );
    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      where: { id: PERSON, ...inAgency(caller), archivedAt: null },
      select: { id: true, department: true, employeeType: true },
    });
    expect(policy.findMany).not.toHaveBeenCalled();
  });

  it('without a person reads only agency-scope versions', async () => {
    const { service, prisma, policy } = setup();
    policy.findMany.mockResolvedValue([
      {
        version: 3,
        scopeKind: 'AGENCY',
        scopeValue: '',
        effectiveFrom: new Date('2026-01-01'),
        cycleStartDay: 26,
        overtimeMultiplierBp: 15000,
        overtimeStandardMinutes: 540,
        unpaidLeaveDeducts: false,
      },
    ]);
    const out = await service.forMonth(as(), '2026-12');
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    expect(policy.findMany).toHaveBeenCalledWith({
      where: { agencyId: AGENCY, scopeKind: 'AGENCY' },
      select: expect.anything(),
      take: PAYROLL_CYCLE_VERSIONS_MAX,
    });
    expect(out).toEqual({
      month: '2026-12',
      cycleStartDay: 26,
      overtimeMultiplierBp: 15000,
      overtimeStandardMinutes: 540,
      unpaidLeaveDeducts: false,
      first: '2026-11-26',
      last: '2026-12-25',
      version: 3,
      scopeKind: 'AGENCY',
    });
  });

  it('shows the days the run reads in the month the start day changed (T-2507)', async () => {
    const { service, policy } = setup();
    policy.findMany.mockResolvedValue([
      {
        version: 1,
        scopeKind: 'AGENCY',
        scopeValue: '',
        effectiveFrom: new Date('2026-12-05'),
        cycleStartDay: 7,
      },
    ]);
    expect(await service.forMonth(as(), '2027-01')).toMatchObject({
      first: '2027-01-01',
      last: '2027-01-06',
    });
  });

  it('with a person reads every scope and applies the most specific', async () => {
    const { service, prisma, policy } = setup();
    prisma.user.findFirst.mockResolvedValue({
      id: PERSON,
      department: 'Sales',
      employeeType: 'FULL_TIME',
    });
    const version = (v: number, kind: string, value: string, day: number) => ({
      version: v,
      scopeKind: kind,
      scopeValue: value,
      effectiveFrom: new Date('2026-01-01'),
      cycleStartDay: day,
      overtimeMultiplierBp: null,
      overtimeStandardMinutes: null,
      unpaidLeaveDeducts: null,
    });
    policy.findMany.mockResolvedValue([
      version(1, 'AGENCY', '', 1),
      version(2, 'DEPARTMENT', 'sales', 10),
    ]);
    const out = await service.forMonth(as(), '2026-12', PERSON);
    expect(policy.findMany).toHaveBeenCalledWith({
      where: { agencyId: AGENCY },
      select: expect.anything(),
      take: PAYROLL_CYCLE_VERSIONS_MAX,
    });
    expect(out.version).toBe(2);
    expect(out.scopeKind).toBe('DEPARTMENT');
    expect(out.cycleStartDay).toBe(10);
    expect(out.first).toBe('2026-11-10');
    // After a payslip that says how far it read, the preview starts on the day after it, as the run does (T-2507).
    prisma.payslip.findFirst.mockResolvedValue({
      readThrough: new Date('2026-11-30T00:00:00.000Z'),
    });
    expect((await service.forMonth(as(), '2026-12', PERSON)).first).toBe(
      '2026-12-01',
    );
  });

  it('falls back to the calendar month and defaults with no version', async () => {
    const { service, policy } = setup();
    policy.findMany.mockResolvedValue([]);
    const out = await service.forMonth(as(), '2026-12');
    expect(out).toEqual({
      month: '2026-12',
      cycleStartDay: DEFAULT_CYCLE_START_DAY,
      overtimeMultiplierBp: null,
      overtimeStandardMinutes: OVERTIME_STANDARD_MINUTES_DEFAULT,
      unpaidLeaveDeducts: true,
      first: '2026-12-01',
      last: '2026-12-31',
      version: null,
      scopeKind: 'AGENCY',
    });
  });

  it('keeps a false unpaidLeaveDeducts and defaults null minutes', async () => {
    const { service, policy } = setup();
    policy.findMany.mockResolvedValue([
      {
        version: 1,
        scopeKind: 'AGENCY',
        scopeValue: '',
        effectiveFrom: new Date('2026-01-01'),
        cycleStartDay: 1,
        overtimeMultiplierBp: null,
        overtimeStandardMinutes: null,
        unpaidLeaveDeducts: false,
      },
    ]);
    const out = await service.forMonth(as(), '2026-12');
    expect(out.overtimeMultiplierBp).toBeNull();
    expect(out.overtimeStandardMinutes).toBe(OVERTIME_STANDARD_MINUTES_DEFAULT);
    expect(out.unpaidLeaveDeducts).toBe(false);
  });

  it('ignores a version that starts after the cycle', async () => {
    const { service, policy } = setup();
    policy.findMany.mockResolvedValue([
      {
        version: 1,
        scopeKind: 'AGENCY',
        scopeValue: '',
        effectiveFrom: new Date('2027-01-01'),
        cycleStartDay: 1,
        overtimeMultiplierBp: null,
        overtimeStandardMinutes: 480,
        unpaidLeaveDeducts: true,
      },
    ]);
    const out = await service.forMonth(as(), '2026-12');
    expect(out.version).toBeNull();
  });
});

describe('PayrollCyclePolicyService.create', () => {
  const dto = (over: Partial<CreatePayrollCyclePolicyDto> = {}) =>
    ({
      effectiveFrom: '2026-12-06',
      cycleStartDay: 26,
      reason: 'New cycle',
      ...over,
    }) as CreatePayrollCyclePolicyDto;

  function ready(over: { count?: number; max?: number | null } = {}) {
    const ctx = setup();
    ctx.prisma.$transaction.mockImplementation(
      (fn: (db: typeof ctx.tx) => unknown) => fn(ctx.tx),
    );
    ctx.policy.count.mockResolvedValue(over.count ?? 0);
    ctx.policy.aggregate.mockResolvedValue({
      _max: { version: over.max === undefined ? null : over.max },
    });
    ctx.policy.create.mockResolvedValue(row());
    return ctx;
  }

  it('rejects an impossible calendar date with 400', async () => {
    const { service, prisma } = ready();
    await expect(
      service.create(as(), dto({ effectiveFrom: '2026-02-30' }), NOW),
    ).rejects.toThrow(new BadRequestException('Enter a real effective date.'));
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each(['2026-13-01', '2026-00-10', '2026-12-32'])(
    'rejects the date %s with 400, not a crash',
    async (effectiveFrom) => {
      const { service, prisma } = ready();
      await expect(
        service.create(as(), dto({ effectiveFrom }), NOW),
      ).rejects.toThrow(
        new BadRequestException('Enter a real effective date.'),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('rejects a past effective date with 400', async () => {
    const { service, prisma } = ready();
    await expect(
      service.create(as(), dto({ effectiveFrom: '2026-12-05' }), NOW),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.create(as(), dto({ effectiveFrom: '2026-12-05' }), NOW),
    ).rejects.toThrow('cannot be in the past');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("allows today's India day, and the same date fails a day later", async () => {
    const { service } = ready();
    // 20:00 UTC on 5 Dec is 01:30 IST on 6 Dec.
    await expect(
      service.create(
        as(),
        dto({ effectiveFrom: '2026-12-06' }),
        new Date('2026-12-05T20:00:00Z'),
      ),
    ).resolves.toBeDefined();
    await expect(
      service.create(
        as(),
        dto({ effectiveFrom: '2026-12-06' }),
        new Date('2026-12-06T20:00:00Z'),
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('locks the agency row, then counts and refuses at the cap with 422', async () => {
    const { service, tx, policy } = ready({
      count: PAYROLL_CYCLE_VERSIONS_MAX,
    });
    await expect(service.create(as(), dto(), NOW)).rejects.toThrow(
      UnprocessableEntityException,
    );
    await expect(service.create(as(), dto(), NOW)).rejects.toThrow(
      `at most ${PAYROLL_CYCLE_VERSIONS_MAX} payroll cycle versions`,
    );
    expect(tx.$queryRaw).toHaveBeenCalled();
    expect(policy.count).toHaveBeenCalledWith({ where: { agencyId: AGENCY } });
    expect(policy.create).not.toHaveBeenCalled();
  });

  it('accepts one version below the cap', async () => {
    const { service, policy } = ready({
      count: PAYROLL_CYCLE_VERSIONS_MAX - 1,
    });
    await service.create(as(), dto(), NOW);
    expect(policy.create).toHaveBeenCalledTimes(1);
  });

  it.each([
    [4, 5],
    [null, 1],
  ])('numbers the version after max %s as %s', async (max, expected) => {
    const { service, policy } = ready({ max });
    await service.create(as(), dto(), NOW);
    expect(policy.aggregate).toHaveBeenCalledWith({
      where: { agencyId: AGENCY },
      _max: { version: true },
    });
    expect(policy.create.mock.calls[0]?.[0].data.version).toBe(expected);
  });

  it('stamps agency and author from the caller and applies defaults', async () => {
    const { service, policy } = ready();
    await service.create(as(), dto({ reason: 'Because' }), NOW);
    expect(policy.create.mock.calls[0]?.[0].data).toEqual({
      agencyId: AGENCY,
      version: 1,
      scopeKind: 'AGENCY',
      scopeValue: '',
      scopeLabel: null,
      scopeUserId: null,
      effectiveFrom: new Date('2026-12-06T00:00:00.000Z'),
      cycleStartDay: 26,
      overtimeMultiplierBp: null,
      overtimeStandardMinutes: OVERTIME_STANDARD_MINUTES_DEFAULT,
      unpaidLeaveDeducts: true,
      reason: 'Because',
      createdById: ME,
    });
  });

  it('keeps the values the dto sets, a false deduct flag included', async () => {
    const { service, policy } = ready();
    await service.create(
      as(),
      dto({
        overtimeMultiplierBp: 20000,
        overtimeStandardMinutes: 540,
        unpaidLeaveDeducts: false,
      }),
      NOW,
    );
    expect(policy.create.mock.calls[0]?.[0].data).toMatchObject({
      overtimeMultiplierBp: 20000,
      overtimeStandardMinutes: 540,
      unpaidLeaveDeducts: false,
    });
  });

  it('looks a named person up inside the caller agency, 404 outside', async () => {
    const { service, tx, policy } = ready();
    tx.user.findFirst.mockResolvedValue(null);
    await expect(
      service.create(as(), dto({ scopeKind: 'EMPLOYEE', userId: PERSON }), NOW),
    ).rejects.toThrow(NotFoundException);
    expect(policy.create).not.toHaveBeenCalled();
  });

  it('maps a unique violation to 409', async () => {
    const { service, policy } = ready();
    policy.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(service.create(as(), dto(), NOW)).rejects.toThrow(
      new ConflictException(
        'A version for these people already starts on that day. Pick another date.',
      ),
    );
  });

  it('rethrows any other error unchanged', async () => {
    const { service, policy } = ready();
    const boom = new Error('db down');
    policy.create.mockRejectedValue(boom);
    await expect(service.create(as(), dto(), NOW)).rejects.toBe(boom);
  });

  it('returns the created version, not yet flagged in force', async () => {
    const { service } = ready();
    const out = await service.create(as(), dto(), NOW);
    expect(out).toMatchObject({ id: 'p1', version: 1, inForce: false });
  });
});
