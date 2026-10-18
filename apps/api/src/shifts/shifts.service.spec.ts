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
const row = { id: ID, name: 'Morning', startMinute: 570, endMinute: 1110 };

describe('ShiftsService', () => {
  let prisma: {
    shift: Record<
      'findMany' | 'count' | 'findFirst' | 'create' | 'update',
      ReturnType<typeof vi.fn>
    >;
    user: { updateMany: ReturnType<typeof vi.fn> };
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
      user: { updateMany: vi.fn().mockResolvedValue({ count: 2 }) },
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
    const page = await service.list({ page: 1, pageSize: 20 });
    expect(page.items).toEqual([
      { id: ID, name: 'Morning', shiftStart: '09:30', shiftEnd: '18:30' },
    ]);
    expect(page.total).toBe(1);
  });

  it('refuses a shift that starts and ends together', async () => {
    await expect(
      service.create({ name: 'X', shiftStart: '09:00', shiftEnd: '09:00' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a shift over the limit', async () => {
    prisma.shift.count.mockResolvedValue(SHIFT_TEMPLATES_MAX);
    await expect(
      service.create({ name: 'X', shiftStart: '09:00', shiftEnd: '17:00' }),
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
      service.create({ name: 'X', shiftStart: '09:00', shiftEnd: '17:00' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('checks start and end together on an edit', async () => {
    await expect(
      service.update(ID, { shiftEnd: '09:30' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await service.update(ID, { shiftEnd: '19:00' });
    expect(prisma.shift.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { name: 'Morning', startMinute: 570, endMinute: 1140 },
      }),
    );
  });

  it('404s an edit, archive or assign of a missing shift', async () => {
    prisma.shift.findFirst.mockResolvedValue(null);
    await expect(service.update(ID, { name: 'Y' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.archive(ID)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.assign(ID, { userIds: [ID] })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('copies the times onto the people and fails when one is missing', async () => {
    await expect(service.assign(ID, { userIds: ['a', 'b'] })).resolves.toEqual({
      assigned: 2,
    });
    expect(prisma.user.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['a', 'b'] }, archivedAt: null },
      data: { shiftStartMinute: 570, shiftEndMinute: 1110 },
    });
    await expect(
      service.assign(ID, { userIds: ['a', 'b', 'c'] }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
