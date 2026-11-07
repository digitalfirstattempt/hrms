import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { SHIFT_TEMPLATES_MAX } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ShiftsService } from './shifts.service.js';

const ID = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const caller = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role: 'BOSS' as const,
};
const row = { id: ID, name: 'Morning', startMinute: 570, endMinute: 1110 };

describe('ShiftsService', () => {
  let prisma: {
    shift: Record<
      'findMany' | 'count' | 'findFirst' | 'create' | 'update',
      ReturnType<typeof vi.fn>
    >;
    user: Record<'updateMany' | 'findMany', ReturnType<typeof vi.fn>>;
    shiftChange: Record<'create' | 'createMany', ReturnType<typeof vi.fn>>;
    $queryRaw: ReturnType<typeof vi.fn>;
    $executeRaw: ReturnType<typeof vi.fn>;
    $transaction: ReturnType<typeof vi.fn>;
  };
  let service: ShiftsService;

  beforeEach(() => {
    prisma = {
      shift: {
        findMany: vi.fn().mockResolvedValue([row]),
        count: vi.fn().mockResolvedValue(1),
        findFirst: vi.fn().mockResolvedValue(row),
        create: vi.fn().mockResolvedValue(row),
        update: vi.fn().mockResolvedValue(row),
      },
      user: {
        updateMany: vi.fn().mockResolvedValue({ count: 2 }),
        findMany: vi.fn().mockResolvedValue([
          { id: 'a', shiftStartMinute: null, shiftEndMinute: null },
          { id: 'b', shiftStartMinute: 480, shiftEndMinute: 960 },
        ]),
      },
      shiftChange: {
        create: vi.fn().mockResolvedValue({}),
        createMany: vi.fn().mockResolvedValue({ count: 2 }),
      },
      $queryRaw: vi.fn().mockResolvedValue([]),
      $executeRaw: vi.fn().mockResolvedValue(1),
      $transaction: vi.fn(),
    };
    prisma.$transaction.mockImplementation((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (tx: unknown) => unknown)(prisma)
        : Promise.all(arg as unknown[]),
    );
    service = new ShiftsService(prisma as unknown as PrismaService);
  });

  it('lists shifts with HH:MM times', async () => {
    const page = await service.list(caller, { page: 1, pageSize: 20 });
    expect(page.items).toEqual([
      { id: ID, name: 'Morning', shiftStart: '09:30', shiftEnd: '18:30' },
    ]);
    expect(page.total).toBe(1);
  });

  it('refuses a shift that starts and ends together', async () => {
    await expect(
      service.create(caller, {
        name: 'X',
        shiftStart: '09:00',
        shiftEnd: '09:00',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a shift over the limit', async () => {
    prisma.shift.count.mockResolvedValue(SHIFT_TEMPLATES_MAX);
    await expect(
      service.create(caller, {
        name: 'X',
        shiftStart: '09:00',
        shiftEnd: '17:00',
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('turns a taken name into a 409', async () => {
    prisma.shift.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'x',
      }),
    );
    await expect(
      service.create(caller, {
        name: 'X',
        shiftStart: '09:00',
        shiftEnd: '17:00',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('checks start and end together on an edit', async () => {
    await expect(
      service.update(caller, ID, { shiftEnd: '09:30' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await service.update(caller, ID, { shiftEnd: '19:00' });
    expect(prisma.shift.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { name: 'Morning', startMinute: 570, endMinute: 1140 },
      }),
    );
  });

  it('404s an edit, archive or assign of a missing shift', async () => {
    prisma.shift.findFirst.mockResolvedValue(null);
    await expect(
      service.update(caller, ID, { name: 'Y' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.archive(caller, ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      service.assign(caller, ID, { userIds: [ID] }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('logs a create, a real edit and an archive, and nothing for a no-op edit', async () => {
    await service.create(caller, {
      name: 'X',
      shiftStart: '09:30',
      shiftEnd: '18:30',
    });
    expect(prisma.shiftChange.create).toHaveBeenLastCalledWith({
      data: {
        shiftId: ID,
        action: 'CREATED',
        toValue: { name: 'Morning', startMinute: 570, endMinute: 1110 },
        changedById: ME,
      },
    });
    await service.update(caller, ID, { name: 'Morning' });
    expect(prisma.shiftChange.create).toHaveBeenCalledTimes(1);
    await service.update(caller, ID, { shiftEnd: '19:00' });
    expect(prisma.shiftChange.create).toHaveBeenLastCalledWith({
      data: {
        shiftId: ID,
        action: 'UPDATED',
        fromValue: { name: 'Morning', startMinute: 570, endMinute: 1110 },
        toValue: { name: 'Morning', startMinute: 570, endMinute: 1140 },
        changedById: ME,
      },
    });
    await service.archive(caller, ID);
    expect(prisma.shiftChange.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'ARCHIVED', changedById: ME }),
      }),
    );
  });

  it('copies the times and writes one ASSIGNED row per person whose shift changes', async () => {
    await expect(
      service.assign(caller, ID, { userIds: ['a', 'b'] }),
    ).resolves.toEqual({ assigned: 2 });
    expect(prisma.user.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['a', 'b'] } },
      data: { shiftStartMinute: 570, shiftEndMinute: 1110 },
    });
    expect(prisma.shiftChange.createMany).toHaveBeenCalledWith({
      data: [
        {
          shiftId: ID,
          action: 'ASSIGNED',
          userId: 'a',
          fromValue: undefined,
          toValue: { startMinute: 570, endMinute: 1110 },
          changedById: ME,
        },
        {
          shiftId: ID,
          action: 'ASSIGNED',
          userId: 'b',
          fromValue: { startMinute: 480, endMinute: 960 },
          toValue: { startMinute: 570, endMinute: 1110 },
          changedById: ME,
        },
      ],
    });
  });

  it('writes no row for someone who already has the times, and fails when one is missing', async () => {
    prisma.user.findMany.mockResolvedValue([
      { id: 'a', shiftStartMinute: 570, shiftEndMinute: 1110 },
    ]);
    await service.assign(caller, ID, { userIds: ['a'] });
    expect(prisma.shiftChange.createMany).toHaveBeenCalledWith({ data: [] });
    await expect(
      service.assign(caller, ID, { userIds: ['a', 'b'] }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
