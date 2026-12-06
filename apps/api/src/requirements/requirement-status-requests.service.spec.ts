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

describe('RequirementStatusRequestsService, more cases (T-1734)', () => {
  function mockPrisma() {
    const prisma: Record<string, any> = {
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
          feePaise: 7_500_00,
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
      $transaction: vi.fn((arg: unknown) =>
        Array.isArray(arg)
          ? Promise.all(arg)
          : (arg as (tx: unknown) => unknown)(prisma),
      ),
    };
    return prisma;
  }
  let prisma: Record<string, any>;
  let service: RequirementStatusRequestsService;
  beforeEach(() => {
    prisma = mockPrisma();
    service = new RequirementStatusRequestsService(
      prisma as unknown as PrismaService,
    );
  });
  const notices = () =>
    (
      prisma.notification.createMany.mock.calls[0]![0] as {
        data: { userId: string; kind: string; message: string }[];
      }
    ).data;

  describe('create', () => {
    it('the 403 and 400 sentences', async () => {
      const dto = { status: 'CLOSED' as const, reason: 'Done' };
      await expect(service.create(caller('TL'), id(20), dto)).rejects.toThrow(
        'Only a Manager asks for a hold or close.',
      );
      await expect(service.create(caller('BOSS'), id(20), dto)).rejects.toThrow(
        'The Owner changes the status directly; there is nothing to ask.',
      );
      // Neither role reads a requirement.
      expect(prisma.requirement.findFirst).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('the requirement is read in scope and live, then locked FOR UPDATE', async () => {
      const asked = caller('MANAGER');
      await service.create(asked, id(20), { status: 'CLOSED', reason: 'Done' });
      expect(prisma.requirement.findFirst).toHaveBeenCalledExactlyOnceWith({
        where: {
          AND: [{ id: id(20) }, requirementScope(asked)],
          archivedAt: null,
        },
        select: {
          title: true,
          status: true,
          client: { select: { name: true } },
        },
      });
      const sql = (prisma.$queryRaw.mock.calls[0]![0] as string[]).join('?');
      expect(sql).toContain('"archivedAt" IS NULL');
      expect(sql).toContain('FOR UPDATE');
    });

    it('a job archived between the read and the lock is a 404', async () => {
      prisma.$queryRaw.mockResolvedValueOnce([]);
      await expect(
        service.create(caller('MANAGER'), id(20), {
          status: 'CLOSED',
          reason: 'Done',
        }),
      ).rejects.toThrow('This requirement was not found.');
      expect(prisma.requirementStatusRequest.create).not.toHaveBeenCalled();
    });

    it.each([
      ['ON_HOLD', 'put on hold'],
      ['CLOSED', 'closed'],
    ] as const)(
      'asking for %s tells the Owners in words: "%s"',
      async (status, word) => {
        await service.create(caller('MANAGER'), id(20), {
          status,
          reason: 'Client paused',
        });
        expect(notices()).toEqual([
          {
            userId: id(9),
            kind: 'REQUIREMENT_APPROVAL_ASKED',
            message: `Deepa asked to have Deepa role (Deepa Traders) ${word}: Client paused`,
          },
        ]);
        // The Owners of the caller's agency only.
        const audience = prisma.user.findMany.mock.calls[0]![0] as {
          where: { AND: unknown[] };
        };
        expect(audience.where.AND[0]).toEqual({ role: 'BOSS' });
        expect(audience.where.AND[1]).toMatchObject({
          agencyId: '00000000-0000-4000-8000-000000000001',
          archivedAt: null,
        });
      },
    );

    it('the 409 sentences for the same status and for a second waiting request', async () => {
      prisma.$queryRaw.mockResolvedValueOnce([{ status: 'CLOSED' }]);
      await expect(
        service.create(caller('MANAGER'), id(20), {
          status: 'CLOSED',
          reason: 'x',
        }),
      ).rejects.toThrow('This requirement already has that status.');
      prisma.requirementStatusRequest.create.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'x',
        }),
      );
      await expect(
        service.create(caller('MANAGER'), id(20), {
          status: 'ON_HOLD',
          reason: 'x',
        }),
      ).rejects.toThrow(
        'A request for this requirement is already waiting for the Owner.',
      );
    });

    it('another error from the write is rethrown unchanged', async () => {
      const boom = new Error('db down');
      prisma.requirementStatusRequest.create.mockRejectedValueOnce(boom);
      const err: unknown = await service
        .create(caller('MANAGER'), id(20), { status: 'ON_HOLD', reason: 'x' })
        .catch((e: unknown) => e);
      expect(err).toBe(boom);
    });
  });

  describe('approve', () => {
    it('the 403 sentence for a Manager', async () => {
      await expect(
        service.approve(caller('MANAGER'), id(20), id(50)),
      ).rejects.toThrow('Only the Owner decides a hold or close request.');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('an archived or out-of-scope job is a 404 and nothing is decided', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.approve(caller('BOSS', 2), id(20), id(50)),
      ).rejects.toThrow('This requirement was not found.');
      expect(prisma.requirementStatusRequest.updateMany).not.toHaveBeenCalled();
    });

    it('a request of another requirement is a 404 with the request sentence', async () => {
      prisma.requirementStatusRequest.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.approve(caller('BOSS', 2), id(20), id(51)),
      ).rejects.toThrow('This request was not found.');
      expect(prisma.requirementStatusRequest.findFirst).toHaveBeenCalledWith({
        where: { id: id(51), requirementId: id(20) },
        select: { status: true, requestedStatus: true, requestedById: true },
      });
    });

    it('the change row copies openings, priority and fee and moves only the status', async () => {
      await service.approve(caller('BOSS', 2), id(20), id(50));
      expect(prisma.requirementChange.create).toHaveBeenCalledExactlyOnceWith({
        data: {
          requirementId: id(20),
          fromStatus: 'OPEN',
          toStatus: 'CLOSED',
          fromOpenings: 2,
          toOpenings: 2,
          fromPriority: 'MEDIUM',
          toPriority: 'MEDIUM',
          fromFeePaise: 7_500_00,
          toFeePaise: 7_500_00,
          changedById: id(2),
        },
      });
    });

    it('a job that already has the requested status is decided and the asker told, with no status write or change row', async () => {
      prisma.requirement.findUniqueOrThrow.mockResolvedValueOnce({
        status: 'CLOSED',
        openings: 2,
        priority: 'MEDIUM',
        feePaise: null,
      });
      await service.approve(caller('BOSS', 2), id(20), id(50));
      expect(prisma.requirementStatusRequest.updateMany).toHaveBeenCalledOnce();
      expect(prisma.requirement.update).not.toHaveBeenCalled();
      expect(prisma.requirementChange.create).not.toHaveBeenCalled();
      expect(notices()).toHaveLength(1);
    });

    it.each([
      ['CLOSED', 'closed'],
      ['ON_HOLD', 'on hold'],
    ] as const)(
      'approving %s tells the asker "is now %s."',
      async (requestedStatus, word) => {
        prisma.requirementStatusRequest.findFirst.mockResolvedValueOnce({
          status: 'PENDING',
          requestedStatus,
          requestedById: id(1),
        });
        await service.approve(caller('BOSS', 2), id(20), id(50));
        expect(prisma.requirement.update).toHaveBeenCalledWith({
          where: { id: id(20) },
          data: { status: requestedStatus, autoStatusAt: null },
        });
        expect(notices()).toEqual([
          {
            userId: id(9),
            kind: 'REQUIREMENT_APPROVAL_DECIDED',
            message: `Deepa approved your request: Deepa role (Deepa Traders) is now ${word}.`,
          },
        ]);
      },
    );

    it('an asker who is the Owner, archived, or in another agency is not told; the decision still commits', async () => {
      await service.approve(caller('BOSS', 1), id(20), id(50));
      expect(prisma.notification.createMany).not.toHaveBeenCalled();
      prisma.user.findMany.mockResolvedValueOnce([]);
      await service.approve(caller('BOSS', 2), id(20), id(50));
      expect(prisma.notification.createMany).not.toHaveBeenCalled();
      expect(prisma.requirement.update).toHaveBeenCalledTimes(2);
    });
  });

  describe('reject', () => {
    it('stores the reason, leaves the job alone and tells the asker the reason', async () => {
      await service.reject(caller('BOSS', 2), id(20), id(50), {
        reason: 'Still hiring',
      });
      expect(prisma.requirementStatusRequest.updateMany).toHaveBeenCalledWith({
        where: { id: id(50), status: 'PENDING' },
        data: {
          status: 'REJECTED',
          decidedById: id(2),
          decidedAt: expect.any(Date),
          decisionNote: 'Still hiring',
        },
      });
      expect(notices()).toEqual([
        {
          userId: id(9),
          kind: 'REQUIREMENT_APPROVAL_DECIDED',
          message:
            'Deepa rejected your request for Deepa role (Deepa Traders): Still hiring',
        },
      ]);
    });

    it('a request no longer pending is a 409 with the Owner sentence', async () => {
      prisma.requirementStatusRequest.findFirst.mockResolvedValueOnce({
        status: 'CANCELLED',
        requestedStatus: 'CLOSED',
        requestedById: id(1),
      });
      await expect(
        service.reject(caller('BOSS', 2), id(20), id(50), { reason: 'x' }),
      ).rejects.toThrow('This request is no longer waiting for the Owner.');
      expect(prisma.requirementStatusRequest.updateMany).not.toHaveBeenCalled();
    });

    it('losing the race on the guarded update is a 409 and nobody is told', async () => {
      prisma.requirementStatusRequest.updateMany.mockResolvedValueOnce({
        count: 0,
      });
      await expect(
        service.reject(caller('BOSS', 2), id(20), id(50), { reason: 'x' }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.notification.createMany).not.toHaveBeenCalled();
    });
  });

  describe('cancel', () => {
    it('a request no longer pending is a 409 before the asker check', async () => {
      prisma.requirementStatusRequest.findFirst.mockResolvedValueOnce({
        status: 'APPROVED',
        requestedStatus: 'CLOSED',
        requestedById: id(1),
      });
      await expect(
        service.cancel(caller('BOSS', 2), id(20), id(50)),
      ).rejects.toThrow('This request is no longer waiting for the Owner.');
    });

    it('a non-asker gets the only-the-asker sentence while it is pending', async () => {
      await expect(
        service.cancel(caller('MANAGER', 3), id(20), id(50)),
      ).rejects.toThrow('Only the person who asked can cancel the request.');
      expect(prisma.requirementStatusRequest.updateMany).not.toHaveBeenCalled();
    });

    it('losing the race on the guarded update is a 409', async () => {
      prisma.requirementStatusRequest.updateMany.mockResolvedValueOnce({
        count: 0,
      });
      await expect(
        service.cancel(caller('MANAGER', 1), id(20), id(50)),
      ).rejects.toThrow(ConflictException);
    });

    it('a job out of scope is a 404', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.cancel(caller('MANAGER', 1), id(20), id(50)),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('list', () => {
    it('reads in scope with no archive filter, so the history of an archived job stays; the page window and total are applied', async () => {
      const asked = caller('MANAGER');
      prisma.requirementStatusRequest.count.mockResolvedValueOnce(31);
      const page = await service.list(asked, id(20), { page: 3, pageSize: 10 });
      expect(prisma.requirement.findFirst).toHaveBeenCalledExactlyOnceWith({
        where: { AND: [{ id: id(20) }, requirementScope(asked)] },
        select: { id: true },
      });
      expect(prisma.requirementStatusRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { requirementId: id(20) },
          skip: 20,
          take: 10,
        }),
      );
      expect(prisma.requirementStatusRequest.count).toHaveBeenCalledWith({
        where: { requirementId: id(20) },
      });
      expect(page).toMatchObject({ total: 31, page: 3, pageSize: 10 });
    });

    it('a job out of scope is a 404 and no request row is read', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.list(caller('RECRUITER'), id(20), { page: 1, pageSize: 20 }),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.requirementStatusRequest.findMany).not.toHaveBeenCalled();
      expect(prisma.requirementStatusRequest.count).not.toHaveBeenCalled();
    });

    it('decidedAt is null until decided and an ISO time after', async () => {
      prisma.requirementStatusRequest.findMany.mockResolvedValueOnce([
        requestRow,
        {
          ...requestRow,
          status: 'REJECTED',
          decidedAt: new Date('2026-11-02T08:30:00Z'),
        },
      ]);
      const page = await service.list(caller('MANAGER'), id(20), {
        page: 1,
        pageSize: 20,
      });
      expect(page.items[0]?.decidedAt).toBeNull();
      expect(page.items[1]?.decidedAt).toBe('2026-11-02T08:30:00.000Z');
    });
  });
});

describe('RequirementStatusRequestsService, row lock finds nothing (T-1734)', () => {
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
        findUniqueOrThrow: vi.fn(),
        update: vi.fn(),
      },
      requirementChange: { create: vi.fn() },
      requirementStatusRequest: {
        create: vi.fn(),
        findFirst: vi.fn(),
        updateMany: vi.fn(),
      },
      notification: { createMany: vi.fn() },
      // The scope read passes, then the job is archived before FOR UPDATE: no row comes back.
      $queryRaw: vi.fn().mockResolvedValue([]),
      $transaction: (arg: unknown) => (arg as (tx: unknown) => unknown)(prisma),
    };
    service = new RequirementStatusRequestsService(
      prisma as unknown as PrismaService,
    );
  });

  const nothingWritten = () => {
    expect(prisma.requirementStatusRequest.create).not.toHaveBeenCalled();
    expect(prisma.requirementStatusRequest.findFirst).not.toHaveBeenCalled();
    expect(prisma.requirementStatusRequest.updateMany).not.toHaveBeenCalled();
    expect(prisma.requirement.update).not.toHaveBeenCalled();
    expect(prisma.requirementChange.create).not.toHaveBeenCalled();
    expect(prisma.notification.createMany).not.toHaveBeenCalled();
  };

  it('approve: a 404 and the request is not decided', async () => {
    await expect(
      service.approve(caller('BOSS', 2), id(20), id(50)),
    ).rejects.toThrow('This requirement was not found.');
    nothingWritten();
  });

  it('reject: a 404 and the request stays waiting', async () => {
    await expect(
      service.reject(caller('BOSS', 2), id(20), id(50), { reason: 'No' }),
    ).rejects.toThrow(NotFoundException);
    nothingWritten();
  });

  it('cancel: a 404 and the request is not marked CANCELLED', async () => {
    await expect(
      service.cancel(caller('MANAGER', 1), id(20), id(50)),
    ).rejects.toThrow(NotFoundException);
    nothingWritten();
  });
});
