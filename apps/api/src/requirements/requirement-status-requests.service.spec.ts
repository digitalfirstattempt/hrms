import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { RequirementStatusRequestsService } from './requirement-status-requests.service.js';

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
  requestedStatus: 'ON_HOLD',
  reason: 'Client paused hiring',
  status: 'PENDING',
  requestedBy: { id: id(1), name: 'Deepa', role: 'MANAGER' },
  decidedBy: null,
  decidedAt: null,
  decisionNote: null,
  createdAt: new Date('2026-11-01T10:00:00Z'),
};

describe('RequirementStatusRequestsService (T-1734, Excel FLOW-017)', () => {
  let prisma: Record<string, any>;
  let service: RequirementStatusRequestsService;

  beforeEach(() => {
    prisma = {
      requirement: {
        findFirst: vi.fn().mockResolvedValue({
          title: 'Deepa role',
          status: 'OPEN',
          client: { name: 'Deepa Traders' },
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
      requirementStatusRequest: {
        create: vi.fn().mockResolvedValue({ id: id(50) }),
        findFirst: vi.fn().mockResolvedValue({
          status: 'PENDING',
          requestedStatus: 'CLOSED',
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
      $queryRaw: vi.fn().mockResolvedValue([{ status: 'OPEN' }]),
      $transaction: (arg: unknown) =>
        Array.isArray(arg)
          ? Promise.all(arg)
          : (arg as (tx: unknown) => unknown)(prisma),
    };
    service = new RequirementStatusRequestsService(
      prisma as unknown as PrismaService,
    );
  });

  describe('create', () => {
    const dto = { status: 'ON_HOLD' as const, reason: 'Client paused hiring' };

    it('a Manager asks with a reason: one PENDING row by them and a notice to the Owners', async () => {
      await service.create(caller('MANAGER'), id(20), dto);
      expect(
        prisma.requirementStatusRequest.create,
      ).toHaveBeenCalledExactlyOnceWith({
        data: {
          requirementId: id(20),
          requestedStatus: 'ON_HOLD',
          reason: 'Client paused hiring',
          requestedById: id(1),
        },
        select: { id: true },
      });
      // Nothing about the requirement itself changes yet.
      expect(prisma.requirement.update).not.toHaveBeenCalled();
      expect(prisma.notification.createMany).toHaveBeenCalledTimes(1);
    });

    it('the Owner is told to change the status directly, and nothing is written', async () => {
      await expect(service.create(caller('BOSS'), id(20), dto)).rejects.toThrow(
        BadRequestException,
      );
      expect(prisma.requirementStatusRequest.create).not.toHaveBeenCalled();
    });

    it.each<Role>(['TL', 'RECRUITER', 'ACCOUNTS'])(
      '%s may not ask: 403 before any query',
      async (role) => {
        await expect(service.create(caller(role), id(20), dto)).rejects.toThrow(
          ForbiddenException,
        );
        expect(prisma.requirement.findFirst).not.toHaveBeenCalled();
        expect(prisma.requirementStatusRequest.create).not.toHaveBeenCalled();
      },
    );

    it('asking for the status it already has is a 409', async () => {
      prisma.$queryRaw.mockResolvedValueOnce([{ status: 'ON_HOLD' }]);
      await expect(
        service.create(caller('MANAGER'), id(20), dto),
      ).rejects.toThrow(ConflictException);
      expect(prisma.requirementStatusRequest.create).not.toHaveBeenCalled();
    });

    it('a second request while one waits (unique index) is a 409', async () => {
      prisma.requirementStatusRequest.create.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'x',
        }),
      );
      await expect(
        service.create(caller('MANAGER'), id(20), dto),
      ).rejects.toThrow(ConflictException);
    });

    it('a requirement outside the scope (or archived) is a 404', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.create(caller('MANAGER'), id(20), dto),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.requirementStatusRequest.create).not.toHaveBeenCalled();
    });
  });

  describe('approve', () => {
    it.each<Role>(['MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
      '%s may not decide: 403 before any query',
      async (role) => {
        await expect(
          service.approve(caller(role), id(20), id(50)),
        ).rejects.toThrow(ForbiddenException);
        expect(prisma.requirement.findFirst).not.toHaveBeenCalled();
        expect(prisma.requirement.update).not.toHaveBeenCalled();
      },
    );

    it('the Owner approves: status moves, the change is logged by them, the asker is told', async () => {
      await service.approve(caller('BOSS', 2), id(20), id(50));
      expect(prisma.requirementStatusRequest.updateMany).toHaveBeenCalledWith({
        where: { id: id(50), status: 'PENDING' },
        data: expect.objectContaining({
          status: 'APPROVED',
          decidedById: id(2),
          decisionNote: null,
        }),
      });
      // `autoStatusAt: null` hands the status to the person, so the filled rule never reopens it (D-162).
      expect(prisma.requirement.update).toHaveBeenCalledWith({
        where: { id: id(20) },
        data: { status: 'CLOSED', autoStatusAt: null },
      });
      expect(prisma.requirementChange.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          fromStatus: 'OPEN',
          toStatus: 'CLOSED',
          changedById: id(2),
        }),
      });
      expect(prisma.notification.createMany).toHaveBeenCalledTimes(1);
    });

    it('a request that is no longer pending is a 409 and moves nothing', async () => {
      prisma.requirementStatusRequest.findFirst.mockResolvedValueOnce({
        status: 'REJECTED',
        requestedStatus: 'CLOSED',
        requestedById: id(1),
      });
      await expect(
        service.approve(caller('BOSS', 2), id(20), id(50)),
      ).rejects.toThrow(ConflictException);
      expect(prisma.requirement.update).not.toHaveBeenCalled();
    });

    it('losing the race on the guarded update is a 409 and moves nothing', async () => {
      prisma.requirementStatusRequest.updateMany.mockResolvedValueOnce({
        count: 0,
      });
      await expect(
        service.approve(caller('BOSS', 2), id(20), id(50)),
      ).rejects.toThrow(ConflictException);
      expect(prisma.requirement.update).not.toHaveBeenCalled();
      expect(prisma.requirementChange.create).not.toHaveBeenCalled();
    });

    it('a request of another requirement is a 404', async () => {
      prisma.requirementStatusRequest.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.approve(caller('BOSS', 2), id(20), id(51)),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('reject', () => {
    it('the Owner rejects with a reason: the status stays and the reason is kept', async () => {
      await service.reject(caller('BOSS', 2), id(20), id(50), {
        reason: 'Still hiring',
      });
      expect(prisma.requirementStatusRequest.updateMany).toHaveBeenCalledWith({
        where: { id: id(50), status: 'PENDING' },
        data: expect.objectContaining({
          status: 'REJECTED',
          decisionNote: 'Still hiring',
        }),
      });
      expect(prisma.requirement.update).not.toHaveBeenCalled();
      expect(prisma.requirementChange.create).not.toHaveBeenCalled();
    });

    it('a Manager may not reject', async () => {
      await expect(
        service.reject(caller('MANAGER'), id(20), id(50), { reason: 'x' }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('cancel', () => {
    it('the person who asked withdraws a waiting request', async () => {
      await service.cancel(caller('MANAGER', 1), id(20), id(50));
      expect(prisma.requirementStatusRequest.updateMany).toHaveBeenCalledWith({
        where: { id: id(50), status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });
    });

    it('someone else (even the Owner) may not cancel it', async () => {
      await expect(
        service.cancel(caller('BOSS', 2), id(20), id(50)),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.requirementStatusRequest.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('list', () => {
    it('a requirement outside the scope is a 404', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.list(caller('MANAGER'), id(20), { page: 1, pageSize: 20 }),
      ).rejects.toThrow(NotFoundException);
    });

    it('returns the history newest first, as a page', async () => {
      const page = await service.list(caller('MANAGER'), id(20), {
        page: 1,
        pageSize: 20,
      });
      expect(page.total).toBe(1);
      expect(page.items[0]).toMatchObject({
        requestedStatus: 'ON_HOLD',
        reason: 'Client paused hiring',
        status: 'PENDING',
        createdAt: '2026-11-01T10:00:00.000Z',
      });
      expect(prisma.requirementStatusRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }),
      );
    });
  });
});
