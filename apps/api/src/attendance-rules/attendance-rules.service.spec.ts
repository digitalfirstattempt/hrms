import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  ATTENDANCE_RULE_OVERRIDES_MAX,
  ATTENDANCE_RULE_SETTING,
  type PolicySubject,
} from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import { scopesWhere, storedScope } from '../common/policy-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AttendanceRulesService } from './attendance-rules.service.js';
import type { CreateAttendanceRuleDto } from './dto/create-attendance-rule.dto.js';

vi.mock('../common/policy-scope.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../common/policy-scope.js')>()),
  storedScope: vi.fn(),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const PERSON = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const RULE = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const CALLER = { id: ME, agencyId: AGENCY };
const AT = new Date('2026-11-20T04:30:00.000Z');
const SALES = {
  scopeKind: 'DEPARTMENT' as const,
  scopeValue: 'sales',
  scopeLabel: 'Sales',
  scopeUserId: null,
};

const DEFAULTS: Record<string, number> = {
  [ATTENDANCE_RULE_SETTING.activeHoursTargetMinutes]: 480,
  [ATTENDANCE_RULE_SETTING.lunchAllowanceMinutes]: 60,
  [ATTENDANCE_RULE_SETTING.teaAllowanceMinutes]: 30,
  [ATTENDANCE_RULE_SETTING.lateGraceMinutes]: 10,
  [ATTENDANCE_RULE_SETTING.halfDayThresholdMinutes]: 0,
  [ATTENDANCE_RULE_SETTING.idleMinutes]: 5,
};

const NO_VALUES = {
  activeHoursTargetMinutes: null,
  lunchAllowanceMinutes: null,
  teaAllowanceMinutes: null,
  lateGraceMinutes: null,
  halfDayThresholdMinutes: null,
  idleMinutes: null,
  overtimeStandardMinutes: null,
  overtimeMultiplierBp: null,
};

function row(over: Record<string, unknown> = {}) {
  return {
    id: RULE,
    scopeKind: 'DEPARTMENT',
    scopeValue: 'sales',
    scopeLabel: 'Sales',
    scopeUser: null,
    ...NO_VALUES,
    lunchAllowanceMinutes: 45,
    reason: 'Field team',
    createdAt: AT,
    createdBy: { name: 'Deepa' },
    archivedAt: null,
    archivedBy: null,
    ...over,
  };
}

function setup(opts: { live?: number } = {}) {
  // A tiny live-row counter, so the cap check sees what the archive step left.
  let live = opts.live ?? 0;
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    attendanceRuleOverride: {
      count: vi.fn(async () => live),
      updateMany: vi.fn(async () => {
        const archived = 1;
        live -= archived;
        return { count: archived };
      }),
      create: vi.fn().mockResolvedValue(row()),
      findFirstOrThrow: vi.fn(),
    },
  };
  const prisma = {
    attendanceRuleOverride: {
      findMany: vi.fn().mockReturnValue('findMany'),
      count: vi.fn().mockReturnValue('count'),
      updateMany: vi.fn(),
      findFirstOrThrow: vi.fn(),
    },
    user: { findFirst: vi.fn() },
    $transaction: vi.fn(),
  };
  const settings = {
    get: vi.fn(async (key: string) => DEFAULTS[key]),
  };
  const service = new AttendanceRulesService(
    prisma as unknown as PrismaService,
    settings as unknown as AppSettingsService,
  );
  return { service, prisma, tx, settings };
}

describe('AttendanceRulesService.list', () => {
  it('lists live rule sets of the caller’s agency in scope order', async () => {
    const { service, prisma } = setup();
    prisma.$transaction.mockResolvedValue([[row()], 1]);
    const out = await service.list(CALLER, { page: 1, pageSize: 25 });
    const args = prisma.attendanceRuleOverride.findMany.mock.calls[0]?.[0];
    expect(args.where).toEqual({ agencyId: AGENCY, archivedAt: null });
    expect(args.orderBy).toEqual([
      { scopeKind: 'asc' },
      { scopeValue: 'asc' },
      { id: 'asc' },
    ]);
    expect(args.skip).toBe(0);
    expect(args.take).toBe(25);
    expect(prisma.attendanceRuleOverride.count).toHaveBeenCalledWith({
      where: args.where,
    });
    expect(prisma.$transaction).toHaveBeenCalledWith(['findMany', 'count']);
    expect(out.total).toBe(1);
    expect(out.items[0]).toMatchObject({
      id: RULE,
      department: 'Sales',
      employeeType: null,
      person: null,
      lunchAllowanceMinutes: 45,
      createdByName: 'Deepa',
      createdAt: AT.toISOString(),
      archivedAt: null,
      archivedByName: null,
    });
  });

  it('lists the archived history newest first', async () => {
    const { service, prisma } = setup();
    prisma.$transaction.mockResolvedValue([
      [row({ archivedAt: AT, archivedBy: { name: 'Deepa' } })],
      1,
    ]);
    const out = await service.list(CALLER, {
      page: 1,
      pageSize: 25,
      archived: true,
    });
    const args = prisma.attendanceRuleOverride.findMany.mock.calls[0]?.[0];
    expect(args.where).toEqual({
      agencyId: AGENCY,
      archivedAt: { not: null },
    });
    expect(args.orderBy).toEqual([{ archivedAt: 'desc' }, { id: 'asc' }]);
    expect(out.items[0]).toMatchObject({
      archivedAt: AT.toISOString(),
      archivedByName: 'Deepa',
    });
  });

  it('pages with skip and returns no items past the end with the total', async () => {
    const { service, prisma } = setup();
    prisma.$transaction.mockResolvedValue([[], 3]);
    const out = await service.list(CALLER, { page: 5, pageSize: 10 });
    expect(
      prisma.attendanceRuleOverride.findMany.mock.calls[0]?.[0],
    ).toMatchObject({ skip: 40, take: 10 });
    expect(out).toEqual({ items: [], total: 3, page: 5, pageSize: 10 });
  });

  it('maps each scope kind to its own display field', async () => {
    const { service, prisma } = setup();
    prisma.$transaction.mockResolvedValue([
      [
        row({
          scopeKind: 'EMPLOYEE_TYPE',
          scopeValue: 'INTERN',
          scopeLabel: null,
        }),
        row({
          scopeKind: 'EMPLOYEE_TYPE',
          scopeValue: 'NOT_A_TYPE',
          scopeLabel: null,
        }),
        row({
          scopeKind: 'EMPLOYEE',
          scopeValue: PERSON,
          scopeLabel: null,
          scopeUser: { id: PERSON, name: 'Deepa' },
        }),
      ],
      3,
    ]);
    const out = await service.list(CALLER, { page: 1, pageSize: 25 });
    expect(out.items[0]).toMatchObject({
      department: null,
      employeeType: 'INTERN',
      person: null,
    });
    expect(out.items[1]).toMatchObject({
      department: null,
      employeeType: null,
    });
    expect(out.items[2]).toMatchObject({
      department: null,
      employeeType: null,
      person: { id: PERSON, name: 'Deepa' },
    });
  });
});

describe('AttendanceRulesService.create', () => {
  const dto = (over: Partial<CreateAttendanceRuleDto> = {}) =>
    ({
      scopeKind: 'DEPARTMENT',
      department: 'Sales',
      lunchAllowanceMinutes: 45,
      reason: 'Field team',
      ...over,
    }) as CreateAttendanceRuleDto;

  beforeEach(() => {
    vi.mocked(storedScope).mockReset();
    vi.mocked(storedScope).mockResolvedValue(SALES);
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-28T19:00:00.000Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function run(
    s: ReturnType<typeof setup>,
    input: CreateAttendanceRuleDto = dto(),
  ) {
    s.prisma.$transaction.mockImplementation(
      async (fn: (t: unknown) => Promise<unknown>) => fn(s.tx),
    );
    return s.service.create(CALLER, input);
  }

  it.each([undefined, 'AGENCY' as const])(
    'refuses a whole-agency rule (scopeKind %s) with no database call',
    async (scopeKind) => {
      const s = setup();
      const error = await run(s, dto({ scopeKind })).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).message).toBe(
        'Whole-agency attendance rules are set in the attendance settings.',
      );
      expect(s.prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('refuses a scope that sets no value', async () => {
    const s = setup();
    const error = await run(
      s,
      dto({ lunchAllowanceMinutes: undefined, idleMinutes: null }),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toBe(
      'Set at least one rule for this scope.',
    );
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('counts a zero as a value that is set', async () => {
    const s = setup();
    await run(s, dto({ lunchAllowanceMinutes: 0 }));
    expect(s.tx.attendanceRuleOverride.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        lunchAllowanceMinutes: 0,
        teaAllowanceMinutes: null,
        overtimeMultiplierBp: null,
      }),
      select: expect.any(Object),
    });
  });

  it('accepts an overtime-only scope', async () => {
    const s = setup();
    await run(
      s,
      dto({ lunchAllowanceMinutes: undefined, overtimeStandardMinutes: 540 }),
    );
    expect(s.tx.attendanceRuleOverride.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        overtimeStandardMinutes: 540,
        lunchAllowanceMinutes: null,
      }),
      select: expect.any(Object),
    });
  });

  it('takes the per-agency advisory lock before counting and writing', async () => {
    const s = setup();
    await run(s);
    expect(s.tx.$executeRaw).toHaveBeenCalledTimes(1);
    const [strings, key] = s.tx.$executeRaw.mock.calls[0] as unknown as [
      string[],
      string,
    ];
    expect(strings.join('?')).toContain('pg_advisory_xact_lock');
    expect(key).toBe(`attendance_rules:${AGENCY}`);
    expect(s.tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      s.tx.attendanceRuleOverride.count.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('archives the live set of the same scope, then writes the new one', async () => {
    const s = setup({ live: 3 });
    const out = await run(s);
    expect(storedScope).toHaveBeenCalledWith(
      s.tx,
      CALLER,
      expect.objectContaining({ scopeKind: 'DEPARTMENT', department: 'Sales' }),
    );
    expect(s.tx.attendanceRuleOverride.updateMany).toHaveBeenCalledWith({
      where: {
        agencyId: AGENCY,
        scopeKind: 'DEPARTMENT',
        scopeValue: 'sales',
        archivedAt: null,
      },
      data: {
        archivedAt: new Date('2026-11-28T19:00:00.000Z'),
        archivedById: ME,
      },
    });
    expect(s.tx.attendanceRuleOverride.create).toHaveBeenCalledWith({
      data: {
        agencyId: AGENCY,
        ...SALES,
        ...NO_VALUES,
        lunchAllowanceMinutes: 45,
        reason: 'Field team',
        createdById: ME,
      },
      select: expect.objectContaining({
        id: true,
        scopeUser: expect.anything(),
      }),
    });
    const order = [
      s.tx.attendanceRuleOverride.updateMany,
      s.tx.attendanceRuleOverride.create,
    ].map((f) => f.mock.invocationCallOrder[0]);
    expect(order[0]).toBeLessThan(order[1] ?? 0);
    expect(out).toMatchObject({ id: RULE, lunchAllowanceMinutes: 45 });
  });

  it.each([
    [
      'EMPLOYEE',
      {
        scopeKind: 'EMPLOYEE' as const,
        scopeValue: PERSON,
        scopeLabel: null,
        scopeUserId: PERSON,
      },
    ],
    [
      'EMPLOYEE_TYPE',
      {
        scopeKind: 'EMPLOYEE_TYPE' as const,
        scopeValue: 'INTERN',
        scopeLabel: null,
        scopeUserId: null,
      },
    ],
  ])(
    'stores the %s scope as the scope helper returns it',
    async (_k, stored) => {
      vi.mocked(storedScope).mockResolvedValue(stored);
      const s = setup();
      await run(s);
      expect(s.tx.attendanceRuleOverride.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ agencyId: AGENCY, ...stored }),
        select: expect.any(Object),
      });
    },
  );

  it('writes nothing when the scope names an unknown person or group', async () => {
    const missing = new NotFoundException('This person was not found.');
    vi.mocked(storedScope).mockRejectedValue(missing);
    const s = setup();
    await expect(run(s)).rejects.toBe(missing);
    expect(s.tx.attendanceRuleOverride.updateMany).not.toHaveBeenCalled();
    expect(s.tx.attendanceRuleOverride.create).not.toHaveBeenCalled();
  });

  it('refuses a new scope at the live-set cap (409), writing nothing', async () => {
    const s = setup({ live: ATTENDANCE_RULE_OVERRIDES_MAX });
    // The scope has no live set yet: archiving it frees nothing.
    s.tx.attendanceRuleOverride.updateMany.mockImplementation(async () => ({
      count: 0,
    }));
    const error = await run(s).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe(
      `An agency can hold at most ${ATTENDANCE_RULE_OVERRIDES_MAX} rule sets. Remove one first.`,
    );
    expect(s.tx.attendanceRuleOverride.create).not.toHaveBeenCalled();
  });

  it('takes a new scope one below the cap', async () => {
    const s = setup({ live: ATTENDANCE_RULE_OVERRIDES_MAX - 1 });
    s.tx.attendanceRuleOverride.updateMany.mockImplementation(async () => ({
      count: 0,
    }));
    await run(s);
    expect(s.tx.attendanceRuleOverride.create).toHaveBeenCalledTimes(1);
  });

  it('replaces a scope’s live set at the cap, since the count does not grow', async () => {
    // At the cap, the scope already has a live set: archiving it makes room for its replacement.
    const s = setup({ live: ATTENDANCE_RULE_OVERRIDES_MAX });
    const out = await run(s);
    expect(s.tx.attendanceRuleOverride.create).toHaveBeenCalledTimes(1);
    expect(out.id).toBe(RULE);
  });

  it('counts only live rows of the caller’s agency', async () => {
    const s = setup();
    await run(s);
    expect(s.tx.attendanceRuleOverride.count).toHaveBeenCalledWith({
      where: { agencyId: AGENCY, archivedAt: null },
    });
  });

  it('turns a unique violation into the race message', async () => {
    const s = setup();
    s.tx.attendanceRuleOverride.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('unique', {
        code: 'P2002',
        clientVersion: '7.10.0',
      }),
    );
    const error = await run(s).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe(
      'These rules changed at the same time. Try again.',
    );
  });

  it('passes the cap refusal through unchanged and rethrows other errors', async () => {
    const full = setup({ live: ATTENDANCE_RULE_OVERRIDES_MAX });
    full.tx.attendanceRuleOverride.updateMany.mockImplementation(async () => ({
      count: 0,
    }));
    await expect(run(full)).rejects.not.toThrow(
      'These rules changed at the same time. Try again.',
    );

    const boom = new Error('connection lost');
    const s = setup();
    s.tx.attendanceRuleOverride.create.mockRejectedValue(boom);
    await expect(run(s)).rejects.toBe(boom);
  });
});

describe('AttendanceRulesService.archive', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-28T19:00:00.000Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function inTx(s: ReturnType<typeof setup>) {
    s.prisma.$transaction.mockImplementation(
      async (fn: (t: unknown) => Promise<unknown>) => fn(s.tx),
    );
  }

  it('removes a live set of the caller’s agency and returns it', async () => {
    const s = setup();
    inTx(s);
    const { service } = s;
    const prisma = { attendanceRuleOverride: s.tx.attendanceRuleOverride };
    prisma.attendanceRuleOverride.updateMany.mockResolvedValue({ count: 1 });
    prisma.attendanceRuleOverride.findFirstOrThrow.mockResolvedValue(
      row({
        archivedAt: new Date('2026-11-28T19:00:00.000Z'),
        archivedBy: { name: 'Deepa' },
      }),
    );
    const out = await service.archive(CALLER, RULE);
    expect(prisma.attendanceRuleOverride.updateMany).toHaveBeenCalledWith({
      where: { id: RULE, agencyId: AGENCY, archivedAt: null },
      data: {
        archivedAt: new Date('2026-11-28T19:00:00.000Z'),
        archivedById: ME,
      },
    });
    expect(prisma.attendanceRuleOverride.findFirstOrThrow).toHaveBeenCalledWith(
      {
        where: { id: RULE, agencyId: AGENCY },
        select: expect.any(Object),
      },
    );
    expect(out.archivedAt).toBe('2026-11-28T19:00:00.000Z');
    expect(out.archivedByName).toBe('Deepa');
  });

  it('is a 404 for an archived, unknown or other-agency set, and reads nothing back', async () => {
    const s = setup();
    inTx(s);
    const { service } = s;
    const prisma = { attendanceRuleOverride: s.tx.attendanceRuleOverride };
    prisma.attendanceRuleOverride.updateMany.mockResolvedValue({ count: 0 });
    const error = await service.archive(CALLER, RULE).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe(
      'This rule set was not found.',
    );
    expect(
      prisma.attendanceRuleOverride.findFirstOrThrow,
    ).not.toHaveBeenCalled();
  });
});

describe('AttendanceRulesService.effective', () => {
  const person = {
    id: PERSON,
    department: 'Sales',
    employeeType: 'FULL_TIME' as const,
    name: 'Deepa',
  };

  it('is a 404 for an archived or foreign person, and resolves nothing', async () => {
    const { service, prisma, settings } = setup();
    prisma.user.findFirst.mockResolvedValue(null);
    const error = await service
      .effective(CALLER, { userId: PERSON })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe(
      'This person was not found.',
    );
    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      where: { id: PERSON, agencyId: AGENCY, archivedAt: null },
      select: { id: true, department: true, employeeType: true, name: true },
    });
    expect(settings.get).not.toHaveBeenCalled();
  });

  it('returns the scoped values with the overtime of the most specific scope', async () => {
    const { service, prisma } = setup();
    prisma.user.findFirst.mockResolvedValue(person);
    prisma.attendanceRuleOverride.findMany.mockResolvedValue([
      {
        scopeKind: 'DEPARTMENT',
        scopeValue: 'sales',
        ...NO_VALUES,
        lunchAllowanceMinutes: 45,
        overtimeStandardMinutes: 540,
      },
    ]);
    const out = await service.effective(CALLER, { userId: PERSON });
    expect(out.person).toEqual({ id: PERSON, name: 'Deepa' });
    expect(out.lunchAllowanceMinutes).toEqual({
      value: 45,
      scopeKind: 'DEPARTMENT',
    });
    expect(out.teaAllowanceMinutes).toEqual({ value: 30, scopeKind: 'AGENCY' });
    expect(out.overtimeStandardMinutes).toBe(540);
    expect(out.overtimeMultiplierBp).toBeNull();
  });

  it('gives null overtime when no scope sets it', async () => {
    const { service, prisma } = setup();
    prisma.user.findFirst.mockResolvedValue(person);
    prisma.attendanceRuleOverride.findMany.mockResolvedValue([]);
    const out = await service.effective(CALLER, { userId: PERSON });
    expect(out.overtimeStandardMinutes).toBeNull();
    expect(out.overtimeMultiplierBp).toBeNull();
    expect(out.activeHoursTargetMinutes).toEqual({
      value: 480,
      scopeKind: 'AGENCY',
    });
  });

  it('is a 404 when the rule map has no entry for the person', async () => {
    const { service, prisma } = setup();
    prisma.user.findFirst.mockResolvedValue(person);
    vi.spyOn(service, 'rulesFor').mockResolvedValue(new Map());
    await expect(
      service.effective(CALLER, { userId: PERSON }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('AttendanceRulesService.rulesFor', () => {
  const subject = (over: Partial<PolicySubject> = {}): PolicySubject => ({
    id: PERSON,
    department: 'Sales',
    employeeType: 'FULL_TIME',
    ...over,
  });

  it('reads nothing for no subjects', async () => {
    const { service, prisma, settings } = setup();
    const out = await service.rulesFor(AGENCY, []);
    expect(out.size).toBe(0);
    expect(settings.get).not.toHaveBeenCalled();
    expect(prisma.attendanceRuleOverride.findMany).not.toHaveBeenCalled();
  });

  it('reads the six agency settings and the live rows once, bounded', async () => {
    const { service, prisma, settings } = setup();
    prisma.attendanceRuleOverride.findMany.mockResolvedValue([]);
    const subjects = [subject(), subject({ id: ME, department: null })];
    const out = await service.rulesFor(AGENCY, subjects);
    expect(settings.get).toHaveBeenCalledTimes(6);
    for (const key of Object.values(ATTENDANCE_RULE_SETTING)) {
      expect(settings.get).toHaveBeenCalledWith(key, AGENCY);
    }
    expect(prisma.attendanceRuleOverride.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.attendanceRuleOverride.findMany).toHaveBeenCalledWith({
      where: {
        agencyId: AGENCY,
        archivedAt: null,
        OR: scopesWhere(subjects),
      },
      select: expect.objectContaining({ scopeKind: true, scopeValue: true }),
      take: ATTENDANCE_RULE_OVERRIDES_MAX,
    });
    expect([...out.keys()]).toEqual([PERSON, ME]);
    expect(out.get(PERSON)?.idleMinutes).toEqual({
      value: 5,
      scopeKind: 'AGENCY',
    });
  });

  it('lets employee beat group beat department beat agency, field by field', async () => {
    const { service, prisma } = setup();
    prisma.attendanceRuleOverride.findMany.mockResolvedValue([
      {
        scopeKind: 'DEPARTMENT',
        scopeValue: 'sales',
        ...NO_VALUES,
        activeHoursTargetMinutes: 400,
        lunchAllowanceMinutes: 40,
        teaAllowanceMinutes: 20,
        lateGraceMinutes: 15,
      },
      {
        scopeKind: 'EMPLOYEE_TYPE',
        scopeValue: 'FULL_TIME',
        ...NO_VALUES,
        activeHoursTargetMinutes: 420,
        lunchAllowanceMinutes: 50,
        teaAllowanceMinutes: 25,
      },
      {
        scopeKind: 'EMPLOYEE',
        scopeValue: PERSON,
        ...NO_VALUES,
        activeHoursTargetMinutes: 360,
        lunchAllowanceMinutes: 0,
      },
      // A scope that does not reach this person.
      {
        scopeKind: 'DEPARTMENT',
        scopeValue: 'finance',
        ...NO_VALUES,
        idleMinutes: 99,
        halfDayThresholdMinutes: 99,
      },
    ]);
    const rules = (await service.rulesFor(AGENCY, [subject()])).get(PERSON);
    expect(rules).toEqual({
      activeHoursTargetMinutes: { value: 360, scopeKind: 'EMPLOYEE' },
      // A zero set at the employee scope wins over the wider scopes.
      lunchAllowanceMinutes: { value: 0, scopeKind: 'EMPLOYEE' },
      teaAllowanceMinutes: { value: 25, scopeKind: 'EMPLOYEE_TYPE' },
      lateGraceMinutes: { value: 15, scopeKind: 'DEPARTMENT' },
      halfDayThresholdMinutes: { value: 0, scopeKind: 'AGENCY' },
      idleMinutes: { value: 5, scopeKind: 'AGENCY' },
    });
  });
});

describe('AttendanceRulesService.overtimeFor', () => {
  it('reads nothing for no subjects', async () => {
    const { service, prisma } = setup();
    const out = await service.overtimeFor(AGENCY, []);
    expect(out.size).toBe(0);
    expect(prisma.attendanceRuleOverride.findMany).not.toHaveBeenCalled();
  });

  it('resolves the most specific overtime per subject, null where none sets it', async () => {
    const { service, prisma } = setup();
    prisma.attendanceRuleOverride.findMany.mockResolvedValue([
      {
        scopeKind: 'EMPLOYEE_TYPE',
        scopeValue: 'FULL_TIME',
        ...NO_VALUES,
        overtimeStandardMinutes: 540,
        overtimeMultiplierBp: 15000,
      },
      {
        scopeKind: 'EMPLOYEE',
        scopeValue: PERSON,
        ...NO_VALUES,
        overtimeStandardMinutes: 600,
      },
    ]);
    const out = await service.overtimeFor(AGENCY, [
      { id: PERSON, department: null, employeeType: 'FULL_TIME' },
      { id: ME, department: null, employeeType: 'INTERN' },
    ]);
    expect(out.get(PERSON)).toEqual({
      overtimeStandardMinutes: 600,
      overtimeMultiplierBp: 15000,
    });
    expect(out.get(ME)).toEqual({
      overtimeStandardMinutes: null,
      overtimeMultiplierBp: null,
    });
    expect(
      prisma.attendanceRuleOverride.findMany.mock.calls[0]?.[0],
    ).toMatchObject({ where: { agencyId: AGENCY, archivedAt: null } });
  });
});

describe('AttendanceRulesService.rulesOf', () => {
  it('is a 404 for a person outside the agency, and resolves nothing', async () => {
    const { service, prisma, settings } = setup();
    prisma.user.findFirst.mockResolvedValue(null);
    await expect(service.rulesOf(AGENCY, PERSON)).rejects.toThrow(
      'This person was not found.',
    );
    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      where: { id: PERSON, agencyId: AGENCY },
      select: { id: true, department: true, employeeType: true },
    });
    expect(settings.get).not.toHaveBeenCalled();
  });

  it('returns the person’s rules', async () => {
    const { service, prisma } = setup();
    prisma.user.findFirst.mockResolvedValue({
      id: PERSON,
      department: null,
      employeeType: 'FULL_TIME',
    });
    prisma.attendanceRuleOverride.findMany.mockResolvedValue([]);
    const rules = await service.rulesOf(AGENCY, PERSON);
    expect(rules.lunchAllowanceMinutes).toEqual({
      value: 60,
      scopeKind: 'AGENCY',
    });
  });
});

describe('AttendanceRulesService response mapping and write order', () => {
  it('maps a live row to null archive fields and an archived row to its ISO time and name', async () => {
    const { service, prisma } = setup();
    const archivedAt = new Date('2026-11-25T08:00:00.000Z');
    prisma.$transaction.mockResolvedValue([
      [
        row(),
        row({ archivedAt, archivedBy: { name: 'Deepa Owner' } }),
        row({ archivedAt, archivedBy: null }),
      ],
      3,
    ]);
    const out = await service.list(CALLER, { page: 1, pageSize: 25 });
    expect(out.items[0]).toMatchObject({
      archivedAt: null,
      archivedByName: null,
      createdAt: AT.toISOString(),
      createdByName: 'Deepa',
    });
    expect(out.items[1]).toMatchObject({
      archivedAt: archivedAt.toISOString(),
      archivedByName: 'Deepa Owner',
    });
    expect(out.items[2]).toMatchObject({
      archivedAt: archivedAt.toISOString(),
      archivedByName: null,
    });
  });

  it('shows the department label only for a department scope', async () => {
    const { service, prisma } = setup();
    prisma.$transaction.mockResolvedValue([
      [
        row({ scopeKind: 'DEPARTMENT', scopeLabel: 'Sales' }),
        row({ scopeKind: 'EMPLOYEE', scopeLabel: 'Sales', scopeUser: null }),
      ],
      2,
    ]);
    const out = await service.list(CALLER, { page: 1, pageSize: 25 });
    expect(out.items[0]?.department).toBe('Sales');
    expect(out.items[1]?.department).toBeNull();
  });

  it('archives the scope’s live set before it counts the agency’s live rows', async () => {
    vi.mocked(storedScope).mockResolvedValue(SALES);
    const s = setup({ live: 3 });
    s.prisma.$transaction.mockImplementation(
      async (fn: (t: unknown) => Promise<unknown>) => fn(s.tx),
    );
    await s.service.create(CALLER, {
      scopeKind: 'DEPARTMENT',
      department: 'Sales',
      lunchAllowanceMinutes: 45,
      reason: 'Field team',
    } as CreateAttendanceRuleDto);
    expect(
      s.tx.attendanceRuleOverride.updateMany.mock.invocationCallOrder[0],
    ).toBeLessThan(
      s.tx.attendanceRuleOverride.count.mock.invocationCallOrder[0] ?? 0,
    );
    expect(s.tx.attendanceRuleOverride.updateMany).toHaveBeenCalledWith({
      where: {
        agencyId: AGENCY,
        scopeKind: 'DEPARTMENT',
        scopeValue: 'sales',
        archivedAt: null,
      },
      data: { archivedAt: expect.any(Date), archivedById: ME },
    });
  });
});
