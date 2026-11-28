import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { requirementScope } from '../common/data-scope.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  daysText,
  RequirementReplacementDaysService,
} from './requirement-replacement-days.service.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const caller = (role: Role, n = 1) => ({
  id: id(n),
  name: 'Deepa',
  role,
  reportsToId: null,
  agencyId: '00000000-0000-4000-8000-000000000001',
});

const requestRow = {
  id: id(50),
  fromDays: 15,
  toDays: 30,
  reason: 'Client asked for longer',
  status: 'PENDING',
  requestedBy: { id: id(1), name: 'Deepa', role: 'TL' },
  decidedBy: null,
  decidedAt: null,
  decisionNote: null,
  createdAt: new Date('2026-11-01T10:00:00Z'),
};

function mockPrisma() {
  const prisma = {
    requirement: {
      findFirst: vi.fn().mockResolvedValue({
        title: 'Deepa role',
        client: { name: 'Deepa Traders', managerId: id(7) },
      }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        status: 'OPEN',
        openings: 2,
        priority: 'MEDIUM',
        feePaise: null,
      }),
      update: vi.fn(),
    },
    requirementChange: { create: vi.fn() },
    requirementReplacementDaysRequest: {
      create: vi.fn().mockResolvedValue({ id: id(50) }),
      findFirst: vi.fn().mockResolvedValue({
        status: 'PENDING',
        toDays: 30,
        requestedById: id(1),
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(requestRow),
      findMany: vi.fn().mockResolvedValue([requestRow]),
      count: vi.fn().mockResolvedValue(1),
    },
    user: { findMany: vi.fn().mockResolvedValue([{ id: id(9) }]) },
    notification: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
    platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
    notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
    $queryRaw: vi.fn().mockResolvedValue([{ replacementDays: 15 }]),
    $transaction: (arg: unknown): unknown =>
      Array.isArray(arg)
        ? Promise.all(arg)
        : (arg as (tx: unknown) => unknown)(prisma),
  };
  return prisma;
}

describe('RequirementReplacementDaysService (T-1746, Excel FLOW-043)', () => {
  let prisma: ReturnType<typeof mockPrisma>;
  let service: RequirementReplacementDaysService;

  beforeEach(() => {
    prisma = mockPrisma();
    service = new RequirementReplacementDaysService(
      prisma as unknown as PrismaService,
    );
  });

  describe('create', () => {
    const dto = { replacementDays: 30, reason: 'Client asked for longer' };

    it('a Team Lead asks: one PENDING row with the days before and asked, the days stay, deciders told', async () => {
      await service.create(caller('TL'), id(20), dto);
      expect(
        prisma.requirementReplacementDaysRequest.create,
      ).toHaveBeenCalledExactlyOnceWith({
        data: {
          requirementId: id(20),
          fromDays: 15,
          toDays: 30,
          reason: 'Client asked for longer',
          requestedById: id(1),
        },
        select: { id: true },
      });
      expect(prisma.requirement.update).not.toHaveBeenCalled();
      // The Owners and the client's Manager.
      const audience = prisma.user.findMany.mock.calls[0]?.[0] as {
        where: { AND: unknown[] };
      };
      expect(audience.where.AND[0]).toEqual({
        OR: [{ role: 'BOSS' }, { id: id(7) }],
      });
      expect(prisma.notification.createMany).toHaveBeenCalledTimes(1);
    });

    it.each<Role>(['BOSS', 'MANAGER'])(
      '%s is told to change the days directly',
      async (role) => {
        await expect(service.create(caller(role), id(20), dto)).rejects.toThrow(
          BadRequestException,
        );
        expect(
          prisma.requirementReplacementDaysRequest.create,
        ).not.toHaveBeenCalled();
      },
    );

    it.each<Role>(['RECRUITER', 'ACCOUNTS'])(
      '%s may not ask an in-scope job: 403 after the scope check, nothing written',
      async (role) => {
        await expect(service.create(caller(role), id(20), dto)).rejects.toThrow(
          ForbiddenException,
        );
        expect(prisma.requirement.findFirst).toHaveBeenCalledOnce();
        expect(prisma.$queryRaw).not.toHaveBeenCalled();
        expect(
          prisma.requirementReplacementDaysRequest.create,
        ).not.toHaveBeenCalled();
      },
    );

    it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
      '%s on an unknown or out-of-scope job gets 404, not 400 or 403 (T-2407)',
      async (role) => {
        prisma.requirement.findFirst.mockResolvedValueOnce(null);
        const asked = caller(role);
        const error: unknown = await service
          .create(asked, id(20), dto)
          .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(NotFoundException);
        expect((error as NotFoundException).getStatus()).toBe(404);
        expect(prisma.requirement.findFirst).toHaveBeenCalledExactlyOnceWith({
          where: {
            AND: [{ id: id(20) }, requirementScope(asked)],
            archivedAt: null,
          },
          select: { id: true },
        });
        expect(prisma.$queryRaw).not.toHaveBeenCalled();
        expect(
          prisma.requirementReplacementDaysRequest.create,
        ).not.toHaveBeenCalled();
      },
    );

    it('asking for the days it already has is a 409', async () => {
      prisma.$queryRaw.mockResolvedValueOnce([{ replacementDays: 30 }]);
      await expect(service.create(caller('TL'), id(20), dto)).rejects.toThrow(
        ConflictException,
      );
    });

    it('a second request while one waits (unique index) is a 409', async () => {
      prisma.requirementReplacementDaysRequest.create.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'x',
        }),
      );
      await expect(service.create(caller('TL'), id(20), dto)).rejects.toThrow(
        ConflictException,
      );
    });

    it('a requirement gone between the scope check and the lock is a 404', async () => {
      prisma.requirement.findFirst
        .mockResolvedValueOnce({ id: id(20) })
        .mockResolvedValueOnce(null);
      await expect(service.create(caller('TL'), id(20), dto)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('approve', () => {
    it('sets the days and writes a change row by the approver', async () => {
      await service.approve(caller('MANAGER', 7), id(20), id(50));
      expect(prisma.requirement.update).toHaveBeenCalledExactlyOnceWith({
        where: { id: id(20) },
        data: { replacementDays: 30 },
      });
      expect(prisma.requirementChange.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          fromReplacementDays: 15,
          toReplacementDays: 30,
          fromStatus: 'OPEN',
          toStatus: 'OPEN',
          changedById: id(7),
        }) as unknown,
      });
      // The asker is told.
      expect(prisma.notification.createMany).toHaveBeenCalledTimes(1);
    });

    it('days already equal: decided, no update and no change row', async () => {
      prisma.$queryRaw.mockResolvedValueOnce([{ replacementDays: 30 }]);
      await service.approve(caller('BOSS', 8), id(20), id(50));
      expect(prisma.requirement.update).not.toHaveBeenCalled();
      expect(prisma.requirementChange.create).not.toHaveBeenCalled();
    });

    it.each<Role>(['TL', 'RECRUITER', 'ACCOUNTS'])(
      '%s may not decide',
      async (role) => {
        await expect(
          service.approve(caller(role), id(20), id(50)),
        ).rejects.toThrow(ForbiddenException);
      },
    );

    it('a request no longer waiting is a 409', async () => {
      prisma.requirementReplacementDaysRequest.findFirst.mockResolvedValueOnce({
        status: 'APPROVED',
        toDays: 30,
        requestedById: id(1),
      });
      await expect(
        service.approve(caller('BOSS', 8), id(20), id(50)),
      ).rejects.toThrow(ConflictException);
    });

    it('a decision lost to another at once (guarded update) is a 409', async () => {
      prisma.requirementReplacementDaysRequest.updateMany.mockResolvedValueOnce(
        { count: 0 },
      );
      await expect(
        service.approve(caller('BOSS', 8), id(20), id(50)),
      ).rejects.toThrow(ConflictException);
      expect(prisma.requirement.update).not.toHaveBeenCalled();
    });
  });

  describe('reject and cancel', () => {
    it('reject keeps the days and stores the reason', async () => {
      await service.reject(caller('MANAGER', 7), id(20), id(50), {
        reason: 'Not agreed with the client',
      });
      expect(
        prisma.requirementReplacementDaysRequest.updateMany,
      ).toHaveBeenCalledWith({
        where: { id: id(50), status: 'PENDING' },
        data: expect.objectContaining({
          status: 'REJECTED',
          decisionNote: 'Not agreed with the client',
        }) as unknown,
      });
      expect(prisma.requirement.update).not.toHaveBeenCalled();
    });

    it('only the asker withdraws', async () => {
      await expect(
        service.cancel(caller('TL', 2), id(20), id(50)),
      ).rejects.toThrow(ForbiddenException);
      await service.cancel(caller('TL', 1), id(20), id(50));
      expect(
        prisma.requirementReplacementDaysRequest.updateMany,
      ).toHaveBeenCalledWith({
        where: { id: id(50), status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });
    });
  });

  it('list is 403 for a role that does not see the days', async () => {
    await expect(
      service.list(caller('RECRUITER'), id(20), { page: 1, pageSize: 20 }),
    ).rejects.toThrow(ForbiddenException);
    const page = await service.list(caller('TL'), id(20), {
      page: 1,
      pageSize: 20,
    });
    expect(page.items[0]?.createdAt).toBe('2026-11-01T10:00:00.000Z');
  });

  it('daysText words the days', () => {
    expect(daysText(null)).toBe('none');
    expect(daysText(1)).toBe('1 day');
    expect(daysText(30)).toBe('30 days');
  });
});
