import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import type { ListHolidaysQuery } from './dto/holiday.dto.js';
import type { ListLeaveTypesQuery } from './dto/leave-type.dto.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { LeavePolicyService } from './leave-policy.service.js';

const OWNER = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  role: 'BOSS',
} as const;
const TYPE = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const casual = {
  id: TYPE,
  name: 'Casual',
  paid: true,
  yearlyAllowanceDays: 10,
  active: true,
};

/** A prisma whose transaction runs its callback on the same mocks. */
function setup(
  over: {
    type?: typeof casual | null;
    nameTaken?: boolean;
    policy?: { weeklyOffDays: number[] } | null;
    holiday?: { id: string; date: Date; name: string } | null;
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
      findUnique: vi.fn().mockResolvedValue(over.holiday ?? null),
      create: vi.fn().mockImplementation(({ data }) => ({
        id: 'h1',
        ...data,
      })),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    leavePolicy: {
      findFirst: vi.fn().mockResolvedValue(
        over.policy
          ? {
              ...over.policy,
              updatedAt: new Date('2026-10-17T00:00:00Z'),
              updatedBy: { id: OWNER.id, name: 'Deepa', role: 'BOSS' },
            }
          : null,
      ),
      upsert: vi.fn().mockResolvedValue({}),
    },
    leavePolicyChange: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    leavePolicy: tx.leavePolicy,
    holiday: { findMany: vi.fn().mockResolvedValue([]) },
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

  it('answers 404 for an unknown type', async () => {
    const { service } = setup({ type: null });
    await expect(
      service.updateType(OWNER, TYPE, { active: false }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('LeavePolicyService holidays', () => {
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
    expect(await service.getWeeklyOffs()).toEqual({
      days: [0],
      updatedAt: null,
      updatedBy: null,
    });
    expect(
      (await service.rules('2026-10-01', '2026-10-31')).weeklyOffs,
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
    tx.leavePolicy.findFirst.mockResolvedValue({
      weeklyOffDays: [0, 6],
      updatedAt: new Date('2026-10-17T00:00:00Z'),
      updatedBy: { id: OWNER.id, name: 'Deepa', role: 'BOSS' },
    });
    await service.setWeeklyOffs(OWNER, [0, 6]);
    expect(tx.leavePolicyChange.create).not.toHaveBeenCalled();
  });
});

describe('LeavePolicyService lists', () => {
  function readService() {
    const prisma = {
      $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
      leaveType: {
        findMany: vi.fn().mockResolvedValue([casual]),
        count: vi.fn().mockResolvedValue(1),
      },
      holiday: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
    };
    return {
      service: new LeavePolicyService(prisma as unknown as PrismaService),
      prisma,
    };
  }

  it('filters leave types by active flag and name, and pages them', async () => {
    const { service, prisma } = readService();
    const page = await service.listTypes({
      page: 2,
      pageSize: 5,
      active: false,
      q: 'cas',
    } as ListLeaveTypesQuery);
    expect(prisma.leaveType.findMany.mock.calls[0][0]).toMatchObject({
      where: { active: false, name: { contains: 'cas', mode: 'insensitive' } },
      skip: 5,
      take: 5,
    });
    expect(page).toEqual({ items: [casual], total: 1, page: 2, pageSize: 5 });
  });

  it('lists every leave type when no filter is given', async () => {
    const { service, prisma } = readService();
    await service.listTypes({ page: 1, pageSize: 20 } as ListLeaveTypesQuery);
    expect(prisma.leaveType.findMany.mock.calls[0][0].where).toEqual({});
  });

  it('filters holidays to one calendar year and by name', async () => {
    const { service, prisma } = readService();
    await service.listHolidays({
      page: 1,
      pageSize: 20,
      year: 2026,
      q: 'Diwali',
    } as ListHolidaysQuery);
    expect(prisma.holiday.findMany.mock.calls[0][0].where).toEqual({
      date: {
        gte: new Date('2026-01-01T00:00:00.000Z'),
        lte: new Date('2026-12-31T00:00:00.000Z'),
      },
      name: { contains: 'Diwali', mode: 'insensitive' },
    });
  });

  it('returns holiday dates as YYYY-MM-DD with no filter', async () => {
    const { service, prisma } = readService();
    prisma.holiday.findMany.mockResolvedValue([
      { id: 'h1', date: new Date('2026-10-20T00:00:00Z'), name: 'Deepa day' },
    ]);
    prisma.holiday.count.mockResolvedValue(1);
    const page = await service.listHolidays({
      page: 1,
      pageSize: 20,
    } as ListHolidaysQuery);
    expect(prisma.holiday.findMany.mock.calls[0][0].where).toEqual({});
    expect(page).toEqual({
      items: [{ id: 'h1', date: '2026-10-20', name: 'Deepa day' }],
      total: 1,
      page: 1,
      pageSize: 20,
    });
  });
});

describe('LeavePolicyService edge rules', () => {
  it('creates an unpaid type with no allowance', async () => {
    const { service, tx } = setup();
    await service.createType(OWNER, { name: 'Loss of pay', paid: false });
    expect(tx.leaveType.create.mock.calls[0][0].data).toMatchObject({
      paid: false,
      yearlyAllowanceDays: null,
    });
  });

  it('refuses an allowance on an unpaid edit, writing nothing', async () => {
    const { service, tx } = setup({ type: casual });
    await expect(
      service.updateType(OWNER, TYPE, { paid: false, yearlyAllowanceDays: 4 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.leaveType.update).not.toHaveBeenCalled();
    expect(tx.leavePolicyChange.create).not.toHaveBeenCalled();
  });

  it('accepts an unpaid edit that clears the allowance explicitly', async () => {
    const { service, tx } = setup({ type: casual });
    await service.updateType(OWNER, TYPE, {
      paid: false,
      yearlyAllowanceDays: null,
    });
    expect(tx.leaveType.update.mock.calls[0][0].data).toMatchObject({
      paid: false,
      yearlyAllowanceDays: null,
    });
  });

  it('refuses renaming a type to a name another type holds (409)', async () => {
    const { service, tx } = setup({ type: casual, nameTaken: true });
    await expect(
      service.updateType(OWNER, TYPE, { name: 'Earned' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.leaveType.findFirst.mock.calls[0][0].where.id).toEqual({
      not: TYPE,
    });
    expect(tx.leaveType.update).not.toHaveBeenCalled();
  });

  it('renames a type to a free name and logs the old and new name', async () => {
    const { service, tx } = setup({ type: casual });
    const saved = await service.updateType(OWNER, TYPE, { name: 'Earned' });
    expect(saved.name).toBe('Earned');
    expect(tx.leaveType.findFirst).toHaveBeenCalledTimes(1);
    const data = tx.leavePolicyChange.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      label: 'Earned',
      fromValue: { name: 'Casual' },
      toValue: { name: 'Earned' },
    });
  });

  it('deactivates a type and logs the change', async () => {
    const { service, tx } = setup({ type: casual });
    await service.updateType(OWNER, TYPE, { active: false });
    expect(tx.leaveType.update.mock.calls[0][0].data).toMatchObject({
      active: false,
    });
    expect(tx.leavePolicyChange.create.mock.calls[0][0].data).toMatchObject({
      fromValue: { active: true },
      toValue: { active: false },
    });
  });

  it('refuses a holiday date that another request took first, writing nothing', async () => {
    const { service, tx } = setup({
      holiday: { id: 'h0', date: new Date('2026-10-20T00:00:00Z'), name: 'X' },
    });
    await expect(
      service.createHoliday(OWNER, { date: '2026-10-20', name: 'Again' }),
    ).rejects.toThrow('20 Oct 2026 is already a holiday (X).');
    expect(tx.holiday.create).not.toHaveBeenCalled();
    expect(tx.leavePolicyChange.create).not.toHaveBeenCalled();
  });

  it('logs a new holiday with its date and name', async () => {
    const { service, tx } = setup();
    const created = await service.createHoliday(OWNER, {
      date: '2026-11-08',
      name: 'Diwali',
    });
    expect(created).toEqual({ id: 'h1', date: '2026-11-08', name: 'Diwali' });
    expect(tx.leavePolicyChange.create.mock.calls[0][0].data).toMatchObject({
      subject: 'HOLIDAY',
      toValue: { date: '2026-11-08', name: 'Diwali' },
    });
  });

  it('answers 404 and writes no audit row when the holiday vanishes mid-delete', async () => {
    const { service, tx } = setup({
      holiday: { id: 'h0', date: new Date('2026-10-20T00:00:00Z'), name: 'X' },
    });
    tx.holiday.deleteMany.mockResolvedValue({ count: 0 });
    await expect(service.deleteHoliday(OWNER, 'h0')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(tx.leavePolicyChange.create).not.toHaveBeenCalled();
  });

  it('reads the saved weekly offs sorted, with who changed them last', async () => {
    const { service } = setup({ policy: { weeklyOffDays: [6, 0] } });
    expect(await service.getWeeklyOffs()).toEqual({
      days: [0, 6],
      updatedAt: '2026-10-17T00:00:00.000Z',
      updatedBy: { id: OWNER.id, name: 'Deepa', role: 'BOSS' },
    });
  });

  it('creates the weekly-off row on first set and logs it against the default', async () => {
    const { service, tx } = setup({ policy: null });
    await service.setWeeklyOffs(OWNER, [6]);
    expect(tx.leavePolicy.upsert.mock.calls[0][0]).toMatchObject({
      create: { singleton: true, weeklyOffDays: [6], updatedById: OWNER.id },
    });
    expect(tx.leavePolicyChange.create.mock.calls[0][0].data).toMatchObject({
      fromValue: { days: [0], names: ['Sunday'] },
      toValue: { days: [6], names: ['Saturday'] },
    });
  });

  it('saves the default set on first set without an audit row', async () => {
    const { service, tx } = setup({ policy: null });
    await service.setWeeklyOffs(OWNER, [0]);
    expect(tx.leavePolicy.upsert).toHaveBeenCalledTimes(1);
    expect(tx.leavePolicyChange.create).not.toHaveBeenCalled();
  });

  it('reads the weekly offs and holidays inside a given transaction', async () => {
    const { service, prisma } = setup({ policy: { weeklyOffDays: [1, 2] } });
    const txRead = {
      leavePolicy: {
        findFirst: vi.fn().mockResolvedValue({ weeklyOffDays: [3] }),
      },
      holiday: {
        findMany: vi.fn().mockResolvedValue([
          {
            date: new Date('2026-10-02T00:00:00Z'),
            name: 'Gandhi Jayanti',
          },
        ]),
      },
    };
    const rules = await service.rules(
      '2026-10-01',
      '2026-10-31',
      txRead as unknown as Prisma.TransactionClient,
    );
    expect(rules.weeklyOffs).toEqual([3]);
    expect(rules.holidays.get('2026-10-02')).toBe('Gandhi Jayanti');
    expect(prisma.holiday.findMany).not.toHaveBeenCalled();
  });

  it('uses the saved weekly offs and maps holiday names by date', async () => {
    const { service, prisma } = setup({ policy: { weeklyOffDays: [1, 2] } });
    prisma.holiday.findMany.mockResolvedValue([
      { date: new Date('2026-10-02T00:00:00Z'), name: 'Gandhi Jayanti' },
    ]);
    const rules = await service.rules('2026-10-01', '2026-10-31');
    expect(rules.weeklyOffs).toEqual([1, 2]);
    expect(rules.holidays.get('2026-10-02')).toBe('Gandhi Jayanti');
  });
});
