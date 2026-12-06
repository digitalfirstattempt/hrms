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

describe('RequirementReplacementDaysService, more cases (T-1746)', () => {
  let prisma: ReturnType<typeof mockPrisma>;
  let service: RequirementReplacementDaysService;
  const dto = { replacementDays: 30, reason: 'Client asked for longer' };

  beforeEach(() => {
    prisma = mockPrisma();
    service = new RequirementReplacementDaysService(
      prisma as unknown as PrismaService,
    );
  });

  const messages = () =>
    (
      prisma.notification.createMany.mock.calls[0]![0] as {
        data: { userId: string; kind: string; message: string }[];
      }
    ).data;

  describe('create', () => {
    it('the Owner and Manager get the direct-edit sentence and nothing is written', async () => {
      const err: unknown = await service
        .create(caller('MANAGER'), id(20), dto)
        .catch((e: unknown) => e);
      expect((err as BadRequestException).message).toBe(
        'You change the replacement days directly in the requirement; there is nothing to ask.',
      );
      expect(
        prisma.requirementReplacementDaysRequest.create,
      ).not.toHaveBeenCalled();
      expect(prisma.notification.createMany).not.toHaveBeenCalled();
    });

    it('a Recruiter gets the Team Lead sentence', async () => {
      const err: unknown = await service
        .create(caller('RECRUITER'), id(20), dto)
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ForbiddenException);
      expect((err as ForbiddenException).message).toBe(
        'Only a Team Lead asks to change the replacement days.',
      );
    });

    it('the 404 comes before the role answer for a Manager too (archived or out of scope)', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.create(caller('MANAGER'), id(20), dto),
      ).rejects.toThrow('This requirement was not found.');
    });

    it('the lock lookup of the requirement is scoped and live', async () => {
      const asked = caller('TL');
      await service.create(asked, id(20), dto);
      // First the pre-check, then the one under the lock: both scoped and not archived.
      expect(prisma.requirement.findFirst).toHaveBeenCalledTimes(2);
      for (const call of prisma.requirement.findFirst.mock.calls) {
        expect((call[0] as { where: unknown }).where).toEqual({
          AND: [{ id: id(20) }, requirementScope(asked)],
          archivedAt: null,
        });
      }
      const sql = (prisma.$queryRaw.mock.calls[0]![0] as string[]).join('?');
      expect(sql).toContain('"archivedAt" IS NULL');
      expect(sql).toContain('FOR UPDATE');
    });

    it('a job with no replacement days is asked as "none to N days"', async () => {
      prisma.$queryRaw.mockResolvedValueOnce([{ replacementDays: null }]);
      await service.create(caller('TL'), id(20), {
        replacementDays: 1,
        reason: 'New client',
      });
      expect(
        prisma.requirementReplacementDaysRequest.create,
      ).toHaveBeenCalledWith({
        data: expect.objectContaining({ fromDays: null, toDays: 1 }) as unknown,
        select: { id: true },
      });
      const [notice] = messages();
      expect(notice).toMatchObject({
        kind: 'REQUIREMENT_APPROVAL_ASKED',
        message:
          'Deepa asked to change the replacement days of Deepa role (Deepa Traders) from none to 1 day: New client',
      });
    });

    it('words plural days in the notice', async () => {
      await service.create(caller('TL'), id(20), {
        replacementDays: 60,
        reason: 'Longer',
      });
      expect(messages()[0]?.message).toBe(
        'Deepa asked to change the replacement days of Deepa role (Deepa Traders) from 15 days to 60 days: Longer',
      );
    });

    it('a Manager id of null leaves only the Owners as deciders', async () => {
      prisma.requirement.findFirst.mockResolvedValue({
        title: 'Deepa role',
        client: { name: 'Deepa Traders', managerId: null },
      });
      await service.create(caller('TL'), id(20), dto);
      const audience = prisma.user.findMany.mock.calls[0]![0] as {
        where: { AND: unknown[] };
      };
      expect(audience.where.AND[0]).toEqual({ OR: [{ role: 'BOSS' }] });
    });

    it('an error that is not a unique violation is rethrown unchanged', async () => {
      const boom = new Error('db down');
      prisma.requirementReplacementDaysRequest.create.mockRejectedValueOnce(
        boom,
      );
      const err: unknown = await service
        .create(caller('TL'), id(20), dto)
        .catch((e: unknown) => e);
      expect(err).toBe(boom);
    });

    it('the 409 for the same days names the sentence', async () => {
      prisma.$queryRaw.mockResolvedValueOnce([{ replacementDays: 30 }]);
      await expect(service.create(caller('TL'), id(20), dto)).rejects.toThrow(
        'The requirement already has these replacement days.',
      );
    });

    it('a second waiting request answers with the already-asked sentence', async () => {
      prisma.requirementReplacementDaysRequest.create.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'x',
        }),
      );
      await expect(service.create(caller('TL'), id(20), dto)).rejects.toThrow(
        'A replacement days request for this requirement is already waiting.',
      );
    });
  });

  describe('approve and reject', () => {
    it('a Team Lead gets the deciders sentence before any transaction', async () => {
      const spy = vi.spyOn(prisma, '$transaction');
      await expect(
        service.approve(caller('TL'), id(20), id(50)),
      ).rejects.toThrow(
        "Only the client's Manager or the Owner decides a replacement days request.",
      );
      await expect(
        service.reject(caller('RECRUITER'), id(20), id(50), { reason: 'x' }),
      ).rejects.toThrow(ForbiddenException);
      expect(spy).not.toHaveBeenCalled();
    });

    it('a job out of the Manager scope is a 404 and no request is decided', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.approve(caller('MANAGER', 7), id(20), id(50)),
      ).rejects.toThrow('This requirement was not found.');
      expect(
        prisma.requirementReplacementDaysRequest.updateMany,
      ).not.toHaveBeenCalled();
    });

    it('a request of another requirement is a 404 with the request sentence, read by id and requirement', async () => {
      prisma.requirementReplacementDaysRequest.findFirst.mockResolvedValueOnce(
        null,
      );
      await expect(
        service.reject(caller('BOSS', 8), id(20), id(51), { reason: 'x' }),
      ).rejects.toThrow('This request was not found.');
      expect(
        prisma.requirementReplacementDaysRequest.findFirst,
      ).toHaveBeenCalledWith({
        where: { id: id(51), requirementId: id(20) },
        select: { status: true, toDays: true, requestedById: true },
      });
    });

    it('approve records the decider and time; the asker is told with the new days', async () => {
      await service.approve(caller('MANAGER', 7), id(20), id(50));
      expect(
        prisma.requirementReplacementDaysRequest.updateMany,
      ).toHaveBeenCalledWith({
        where: { id: id(50), status: 'PENDING' },
        data: {
          status: 'APPROVED',
          decidedById: id(7),
          decidedAt: expect.any(Date) as unknown,
          decisionNote: null,
        },
      });
      expect(messages()).toEqual([
        {
          userId: id(9),
          kind: 'REQUIREMENT_APPROVAL_DECIDED',
          message:
            'Deepa approved your request: Deepa role (Deepa Traders) now has 30 days of replacement.',
        },
      ]);
    });

    it('reject keeps the days, stores the reason and tells the asker', async () => {
      await service.reject(caller('BOSS', 8), id(20), id(50), {
        reason: 'Not agreed',
      });
      expect(prisma.requirement.update).not.toHaveBeenCalled();
      expect(prisma.requirementChange.create).not.toHaveBeenCalled();
      expect(messages()[0]?.message).toBe(
        'Deepa rejected your replacement days request for Deepa role (Deepa Traders): Not agreed',
      );
    });

    it('the asker is not told about their own decision, and an asker who is archived or in another agency is not told either; the decision still commits', async () => {
      // The asker is the decider.
      await service.approve(caller('BOSS', 1), id(20), id(50));
      expect(prisma.notification.createMany).not.toHaveBeenCalled();
      // The audience helper finds nobody (archived, other agency).
      prisma.user.findMany.mockResolvedValueOnce([]);
      await service.approve(caller('BOSS', 8), id(20), id(50));
      expect(prisma.notification.createMany).not.toHaveBeenCalled();
      expect(
        prisma.requirementReplacementDaysRequest.updateMany,
      ).toHaveBeenCalledTimes(2);
      const audience = prisma.user.findMany.mock.calls[0]![0] as {
        where: { AND: unknown[] };
      };
      expect(audience.where.AND[0]).toEqual({ id: id(1) });
      expect(audience.where.AND[1]).toMatchObject({
        archivedAt: null,
        id: { not: id(8) },
      });
    });

    it('the approval change row copies every other field and moves only the days', async () => {
      await service.approve(caller('BOSS', 8), id(20), id(50));
      expect(prisma.requirementChange.create).toHaveBeenCalledExactlyOnceWith({
        data: {
          requirementId: id(20),
          fromStatus: 'OPEN',
          toStatus: 'OPEN',
          fromOpenings: 2,
          toOpenings: 2,
          fromPriority: 'MEDIUM',
          toPriority: 'MEDIUM',
          fromFeePaise: null,
          toFeePaise: null,
          fromReplacementDays: 15,
          toReplacementDays: 30,
          changedById: id(8),
        },
      });
    });
  });

  describe('cancel', () => {
    it('a request no longer pending is a 409 before the asker check, even for someone else', async () => {
      prisma.requirementReplacementDaysRequest.findFirst.mockResolvedValueOnce({
        status: 'APPROVED',
        toDays: 30,
        requestedById: id(1),
      });
      await expect(
        service.cancel(caller('TL', 2), id(20), id(50)),
      ).rejects.toThrow('This request is no longer waiting for a decision.');
    });

    it('the non-asker gets the only-the-requester sentence', async () => {
      await expect(
        service.cancel(caller('TL', 2), id(20), id(50)),
      ).rejects.toThrow('Only the person who asked can withdraw the request.');
    });

    it('losing the race on the guarded update is a 409', async () => {
      prisma.requirementReplacementDaysRequest.updateMany.mockResolvedValueOnce(
        { count: 0 },
      );
      await expect(
        service.cancel(caller('TL', 1), id(20), id(50)),
      ).rejects.toThrow(ConflictException);
    });

    it('a job out of scope is a 404', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.cancel(caller('TL', 1), id(20), id(50)),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('list', () => {
    it('pages newest first with the page window and returns the total', async () => {
      prisma.requirementReplacementDaysRequest.count.mockResolvedValueOnce(23);
      const asked = caller('MANAGER');
      const page = await service.list(asked, id(20), { page: 2, pageSize: 10 });
      expect(prisma.requirement.findFirst).toHaveBeenCalledWith({
        where: { AND: [{ id: id(20) }, requirementScope(asked)] },
        select: { id: true },
      });
      expect(
        prisma.requirementReplacementDaysRequest.findMany,
      ).toHaveBeenCalledWith({
        where: { requirementId: id(20) },
        select: expect.any(Object) as unknown,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 10,
        take: 10,
      });
      expect(
        prisma.requirementReplacementDaysRequest.count,
      ).toHaveBeenCalledWith({ where: { requirementId: id(20) } });
      expect(page).toMatchObject({ total: 23, page: 2, pageSize: 10 });
    });

    it('a role that sees the days but not the job is a 404 and nothing is read', async () => {
      prisma.requirement.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.list(caller('TL'), id(20), { page: 1, pageSize: 20 }),
      ).rejects.toThrow(NotFoundException);
      expect(
        prisma.requirementReplacementDaysRequest.findMany,
      ).not.toHaveBeenCalled();
    });

    it('the 403 for a role that may not see the days comes before any read', async () => {
      await expect(
        service.list(caller('RECRUITER'), id(20), { page: 1, pageSize: 20 }),
      ).rejects.toThrow('You do not have permission to do this.');
      expect(prisma.requirement.findFirst).not.toHaveBeenCalled();
    });

    it('decidedAt is null until decided and an ISO time after', async () => {
      prisma.requirementReplacementDaysRequest.findMany.mockResolvedValueOnce([
        requestRow,
        {
          ...requestRow,
          decidedAt: new Date('2026-11-02T08:00:00Z'),
          status: 'APPROVED',
        },
      ]);
      const page = await service.list(caller('MANAGER'), id(20), {
        page: 1,
        pageSize: 20,
      });
      expect(page.items[0]?.decidedAt).toBeNull();
      expect(page.items[1]?.decidedAt).toBe('2026-11-02T08:00:00.000Z');
    });
  });

  it('daysText: zero is "0 days" and a null is "none"', () => {
    expect(daysText(0)).toBe('0 days');
    expect(daysText(null)).toBe('none');
  });
});

describe('RequirementReplacementDaysService, row lock finds nothing (T-1746)', () => {
  let prisma: ReturnType<typeof mockPrisma>;
  let service: RequirementReplacementDaysService;
  const dto = { replacementDays: 30, reason: 'Client asked for longer' };

  beforeEach(() => {
    prisma = mockPrisma();
    service = new RequirementReplacementDaysService(
      prisma as unknown as PrismaService,
    );
    // The scope reads pass, then the job is archived before FOR UPDATE: the raw lock returns no row.
    prisma.$queryRaw.mockResolvedValue([]);
  });

  const nothingWritten = () => {
    expect(
      prisma.requirementReplacementDaysRequest.create,
    ).not.toHaveBeenCalled();
    expect(
      prisma.requirementReplacementDaysRequest.updateMany,
    ).not.toHaveBeenCalled();
    expect(prisma.requirement.update).not.toHaveBeenCalled();
    expect(prisma.requirementChange.create).not.toHaveBeenCalled();
    expect(prisma.notification.createMany).not.toHaveBeenCalled();
  };

  it('create: a 404 with no request row and no notice', async () => {
    const err: unknown = await service
      .create(caller('TL'), id(20), dto)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect((err as NotFoundException).message).toBe(
      'This requirement was not found.',
    );
    nothingWritten();
  });

  it('approve: a 404 and nothing is decided or changed', async () => {
    await expect(
      service.approve(caller('MANAGER', 7), id(20), id(50)),
    ).rejects.toThrow('This requirement was not found.');
    expect(
      prisma.requirementReplacementDaysRequest.findFirst,
    ).not.toHaveBeenCalled();
    nothingWritten();
  });

  it('reject: a 404 and the request stays waiting', async () => {
    await expect(
      service.reject(caller('BOSS', 7), id(20), id(50), { reason: 'No' }),
    ).rejects.toThrow(NotFoundException);
    nothingWritten();
  });

  it('cancel: a 404 and the request is not marked CANCELLED', async () => {
    await expect(
      service.cancel(caller('TL', 1), id(20), id(50)),
    ).rejects.toThrow(NotFoundException);
    nothingWritten();
  });
});
