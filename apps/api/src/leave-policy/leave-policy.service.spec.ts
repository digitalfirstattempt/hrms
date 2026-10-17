import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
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
