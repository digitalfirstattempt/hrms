import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { WEEKLY_OFF_OVERRIDES_MAX, type EmployeeType } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { LeavePolicyService } from './leave-policy.service.js';

const OWNER = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  role: 'BOSS',
} as const;
/** Deepa, as the rules are read for; the department varies per test. */
const deepa = (department: string | null = null) => ({
  id: 'u1',
  department,
  employeeType: 'INTERN' as const,
});
const TYPE = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const casual = {
  id: TYPE,
  name: 'Casual',
  paid: true,
  yearlyAllowanceDays: 10,
  carryForwardDays: 0,
  prorateFirstYear: false,
  appliesToEmployeeTypes: [] as EmployeeType[],
  compOff: false,
  active: true,
};

/** A prisma whose transaction runs its callback on the same mocks. */
function setup(
  over: {
    type?:
      | (Omit<typeof casual, 'yearlyAllowanceDays'> & {
          yearlyAllowanceDays: number | null;
        })
      | null;
    nameTaken?: boolean;
    policy?: { weeklyOffDays: number[] } | null;
    holiday?: { id: string; date: Date; name: string } | null;
    changes?: unknown[];
  } = {},
) {
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    leaveType: {
      findUnique: vi.fn().mockResolvedValue(over.type ?? null),
      findFirst: vi
        .fn()
        .mockResolvedValue(over.nameTaken ? { id: 'other' } : null),
      create: vi.fn().mockImplementation(({ data }) => ({
        ...casual,
        ...data,
      })),
      update: vi.fn().mockImplementation(({ data }) => ({
        ...casual,
        ...data,
      })),
    },
    holiday: {
      findUnique: vi
        .fn()
        .mockResolvedValue(
          over.holiday ? { departments: [], ...over.holiday } : null,
        ),
      create: vi.fn().mockImplementation(({ data }) => ({
        id: 'h1',
        ...data,
      })),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    leavePolicy: {
      findUnique: vi.fn().mockResolvedValue(
        over.policy
          ? {
              ...over.policy,
              updatedAt: new Date('2026-10-17T00:00:00Z'),
              updatedBy: {
                agencyId: '00000000-0000-4000-8000-000000000001',
                id: OWNER.id,
                name: 'Deepa',
                role: 'BOSS',
              },
            }
          : null,
      ),
      upsert: vi.fn().mockResolvedValue({}),
    },
    leavePolicyChange: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    $transaction: vi.fn((arg: unknown) =>
      Array.isArray(arg)
        ? Promise.all(arg)
        : (arg as (t: typeof tx) => unknown)(tx),
    ),
    leavePolicy: tx.leavePolicy,
    weeklyOffOverride: { findMany: vi.fn().mockResolvedValue([]) },
    leaveType: {
      findMany: vi.fn().mockResolvedValue([casual]),
      count: vi.fn().mockResolvedValue(1),
    },
    holiday: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    leavePolicyChange: {
      findMany: vi.fn().mockResolvedValue(over.changes ?? []),
      count: vi.fn().mockResolvedValue((over.changes ?? []).length),
    },
  };
  return {
    service: new LeavePolicyService(prisma as unknown as PrismaService),
    tx,
    prisma,
  };
}

describe('LeavePolicyService leave types', () => {
  it('creates a type and writes one audit row from nothing', async () => {
    const { service, tx } = setup();
    const created = await service.createType(OWNER, {
      name: 'Casual',
      paid: true,
      yearlyAllowanceDays: 10,
    });
    expect(created.name).toBe('Casual');
    expect(tx.leavePolicyChange.create).toHaveBeenCalledTimes(1);
    const data = tx.leavePolicyChange.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      subject: 'LEAVE_TYPE',
      label: 'Casual',
      agencyId: OWNER.agencyId,
      changedById: OWNER.id,
      toValue: { name: 'Casual', paid: true, yearlyAllowanceDays: 10 },
    });
    expect(data.fromValue).toBeUndefined();
  });

  it('refuses an allowance on an unpaid type (400), writing nothing', async () => {
    const { service, tx } = setup();
    await expect(
      service.createType(OWNER, {
        name: 'Loss of pay',
        paid: false,
        yearlyAllowanceDays: 5,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.leaveType.create).not.toHaveBeenCalled();
    expect(tx.leavePolicyChange.create).not.toHaveBeenCalled();
  });

  it('refuses a name already taken, ignoring case (409)', async () => {
    const { service, tx } = setup({ nameTaken: true });
    await expect(
      service.createType(OWNER, { name: 'casual', paid: true }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.leaveType.create).not.toHaveBeenCalled();
  });

  it('makes a comp-off type only paid and with no yearly allowance (T-2190)', async () => {
    const { service, tx } = setup();
    await expect(
      service.createType(OWNER, {
        name: 'Comp-off',
        paid: true,
        yearlyAllowanceDays: 5,
        compOff: true,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.createType(OWNER, {
        name: 'Comp-off',
        paid: false,
        compOff: true,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.leaveType.create).not.toHaveBeenCalled();
    const created = await service.createType(OWNER, {
      name: 'Comp-off',
      paid: true,
      compOff: true,
    });
    expect(created.compOff).toBe(true);
    expect(
      tx.leavePolicyChange.create.mock.calls[0][0].data.toValue,
    ).toMatchObject({ compOff: true, yearlyAllowanceDays: null });
  });

  it('refuses a second comp-off type in the agency (409, T-2190)', async () => {
    const { service, tx } = setup({ nameTaken: true });
    tx.leaveType.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'other' });
    await expect(
      service.createType(OWNER, {
        name: 'Comp-off 2',
        paid: true,
        compOff: true,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.leaveType.create).not.toHaveBeenCalled();
  });

  it('logs the before and after of an edit', async () => {
    const { service, tx } = setup({ type: casual });
    await service.updateType(OWNER, TYPE, { yearlyAllowanceDays: 12 });
    const data = tx.leavePolicyChange.create.mock.calls[0][0].data;
    expect(data.fromValue).toMatchObject({ yearlyAllowanceDays: 10 });
    expect(data.toValue).toMatchObject({ yearlyAllowanceDays: 12 });
  });

  it('writes nothing when an edit changes nothing', async () => {
    const { service, tx } = setup({ type: casual });
    await service.updateType(OWNER, TYPE, { name: 'Casual', active: true });
    expect(tx.leaveType.update).not.toHaveBeenCalled();
    expect(tx.leavePolicyChange.create).not.toHaveBeenCalled();
  });

  it('drops the allowance when a type is made unpaid', async () => {
    const { service, tx } = setup({ type: casual });
    await service.updateType(OWNER, TYPE, { paid: false });
    expect(tx.leaveType.update.mock.calls[0][0].data).toMatchObject({
      paid: false,
      yearlyAllowanceDays: null,
    });
  });

  it('creates a type with carry-forward, first-year pro-rating and employee types, sorted', async () => {
    const { service, tx } = setup();
    await service.createType(OWNER, {
      name: 'Casual',
      paid: true,
      yearlyAllowanceDays: 12,
      carryForwardDays: 5,
      prorateFirstYear: true,
      appliesToEmployeeTypes: ['INTERN', 'FULL_TIME'],
    });
    const data = tx.leaveType.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      carryForwardDays: 5,
      prorateFirstYear: true,
      appliesToEmployeeTypes: ['FULL_TIME', 'INTERN'],
    });
    expect(
      tx.leavePolicyChange.create.mock.calls[0][0].data.toValue,
    ).toMatchObject({
      carryForwardDays: 5,
      prorateFirstYear: true,
      appliesToEmployeeTypes: ['FULL_TIME', 'INTERN'],
    });
  });

  it('defaults a new type to no carry-forward, no pro-rating, every employee type', async () => {
    const { service, tx } = setup();
    await service.createType(OWNER, { name: 'Casual', paid: true });
    expect(tx.leaveType.create.mock.calls[0][0].data).toMatchObject({
      carryForwardDays: 0,
      prorateFirstYear: false,
      appliesToEmployeeTypes: [],
    });
  });

  it('refuses carry-forward or pro-rating without an allowance (400)', async () => {
    const { service, tx } = setup();
    await expect(
      service.createType(OWNER, {
        name: 'Casual',
        paid: true,
        carryForwardDays: 2,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.createType(OWNER, {
        name: 'Casual',
        paid: true,
        prorateFirstYear: true,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.leaveType.create).not.toHaveBeenCalled();
  });

  it('refuses a carry-forward over the allowance (400)', async () => {
    const { service, tx } = setup();
    await expect(
      service.createType(OWNER, {
        name: 'Casual',
        paid: true,
        yearlyAllowanceDays: 5,
        carryForwardDays: 6,
      }),
    ).rejects.toThrow(
      'Carry-forward can not be more than the yearly allowance.',
    );
    expect(tx.leaveType.create).not.toHaveBeenCalled();
  });

  it('drops carry-forward and pro-rating with the allowance, and refuses setting them without one', async () => {
    const withExtras = {
      ...casual,
      carryForwardDays: 4,
      prorateFirstYear: true,
    };
    const { service, tx } = setup({ type: withExtras });
    await service.updateType(OWNER, TYPE, { yearlyAllowanceDays: null });
    expect(tx.leaveType.update.mock.calls[0][0].data).toMatchObject({
      yearlyAllowanceDays: null,
      carryForwardDays: 0,
      prorateFirstYear: false,
    });
    const second = setup({ type: withExtras });
    await expect(
      second.service.updateType(OWNER, TYPE, {
        yearlyAllowanceDays: null,
        carryForwardDays: 2,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses lowering the allowance under the carry-forward (400)', async () => {
    const { service, tx } = setup({ type: { ...casual, carryForwardDays: 8 } });
    await expect(
      service.updateType(OWNER, TYPE, { yearlyAllowanceDays: 5 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.leaveType.update).not.toHaveBeenCalled();
  });

  it('logs a change of the extras and only that', async () => {
    const { service, tx } = setup({ type: casual });
    await service.updateType(OWNER, TYPE, {
      carryForwardDays: 3,
      appliesToEmployeeTypes: ['INTERN'],
    });
    const data = tx.leavePolicyChange.create.mock.calls[0][0].data;
    expect(data.fromValue).toMatchObject({
      carryForwardDays: 0,
      appliesToEmployeeTypes: [],
    });
    expect(data.toValue).toMatchObject({
      carryForwardDays: 3,
      appliesToEmployeeTypes: ['INTERN'],
    });
  });

  it('answers 404 for an unknown type', async () => {
    const { service } = setup({ type: null });
    await expect(
      service.updateType(OWNER, TYPE, { active: false }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses an update with a name taken by another type (409)', async () => {
    const { service } = setup({ type: casual, nameTaken: true });
    await expect(
      service.updateType(OWNER, TYPE, { name: 'Taken' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('allows removing yearly allowance cap by setting null', async () => {
    const { service, tx } = setup({ type: casual });
    await service.updateType(OWNER, TYPE, { yearlyAllowanceDays: null });
    expect(tx.leaveType.update.mock.calls[0][0].data).toMatchObject({
      yearlyAllowanceDays: null,
    });
  });

  it('creates an uncapped paid leave type with null allowance', async () => {
    const { service, tx } = setup();
    const created = await service.createType(OWNER, {
      name: 'Maternity',
      paid: true,
      yearlyAllowanceDays: null,
    });
    expect(created.name).toBe('Maternity');
    expect(tx.leaveType.create.mock.calls[0][0].data).toMatchObject({
      name: 'Maternity',
      paid: true,
      yearlyAllowanceDays: null,
    });
  });

  it('lists leave types with pagination and optional active/q filters', async () => {
    const { service, prisma } = setup();
    const res = await service.listTypes(OWNER, {
      page: 1,
      pageSize: 20,
      active: true,
      q: 'Cas',
    });
    expect(res.total).toBe(1);
    expect(res.items).toHaveLength(1);
    expect(prisma.leaveType.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          agencyId: OWNER.agencyId,
          active: true,
          name: { contains: 'Cas', mode: 'insensitive' },
        },
      }),
    );
  });
});

describe('LeavePolicyService holidays', () => {
  it('creates a holiday and writes an audit log row', async () => {
    const { service, tx } = setup({ holiday: null });
    const res = await service.createHoliday(OWNER, {
      date: '2026-12-25',
      name: 'Christmas',
    });
    expect(res).toEqual({
      id: 'h1',
      date: '2026-12-25',
      name: 'Christmas',
      departments: [],
    });
    expect(tx.leavePolicyChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        subject: 'HOLIDAY',
        subjectId: 'h1',
        toValue: { date: '2026-12-25', name: 'Christmas' },
        agencyId: OWNER.agencyId,
        changedById: OWNER.id,
      }),
    });
  });

  it('lists holidays filtered by year and query', async () => {
    const { service, prisma } = setup();
    prisma.holiday.findMany = vi.fn().mockResolvedValue([
      {
        id: 'h1',
        date: new Date('2026-01-26T00:00:00Z'),
        name: 'Republic Day',
      },
    ]);
    prisma.holiday.count = vi.fn().mockResolvedValue(1);

    const res = await service.listHolidays(OWNER, {
      page: 1,
      pageSize: 20,
      year: 2026,
      q: 'Republic',
    });
    expect(res.total).toBe(1);
    expect(res.items[0]).toEqual({
      id: 'h1',
      date: '2026-01-26',
      name: 'Republic Day',
    });
    expect(prisma.holiday.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          date: expect.objectContaining({
            gte: expect.any(Date),
            lte: expect.any(Date),
          }),
          name: { contains: 'Republic', mode: 'insensitive' },
        }),
      }),
    );
  });

  it('throws NotFoundException if holiday delete race finds no record', async () => {
    const { service, tx } = setup({
      holiday: {
        id: 'h0',
        date: new Date('2026-10-20T00:00:00Z'),
        name: 'Deepa day',
      },
    });
    tx.holiday.deleteMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.deleteHoliday(OWNER, 'h0')).rejects.toThrow(
      NotFoundException,
    );
  });
  it('refuses a second holiday on one date (409)', async () => {
    const { service } = setup({
      holiday: {
        id: 'h0',
        date: new Date('2026-10-20T00:00:00Z'),
        name: 'Deepa day',
      },
    });
    await expect(
      service.createHoliday(OWNER, { date: '2026-10-20', name: 'Again' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('logs a deleted holiday with its old value and nothing as the new one', async () => {
    const { service, tx } = setup({
      holiday: {
        id: 'h0',
        date: new Date('2026-10-20T00:00:00Z'),
        name: 'Deepa day',
      },
    });
    await service.deleteHoliday(OWNER, 'h0');
    const data = tx.leavePolicyChange.create.mock.calls[0][0].data;
    expect(data.fromValue).toEqual({ date: '2026-10-20', name: 'Deepa day' });
    expect(data.toValue).toBeUndefined();
  });

  it('answers 404 for a holiday that is gone', async () => {
    const { service } = setup({ holiday: null });
    await expect(service.deleteHoliday(OWNER, 'h0')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('LeavePolicyService weekly offs', () => {
  it('is Sunday until the Owner sets it', async () => {
    const { service } = setup({ policy: null });
    expect(await service.getWeeklyOffs(OWNER)).toEqual({
      days: [0],
      updatedAt: null,
      updatedBy: null,
    });
    expect(
      (await service.rules(OWNER.agencyId, '2026-10-01', '2026-10-31', deepa()))
        .weeklyOffs,
    ).toEqual([0]);
  });

  it('logs a change with day names, and writes nothing for the same set', async () => {
    const { service, tx } = setup({ policy: { weeklyOffDays: [0] } });
    await service.setWeeklyOffs(OWNER, [6, 0]);
    expect(tx.leavePolicyChange.create).toHaveBeenCalledTimes(1);
    expect(tx.leavePolicyChange.create.mock.calls[0][0].data).toMatchObject({
      subject: 'WEEKLY_OFF',
      fromValue: { days: [0], names: ['Sunday'] },
      toValue: { days: [0, 6], names: ['Sunday', 'Saturday'] },
    });

    tx.leavePolicyChange.create.mockClear();
    tx.leavePolicy.findUnique.mockResolvedValue({
      weeklyOffDays: [0, 6],
      updatedAt: new Date('2026-10-17T00:00:00Z'),
      updatedBy: {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: OWNER.id,
        name: 'Deepa',
        role: 'BOSS',
      },
    });
    await service.setWeeklyOffs(OWNER, [0, 6]);
    expect(tx.leavePolicyChange.create).not.toHaveBeenCalled();
  });
});

describe('LeavePolicyService rules and holiday calendar exceptions', () => {
  it('rules loads holidays in date range and maps to holiday Map', async () => {
    const { service, prisma } = setup({ policy: { weeklyOffDays: [0, 6] } });
    prisma.holiday.findMany = vi.fn().mockResolvedValue([
      {
        date: new Date('2026-10-02T00:00:00Z'),
        name: 'Gandhi Jayanti',
        departments: [],
      },
      {
        date: new Date('2026-10-31T00:00:00Z'),
        name: 'Diwali',
        departments: [],
      },
    ]);

    const rules = await service.rules(
      OWNER.agencyId,
      '2026-10-01',
      '2026-10-31',
      deepa(),
    );
    expect(rules.weeklyOffs).toEqual([0, 6]);
    expect(rules.holidays.get('2026-10-02')).toBe('Gandhi Jayanti');
    expect(rules.holidays.get('2026-10-31')).toBe('Diwali');
    expect(rules.holidays.has('2026-10-15')).toBe(false);
  });

  it('rules uses tx client when provided', async () => {
    const { service } = setup();
    const customTx = {
      leavePolicy: {
        findUnique: vi.fn().mockResolvedValue({ weeklyOffDays: [0] }),
      },
      weeklyOffOverride: { findMany: vi.fn().mockResolvedValue([]) },
      holiday: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const rules = await service.rules(
      OWNER.agencyId,
      '2026-12-01',
      '2026-12-31',
      deepa(),
      customTx as never,
    );
    expect(customTx.leavePolicy.findUnique).toHaveBeenCalled();
    expect(customTx.holiday.findMany).toHaveBeenCalled();
    expect(customTx.weeklyOffOverride.findMany).toHaveBeenCalled();
    expect(rules.weeklyOffs).toEqual([0]);
  });
});

describe('LeavePolicyService change log (T-762)', () => {
  const row = (over: Record<string, unknown>) => ({
    id: 'c1',
    subject: 'LEAVE_TYPE',
    label: 'Casual',
    fromValue: null,
    toValue: null,
    changedBy: {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: OWNER.id,
      name: 'Deepa',
      role: 'BOSS',
    },
    createdAt: new Date('2026-10-17T05:00:00Z'),
    ...over,
  });

  it('lists the changes newest first, each with its action and what moved', async () => {
    const { service, prisma } = setup({
      changes: [
        row({
          id: 'c2',
          fromValue: {
            name: 'Casual',
            paid: true,
            yearlyAllowanceDays: 10,
            active: true,
          },
          toValue: {
            name: 'Casual',
            paid: true,
            yearlyAllowanceDays: 12,
            active: true,
          },
        }),
        row({
          id: 'c1',
          subject: 'HOLIDAY',
          label: '1 Jan 2040: New Year',
          toValue: { date: '2040-01-01', name: 'New Year' },
        }),
      ],
    });
    const page = await service.changes(OWNER, { page: 1, pageSize: 20 });
    expect(page).toMatchObject({ total: 2, page: 1, pageSize: 20 });
    expect(page.items).toEqual([
      {
        id: 'c2',
        subject: 'LEAVE_TYPE',
        action: 'UPDATED',
        label: 'Casual',
        details: ['Yearly allowance changed from 10 days to 12 days'],
        changedBy: {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: OWNER.id,
          name: 'Deepa',
          role: 'BOSS',
        },
        createdAt: '2026-10-17T05:00:00.000Z',
      },
      expect.objectContaining({
        id: 'c1',
        subject: 'HOLIDAY',
        action: 'CREATED',
        details: [],
      }),
    ]);
    expect(prisma.leavePolicyChange.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { agencyId: OWNER.agencyId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    );
  });

  it('keeps one subject when asked and reads a removal as DELETED', async () => {
    const { service, prisma } = setup({
      changes: [
        row({
          subject: 'HOLIDAY',
          fromValue: { date: '2040-01-01', name: 'New Year' },
        }),
      ],
    });
    const page = await service.changes(OWNER, {
      page: 1,
      pageSize: 20,
      subject: 'HOLIDAY',
    });
    expect(page.items[0].action).toBe('DELETED');
    expect(prisma.leavePolicyChange.count).toHaveBeenCalledWith({
      where: { agencyId: OWNER.agencyId, subject: 'HOLIDAY' },
    });
  });
});

describe('LeavePolicyService lists and edge edits (T-762)', () => {
  it('lists every type when no filter is given', async () => {
    const { service, prisma } = setup();
    await service.listTypes(OWNER, { page: 2, pageSize: 5 });
    expect(prisma.leaveType.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { agencyId: OWNER.agencyId },
        skip: 5,
        take: 5,
      }),
    );
    expect(prisma.leaveType.count).toHaveBeenCalledWith({
      where: { agencyId: OWNER.agencyId },
    });
  });

  it('lists holidays of one year, narrowed by name', async () => {
    const { service, prisma } = setup();
    await service.listHolidays(OWNER, {
      page: 1,
      pageSize: 20,
      year: 2040,
      q: 'new',
    });
    const where = prisma.holiday.findMany.mock.calls[0][0].where;
    expect(where.name).toEqual({ contains: 'new', mode: 'insensitive' });
    expect(where.date.gte.toISOString()).toBe('2040-01-01T00:00:00.000Z');
    expect(where.date.lte.toISOString()).toBe('2040-12-31T00:00:00.000Z');
  });

  it('lists every holiday when no year is given', async () => {
    const { service, prisma } = setup();
    await service.listHolidays(OWNER, { page: 1, pageSize: 20 });
    expect(prisma.holiday.findMany.mock.calls[0][0].where).toEqual({
      agencyId: OWNER.agencyId,
    });
  });

  it('stores the first weekly-off set even when it equals the Sunday default, with no log row', async () => {
    const { service, tx } = setup({ policy: null });
    await service.setWeeklyOffs(OWNER, [0]);
    expect(tx.leavePolicy.upsert).toHaveBeenCalledTimes(1);
    expect(tx.leavePolicyChange.create).not.toHaveBeenCalled();
  });

  it('writes nothing when an edit only reorders the employee types it already has', async () => {
    const { service, tx } = setup({
      type: { ...casual, appliesToEmployeeTypes: ['FULL_TIME', 'INTERN'] },
    });
    await service.updateType(OWNER, TYPE, {
      appliesToEmployeeTypes: ['INTERN', 'FULL_TIME'],
    });
    expect(tx.leaveType.update).not.toHaveBeenCalled();
    expect(tx.leavePolicyChange.create).not.toHaveBeenCalled();
  });

  it('turns carry-forward and pro-rating on and off on a type that has an allowance', async () => {
    const { service, tx } = setup({ type: casual });
    await service.updateType(OWNER, TYPE, {
      carryForwardDays: 10,
      prorateFirstYear: true,
    });
    expect(tx.leaveType.update.mock.calls[0][0].data).toMatchObject({
      yearlyAllowanceDays: 10,
      carryForwardDays: 10,
      prorateFirstYear: true,
    });
    const off = setup({
      type: { ...casual, carryForwardDays: 10, prorateFirstYear: true },
    });
    await off.service.updateType(OWNER, TYPE, {
      carryForwardDays: 0,
      prorateFirstYear: false,
    });
    expect(off.tx.leaveType.update.mock.calls[0][0].data).toMatchObject({
      carryForwardDays: 0,
      prorateFirstYear: false,
    });
  });

  it('keeps an old type as it is when an edit names only its use', async () => {
    const { service, tx } = setup({
      type: { ...casual, carryForwardDays: 3, prorateFirstYear: true },
    });
    await service.updateType(OWNER, TYPE, { active: false });
    expect(tx.leaveType.update.mock.calls[0][0].data).toMatchObject({
      carryForwardDays: 3,
      prorateFirstYear: true,
      active: false,
    });
  });

  it('refuses a carry-forward over the allowance in one edit (400)', async () => {
    const { service, tx } = setup({ type: casual });
    await expect(
      service.updateType(OWNER, TYPE, { carryForwardDays: 11 }),
    ).rejects.toThrow(
      'Carry-forward can not be more than the yearly allowance.',
    );
    expect(tx.leaveType.update).not.toHaveBeenCalled();
  });

  it('refuses an allowance on an unpaid type that also carries (400), writing nothing', async () => {
    const { service, tx } = setup({ type: casual });
    await expect(
      service.updateType(OWNER, TYPE, { paid: false, yearlyAllowanceDays: 5 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.leaveType.update).not.toHaveBeenCalled();
  });
});

describe('LeavePolicyService null clears and the log search (T-762)', () => {
  const loaded = {
    ...casual,
    carryForwardDays: 4,
    prorateFirstYear: true,
    appliesToEmployeeTypes: ['INTERN'] as EmployeeType[],
  };

  it.each([
    ['carry-forward', { carryForwardDays: null }, { carryForwardDays: 0 }],
    ['pro-rating', { prorateFirstYear: null }, { prorateFirstYear: false }],
    [
      'employee types',
      { appliesToEmployeeTypes: null },
      { appliesToEmployeeTypes: [] },
    ],
  ])(
    'clears %s with null instead of ignoring it',
    async (_what, dto, written) => {
      const { service, tx } = setup({ type: loaded });
      await service.updateType(OWNER, TYPE, dto as never);
      expect(tx.leaveType.update.mock.calls[0][0].data).toMatchObject(written);
      expect(tx.leavePolicyChange.create).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps what a field left out already had', async () => {
    const { service, tx } = setup({ type: loaded });
    await service.updateType(OWNER, TYPE, { name: 'Casual 2' });
    expect(tx.leaveType.update.mock.calls[0][0].data).toMatchObject({
      carryForwardDays: 4,
      prorateFirstYear: true,
      appliesToEmployeeTypes: ['INTERN'],
    });
  });

  it('writes nothing when null clears what was already clear', async () => {
    const { service, tx } = setup({ type: casual });
    await service.updateType(OWNER, TYPE, {
      carryForwardDays: null,
      prorateFirstYear: null,
      appliesToEmployeeTypes: null,
    } as never);
    expect(tx.leaveType.update).not.toHaveBeenCalled();
  });

  it('searches the change log by label, ignoring case, with its subject', async () => {
    const { service, prisma } = setup();
    await service.changes(OWNER, {
      page: 1,
      pageSize: 20,
      q: 'casual',
      subject: 'LEAVE_TYPE',
    });
    expect(prisma.leavePolicyChange.findMany.mock.calls[0][0].where).toEqual({
      agencyId: OWNER.agencyId,
      subject: 'LEAVE_TYPE',
      label: { contains: 'casual', mode: 'insensitive' },
    });
    expect(prisma.leavePolicyChange.count).toHaveBeenCalledWith({
      where: {
        agencyId: OWNER.agencyId,
        subject: 'LEAVE_TYPE',
        label: { contains: 'casual', mode: 'insensitive' },
      },
    });
  });

  it('takes the exclusive type lock for every type edit', async () => {
    const { service, tx } = setup({ type: casual });
    await service.updateType(OWNER, TYPE, { active: false });
    expect(String(tx.$executeRaw.mock.calls[0][0])).toContain(
      'pg_advisory_xact_lock(hashtext',
    );
  });
});

describe('LeavePolicyService comp-off, names and holiday departments (r2-23)', () => {
  const compOffType = {
    ...casual,
    name: 'Comp-off',
    yearlyAllowanceDays: null,
    compOff: true,
  };

  it('refuses an edit that makes a second type comp-off (409), writing nothing', async () => {
    const { service, tx } = setup({ type: casual });
    tx.leaveType.findFirst.mockResolvedValue({ id: 'other' });
    await expect(
      service.updateType(OWNER, TYPE, {
        compOff: true,
        yearlyAllowanceDays: null,
      }),
    ).rejects.toThrow(
      new ConflictException(
        'There is already a comp-off leave type. Turn it off there first.',
      ),
    );
    expect(tx.leaveType.findFirst).toHaveBeenCalledWith({
      where: {
        agencyId: OWNER.agencyId,
        compOff: true,
        id: { not: TYPE },
      },
      select: { id: true },
    });
    expect(tx.leaveType.update).not.toHaveBeenCalled();
    expect(tx.leavePolicyChange.create).not.toHaveBeenCalled();
  });

  it('makes a type comp-off when no other one is, scoping the check to the agency', async () => {
    const { service, tx } = setup({ type: casual });
    const saved = await service.updateType(OWNER, TYPE, {
      compOff: true,
      yearlyAllowanceDays: null,
    });
    expect(saved.compOff).toBe(true);
    expect(tx.leaveType.update.mock.calls[0][0].where).toEqual({
      id: TYPE,
      agencyId: OWNER.agencyId,
    });
    expect(tx.leavePolicyChange.create.mock.calls[0][0].data).toMatchObject({
      fromValue: { compOff: false },
      toValue: { compOff: true },
    });
  });

  it('skips the comp-off check when the type already is comp-off', async () => {
    const { service, tx } = setup({ type: compOffType });
    await service.updateType(OWNER, TYPE, { name: 'Renamed' });
    // only the name check ran: no query for a comp-off type
    expect(tx.leaveType.findFirst).toHaveBeenCalledTimes(1);
    const where = tx.leaveType.findFirst.mock.calls[0][0].where;
    expect(where).not.toHaveProperty('compOff');
    expect(where).toMatchObject({
      agencyId: OWNER.agencyId,
      name: { equals: 'Renamed', mode: 'insensitive' },
      id: { not: TYPE },
    });
    expect(tx.leaveType.update.mock.calls[0][0].data).toMatchObject({
      name: 'Renamed',
      compOff: true,
    });
  });

  it('refuses turning a comp-off type unpaid (400), writing nothing', async () => {
    const { service, tx } = setup({ type: compOffType });
    await expect(
      service.updateType(OWNER, TYPE, { paid: false }),
    ).rejects.toThrow(/comp-off leave type is paid/);
    expect(tx.leaveType.update).not.toHaveBeenCalled();
    expect(tx.leavePolicyChange.create).not.toHaveBeenCalled();
  });

  it.each([
    ['a yearly allowance', { yearlyAllowanceDays: 10 }],
    ['carry-forward', { yearlyAllowanceDays: 10, carryForwardDays: 2 }],
    ['first-year pro-rating', { prorateFirstYear: true }],
  ])('refuses a comp-off type created with %s (400)', async (_what, extra) => {
    const { service, tx } = setup();
    await expect(
      service.createType(OWNER, {
        name: 'Comp-off',
        paid: true,
        compOff: true,
        ...extra,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.leaveType.create).not.toHaveBeenCalled();
    expect(tx.leavePolicyChange.create).not.toHaveBeenCalled();
  });

  it('renaming only by letter case checks the name against other types, not itself', async () => {
    const { service, tx } = setup({ type: casual });
    const saved = await service.updateType(OWNER, TYPE, { name: 'casual' });
    expect(saved.name).toBe('casual');
    expect(tx.leaveType.findFirst).toHaveBeenCalledWith({
      where: {
        agencyId: OWNER.agencyId,
        name: { equals: 'casual', mode: 'insensitive' },
        id: { not: TYPE },
      },
      select: { id: true },
    });
    expect(tx.leaveType.update).toHaveBeenCalledTimes(1);
  });

  it('reads the type by id and agency, so another agency sees 404', async () => {
    const { service, tx } = setup({ type: null });
    await expect(
      service.updateType(OWNER, TYPE, { name: 'X' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.leaveType.findUnique).toHaveBeenCalledWith({
      where: { id: TYPE, agencyId: OWNER.agencyId },
      select: expect.any(Object),
    });
  });

  it('returns the current row and writes nothing for an empty edit', async () => {
    const { service, tx } = setup({ type: casual });
    const same = await service.updateType(OWNER, TYPE, {});
    expect(same).toEqual(casual);
    expect(tx.leaveType.update).not.toHaveBeenCalled();
    expect(tx.leavePolicyChange.create).not.toHaveBeenCalled();
  });

  it('keeps a type with no allowance capless when only its name changes', async () => {
    const capless = { ...casual, yearlyAllowanceDays: null };
    const { service, tx } = setup({ type: capless });
    await service.updateType(OWNER, TYPE, { name: 'Casual 2' });
    expect(tx.leaveType.update.mock.calls[0][0].data).toMatchObject({
      name: 'Casual 2',
      yearlyAllowanceDays: null,
      carryForwardDays: 0,
      prorateFirstYear: false,
    });
  });

  it('drops carry-forward and pro-rating when an unpaid edit removes the allowance', async () => {
    const carrying = {
      ...casual,
      carryForwardDays: 3,
      prorateFirstYear: true,
    };
    const { service, tx } = setup({ type: carrying });
    await service.updateType(OWNER, TYPE, { paid: false });
    expect(tx.leaveType.update.mock.calls[0][0].data).toMatchObject({
      paid: false,
      yearlyAllowanceDays: null,
      carryForwardDays: 0,
      prorateFirstYear: false,
    });
    expect(
      tx.leavePolicyChange.create.mock.calls[0][0].data.fromValue,
    ).toMatchObject({ carryForwardDays: 3, prorateFirstYear: true });
  });

  it('lists only inactive types for active=false, and no active term when it is left out', async () => {
    const { service, prisma } = setup();
    await service.listTypes(OWNER, { page: 1, pageSize: 20, active: false });
    expect(prisma.leaveType.findMany.mock.calls[0][0].where).toEqual({
      agencyId: OWNER.agencyId,
      active: false,
    });
    expect(prisma.leaveType.count).toHaveBeenLastCalledWith({
      where: { agencyId: OWNER.agencyId, active: false },
    });
    await service.listTypes(OWNER, { page: 1, pageSize: 20 });
    expect(prisma.leaveType.findMany.mock.calls[1][0].where).toEqual({
      agencyId: OWNER.agencyId,
    });
  });

  it('collapses holiday departments that differ by case or spacing and drops empty ones', async () => {
    const { service, tx } = setup({ holiday: null });
    const res = await service.createHoliday(OWNER, {
      date: '2026-12-25',
      name: 'Christmas',
      departments: ['Sales', '  sales ', '', 'HR'],
    });
    expect(tx.holiday.create.mock.calls[0][0].data.departments).toEqual([
      'Sales',
      'HR',
    ]);
    expect(res.departments).toEqual(['Sales', 'HR']);
    expect(tx.leavePolicyChange.create.mock.calls[0][0].data.toValue).toEqual({
      date: '2026-12-25',
      name: 'Christmas',
      departments: ['Sales', 'HR'],
    });
  });

  it('writes no departments key in the audit value of a holiday for everyone', async () => {
    const { service, tx } = setup({ holiday: null });
    await service.createHoliday(OWNER, {
      date: '2026-12-25',
      name: 'Christmas',
      departments: [],
    });
    const toValue = tx.leavePolicyChange.create.mock.calls[0][0].data.toValue;
    expect(toValue).toEqual({ date: '2026-12-25', name: 'Christmas' });
    expect(toValue).not.toHaveProperty('departments');
  });

  it('locks the agency holidays and looks the date up inside the agency', async () => {
    const { service, tx } = setup({ holiday: null });
    await service.createHoliday(OWNER, { date: '2026-12-25', name: 'X' });
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.holiday.findUnique.mock.calls[0][0].where).toEqual({
      agencyId_date: {
        agencyId: OWNER.agencyId,
        date: new Date('2026-12-25T00:00:00Z'),
      },
    });
  });

  it('lists holidays with no year and no query under the agency alone, and maps dates', async () => {
    const { service, prisma } = setup();
    prisma.holiday.findMany.mockResolvedValue([
      {
        id: 'h1',
        date: new Date('2026-01-26T00:00:00Z'),
        name: 'Republic Day',
        departments: ['Sales'],
      },
    ]);
    prisma.holiday.count.mockResolvedValue(1);
    const res = await service.listHolidays(OWNER, { page: 3, pageSize: 10 });
    const args = prisma.holiday.findMany.mock.calls[0][0];
    expect(args.where).toEqual({ agencyId: OWNER.agencyId });
    expect(args.skip).toBe(20);
    expect(args.take).toBe(10);
    expect(prisma.holiday.count).toHaveBeenCalledWith({
      where: { agencyId: OWNER.agencyId },
    });
    expect(res).toEqual({
      items: [
        {
          id: 'h1',
          date: '2026-01-26',
          name: 'Republic Day',
          departments: ['Sales'],
        },
      ],
      total: 1,
      page: 3,
      pageSize: 10,
    });
  });

  it('deletes a holiday inside the caller agency', async () => {
    const { service, tx } = setup({
      holiday: { id: 'h1', date: new Date('2026-12-25T00:00:00Z'), name: 'X' },
    });
    await service.deleteHoliday(OWNER, 'h1');
    expect(tx.holiday.findUnique.mock.calls[0][0].where).toEqual({
      id: 'h1',
      agencyId: OWNER.agencyId,
    });
    expect(tx.holiday.deleteMany).toHaveBeenCalledWith({
      where: { id: 'h1', agencyId: OWNER.agencyId },
    });
  });
});

describe('LeavePolicyService day rules, change log and weekly offs (r2-23)', () => {
  const holidays = [
    {
      date: new Date('2026-12-25T00:00:00Z'),
      name: 'Christmas',
      departments: [],
    },
    {
      date: new Date('2026-12-26T00:00:00Z'),
      name: 'Sales kickoff',
      departments: ['Sales'],
    },
  ];

  it('adds the holidays of the department on top of those for everyone', async () => {
    const { service, prisma } = setup();
    prisma.holiday.findMany.mockResolvedValue(holidays);
    const sales = await service.rules(
      OWNER.agencyId,
      '2026-12-01',
      '2026-12-31',
      deepa(' sales '),
    );
    expect([...sales.holidays.entries()]).toEqual([
      ['2026-12-25', 'Christmas'],
      ['2026-12-26', 'Sales kickoff'],
    ]);
    const none = await service.rules(
      OWNER.agencyId,
      '2026-12-01',
      '2026-12-31',
      deepa(),
    );
    expect([...none.holidays.keys()]).toEqual(['2026-12-25']);
    const other = await service.rules(
      OWNER.agencyId,
      '2026-12-01',
      '2026-12-31',
      deepa('HR'),
    );
    expect([...other.holidays.keys()]).toEqual(['2026-12-25']);
  });

  it('gives a person the weekly offs of their most specific scope, else the agency days (T-2331a)', async () => {
    const { service, prisma } = setup({ policy: { weeklyOffDays: [0] } });
    prisma.weeklyOffOverride.findMany.mockResolvedValue([
      { scopeKind: 'DEPARTMENT', scopeValue: 'sales', weeklyOffDays: [5] },
      { scopeKind: 'EMPLOYEE', scopeValue: 'u2', weeklyOffDays: [] },
    ]);
    const read = async (person: ReturnType<typeof deepa>) =>
      (await service.rules(OWNER.agencyId, '2026-12-01', '2026-12-31', person))
        .weeklyOffs;
    expect(await read(deepa('Sales'))).toEqual([5]);
    expect(await read({ ...deepa('Sales'), id: 'u2' })).toEqual([]);
    expect(await read(deepa('HR'))).toEqual([0]);
    // Only this agency's rows in force, and never an unbounded read.
    expect(prisma.weeklyOffOverride.findMany).toHaveBeenCalledWith({
      where: { agencyId: OWNER.agencyId, archivedAt: null },
      select: { scopeKind: true, scopeValue: true, weeklyOffDays: true },
      take: WEEKLY_OFF_OVERRIDES_MAX,
    });
  });

  it('falls back to the shipped weekly offs and reads in the agency and range', async () => {
    const { service, prisma } = setup({ policy: null });
    prisma.holiday.findMany.mockResolvedValue(holidays);
    const rules = await service.agencyRules(
      OWNER.agencyId,
      '2026-12-01',
      '2026-12-31',
    );
    expect(rules.weeklyOffs).toEqual([0]);
    expect(rules.holidays.get('2026-12-26')).toEqual({
      name: 'Sales kickoff',
      departments: ['Sales'],
    });
    expect(prisma.holiday.findMany).toHaveBeenCalledWith({
      where: {
        agencyId: OWNER.agencyId,
        date: {
          gte: new Date('2026-12-01T00:00:00Z'),
          lte: new Date('2026-12-31T00:00:00Z'),
        },
      },
      select: { date: true, name: true, departments: true },
    });
    expect(prisma.leavePolicy.findUnique).toHaveBeenCalledWith({
      where: {
        agencyId_singleton: { agencyId: OWNER.agencyId, singleton: true },
      },
      select: { weeklyOffDays: true },
    });
  });

  it('lists the change log under the agency alone with no filters, sharing the where with the count', async () => {
    const { service, prisma } = setup();
    await service.changes(OWNER, { page: 2, pageSize: 5 });
    const args = prisma.leavePolicyChange.findMany.mock.calls[0][0];
    expect(args.where).toEqual({ agencyId: OWNER.agencyId });
    expect(args.skip).toBe(5);
    expect(args.take).toBe(5);
    expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
    expect(prisma.leavePolicyChange.count).toHaveBeenCalledWith({
      where: { agencyId: OWNER.agencyId },
    });
  });

  it('filters the change log by subject alone', async () => {
    const { service, prisma } = setup();
    await service.changes(OWNER, { page: 1, pageSize: 20, subject: 'HOLIDAY' });
    expect(prisma.leavePolicyChange.findMany.mock.calls[0][0].where).toEqual({
      agencyId: OWNER.agencyId,
      subject: 'HOLIDAY',
    });
  });

  it('stores a first weekly-off set sorted, naming the days, from the Sunday default', async () => {
    const { service, tx } = setup({ policy: null });
    await service.setWeeklyOffs(OWNER, [5, 0, 6]);
    expect(tx.leavePolicy.upsert).toHaveBeenCalledWith({
      where: {
        agencyId_singleton: { agencyId: OWNER.agencyId, singleton: true },
      },
      create: {
        agencyId: OWNER.agencyId,
        singleton: true,
        weeklyOffDays: [0, 5, 6],
        updatedById: OWNER.id,
      },
      update: { weeklyOffDays: [0, 5, 6], updatedById: OWNER.id },
    });
    expect(tx.leavePolicyChange.create.mock.calls[0][0].data).toEqual({
      subject: 'WEEKLY_OFF',
      label: 'Weekly offs',
      fromValue: { days: [0], names: ['Sunday'] },
      toValue: { days: [0, 5, 6], names: ['Sunday', 'Friday', 'Saturday'] },
      agencyId: OWNER.agencyId,
      changedById: OWNER.id,
    });
    expect(String(tx.$executeRaw.mock.calls[0][0])).toContain(
      'pg_advisory_xact_lock',
    );
  });
});
