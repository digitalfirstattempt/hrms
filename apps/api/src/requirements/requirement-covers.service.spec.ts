import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import { requirementScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { assignableScope } from './requirements.service.js';
import {
  assertCanCover,
  RequirementCoversService,
} from './requirement-covers.service.js';

describe('assertCanCover (T-1731, Excel FLOW-052)', () => {
  it.each<Role>(['BOSS', 'MANAGER'])('lets %s through', (role) => {
    expect(() => assertCanCover({ role })).not.toThrow();
  });

  it.each(ROLES.filter((r) => r !== 'BOSS' && r !== 'MANAGER'))(
    'refuses %s with 403',
    (role) => {
      expect(() => assertCanCover({ role })).toThrow(ForbiddenException);
    },
  );
});

describe('RequirementCoversService create and cancel (T-1731 fix)', () => {
  const caller = (role: Role) => ({
    id: 'u1',
    role,
    reportsToId: null,
    agencyId: 'a1',
  });
  const dto = {
    fromUserId: 'f',
    toUserId: 't',
    startsOn: '2030-01-01',
    endsOn: '2030-01-02',
  };

  it.each<Role>(['TL', 'RECRUITER', 'ACCOUNTS'])(
    '%s is refused on create and cancel before any query runs',
    async (role) => {
      const findFirst = vi.fn();
      const svc = new RequirementCoversService({
        requirement: { findFirst },
      } as unknown as PrismaService);
      await expect(svc.create(caller(role), 'r1', dto)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(svc.cancel(caller(role), 'r1', 'c1')).rejects.toThrow(
        ForbiddenException,
      );
      expect(findFirst).not.toHaveBeenCalled();
    },
  );

  it.each<Role>(['BOSS', 'MANAGER'])(
    '%s passes the role check on cancel and reaches the requirement lookup',
    async (role) => {
      const findFirst = vi.fn().mockResolvedValue(null);
      const svc = new RequirementCoversService({
        requirement: { findFirst },
      } as unknown as PrismaService);
      await expect(svc.cancel(caller(role), 'r1', 'c1')).rejects.toThrow(
        NotFoundException,
      );
      expect(findFirst).toHaveBeenCalledTimes(1);
    },
  );

  it('a one-day, a year-long and a two-year cover all pass the date checks: no length cap (D-1768, Excel FLOW-052)', async () => {
    for (const endsOn of ['2030-01-01', '2030-12-31', '2032-01-01']) {
      const findMany = vi.fn().mockResolvedValue([]);
      const svc = new RequirementCoversService({
        requirement: { findFirst: vi.fn().mockResolvedValue({ id: 'r1' }) },
        user: { findMany },
      } as unknown as PrismaService);
      // Passes the date checks and stops at the people check (no people found).
      await expect(
        svc.create(
          caller('MANAGER'),
          'r1',
          { ...dto, startsOn: '2030-01-01', endsOn },
          new Date('2029-12-01T00:00:00Z'),
        ),
      ).rejects.toThrow('Choose active team leads or recruiters');
      expect(findMany).toHaveBeenCalledTimes(1);
    }
  });

  it('an end date before the start date is still refused', async () => {
    const svc = new RequirementCoversService({
      requirement: { findFirst: vi.fn().mockResolvedValue({ id: 'r1' }) },
    } as unknown as PrismaService);
    await expect(
      svc.create(
        caller('MANAGER'),
        'r1',
        { ...dto, startsOn: '2030-01-05', endsOn: '2030-01-02' },
        new Date('2029-12-01T00:00:00Z'),
      ),
    ).rejects.toThrow('end date cannot be before');
  });
});

vi.mock('../common/cover-notices.js', () => ({
  notifyCover: vi.fn(async () => undefined),
}));

describe('RequirementCoversService behaviour (T-1644, T-1731)', () => {
  const AGENCY = '00000000-0000-4000-8000-000000000001';
  const ME = 'me';
  const FROM = 'from';
  const TO = 'to';
  const REQ = 'req';
  const COVER = 'cover';
  const NOW = new Date('2026-12-06T18:45:00.000Z'); // 7 Dec 2026 in India
  const manager = {
    id: ME,
    role: 'MANAGER' as const,
    reportsToId: null,
    agencyId: AGENCY,
  };
  const dto = {
    fromUserId: FROM,
    toUserId: TO,
    startsOn: '2026-12-10',
    endsOn: '2026-12-20',
  };

  const coverRow = {
    id: COVER,
    fromUser: { id: FROM, name: 'Deepa', role: 'TL' },
    toUser: { id: TO, name: 'Deepa', role: 'RECRUITER' },
    startsOn: new Date('2026-12-10T00:00:00.000Z'),
    endsOn: new Date('2026-12-20T00:00:00.000Z'),
    status: 'PENDING',
    createdBy: { id: ME, name: 'Deepa', role: 'MANAGER' },
    createdAt: new Date('2026-12-06T18:45:00.000Z'),
  };
  const detail = {
    requirementId: REQ,
    fromUserId: FROM,
    toUserId: TO,
    createdById: ME,
    endsOn: new Date('2026-12-20T00:00:00.000Z'),
    requirement: { title: 'Accountant' },
    fromUser: { id: FROM, name: 'Deepa', archivedAt: null as Date | null },
    toUser: { id: TO, name: 'Deepa', archivedAt: null as Date | null },
  };

  function build() {
    const tx = {
      $queryRaw: vi.fn(async () => [{ id: REQ }] as { id: string }[]),
      requirementAssignment: {
        findFirst: vi.fn(async (args: { where: { userId: string } }) =>
          args.where.userId === FROM ? { id: 'a-from' } : null,
        ),
        delete: vi.fn(async () => ({})),
        create: vi.fn(async () => ({})),
        deleteMany: vi.fn(async () => ({ count: 1 })),
      },
      requirementAssignmentChange: {
        create: vi.fn(async () => ({})),
        createMany: vi.fn(async () => ({ count: 2 })),
      },
      requirementCover: {
        count: vi.fn(async () => 0),
        create: vi.fn(async () => ({ id: COVER })),
        findFirst: vi.fn(async () => ({ status: 'PENDING' })),
        findFirstOrThrow: vi.fn(async () => detail),
        updateMany: vi.fn(async (_args?: unknown) => ({ count: 1 })),
        update: vi.fn(async () => ({})),
      },
    };
    const prisma = {
      requirement: { findFirst: vi.fn(async () => ({ id: REQ })) },
      user: {
        findMany: vi.fn(async () => [{ id: FROM }, { id: TO }]),
      },
      requirementCover: {
        findMany: vi.fn(async () => [] as unknown[]),
        count: vi.fn(async () => 0),
        findFirstOrThrow: vi.fn(async () => coverRow),
      },
      $transaction: vi.fn(async (arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (t: typeof tx) => unknown)(tx)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    const service = new RequirementCoversService(
      prisma as unknown as PrismaService,
    );
    return { prisma, tx, service };
  }

  describe('list', () => {
    it('reads a requirement in scope (archived allowed) and filters by status when given', async () => {
      const { prisma, service } = build();
      prisma.requirementCover.findMany.mockResolvedValue([coverRow]);
      prisma.requirementCover.count.mockResolvedValue(11);
      const out = await service.list(manager, REQ, {
        page: 2,
        pageSize: 5,
        status: 'ACTIVE',
      });
      expect(prisma.requirement.findFirst).toHaveBeenCalledWith({
        where: { AND: [{ id: REQ }, requirementScope(manager), {}] },
        select: { id: true },
      });
      const where = { requirementId: REQ, status: 'ACTIVE' };
      expect(prisma.requirementCover.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where,
          orderBy: [{ startsOn: 'desc' }, { id: 'desc' }],
          skip: 5,
          take: 5,
        }),
      );
      expect(prisma.requirementCover.count).toHaveBeenCalledWith({ where });
      expect(out).toMatchObject({ total: 11, page: 2, pageSize: 5 });
      expect(out.items[0]).toMatchObject({
        id: COVER,
        startsOn: '2026-12-10',
        endsOn: '2026-12-20',
        createdAt: '2026-12-06T18:45:00.000Z',
      });
    });

    it('adds no status key when none is asked, and gives empty items for a page past the end', async () => {
      const { prisma, service } = build();
      prisma.requirementCover.count.mockResolvedValue(3);
      const out = await service.list(manager, REQ, { page: 9, pageSize: 20 });
      expect(prisma.requirementCover.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { requirementId: REQ } }),
      );
      expect(out).toEqual({ items: [], total: 3, page: 9, pageSize: 20 });
    });

    it('is 404 for a requirement outside scope and reads no cover', async () => {
      const { prisma, service } = build();
      prisma.requirement.findFirst.mockResolvedValue(null as never);
      await expect(
        service.list(manager, REQ, { page: 1, pageSize: 20 }),
      ).rejects.toThrow('This requirement was not found.');
      expect(prisma.requirementCover.findMany).not.toHaveBeenCalled();
    });
  });

  describe('create', () => {
    it('is 404 on a missing or archived requirement before reading people', async () => {
      const { prisma, service } = build();
      prisma.requirement.findFirst.mockResolvedValue(null as never);
      await expect(service.create(manager, REQ, dto, NOW)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.requirement.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [{ id: REQ }, requirementScope(manager), { archivedAt: null }],
        },
        select: { id: true },
      });
      expect(prisma.user.findMany).not.toHaveBeenCalled();
    });

    it('refuses the same person on both sides before any write', async () => {
      const { prisma, service } = build();
      await expect(
        service.create(manager, REQ, { ...dto, toUserId: FROM }, NOW),
      ).rejects.toThrow('Choose two different people.');
      expect(prisma.user.findMany).not.toHaveBeenCalled();
    });

    it('refuses a start before today in India and accepts today', async () => {
      const { tx, service } = build();
      // 18:45Z on 6 Dec is already 7 Dec in India.
      await expect(
        service.create(manager, REQ, { ...dto, startsOn: '2026-12-06' }, NOW),
      ).rejects.toThrow('The cover cannot start in the past.');
      await service.create(
        manager,
        REQ,
        { ...dto, startsOn: '2026-12-07' },
        NOW,
      );
      expect(tx.requirementCover.create).toHaveBeenCalledTimes(1);
    });

    it('refuses an end date before the start, and accepts equal dates', async () => {
      const { tx, service } = build();
      await expect(
        service.create(
          manager,
          REQ,
          { ...dto, startsOn: '2026-12-10', endsOn: '2026-12-09' },
          NOW,
        ),
      ).rejects.toThrow('The end date cannot be before the start date.');
      await service.create(
        manager,
        REQ,
        { ...dto, startsOn: '2026-12-10', endsOn: '2026-12-10' },
        NOW,
      );
      expect(tx.requirementCover.create).toHaveBeenCalledTimes(1);
    });

    it('looks both people up as active and assignable and refuses when one is missing', async () => {
      const { prisma, service } = build();
      prisma.user.findMany.mockResolvedValue([{ id: FROM }]);
      await expect(service.create(manager, REQ, dto, NOW)).rejects.toThrow(
        'Choose active team leads or recruiters you may assign.',
      );
      expect(prisma.user.findMany).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: { in: [FROM, TO] } },
            { archivedAt: null },
            assignableScope(manager),
          ],
        },
        select: { id: true },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('is 404 when the requirement is archived between the check and the lock', async () => {
      const { tx, service } = build();
      tx.$queryRaw.mockResolvedValue([]);
      await expect(service.create(manager, REQ, dto, NOW)).rejects.toThrow(
        NotFoundException,
      );
      expect(tx.requirementCover.create).not.toHaveBeenCalled();
    });

    it('refuses when the covered person is not on the requirement', async () => {
      const { tx, service } = build();
      tx.requirementAssignment.findFirst.mockResolvedValue(null);
      await expect(service.create(manager, REQ, dto, NOW)).rejects.toThrow(
        new BadRequestException(
          'The person being covered is not assigned to this requirement.',
        ),
      );
      expect(tx.requirementCover.create).not.toHaveBeenCalled();
    });

    it('is 409 when the covering person is already assigned', async () => {
      const { tx, service } = build();
      tx.requirementAssignment.findFirst.mockResolvedValue({ id: 'x' });
      await expect(service.create(manager, REQ, dto, NOW)).rejects.toThrow(
        new ConflictException(
          'The person who covers is already assigned to this requirement.',
        ),
      );
      expect(tx.requirementCover.create).not.toHaveBeenCalled();
    });

    it('is 409 when either person is already in an open cover on this requirement', async () => {
      const { tx, service } = build();
      tx.requirementCover.count.mockResolvedValue(1);
      await expect(service.create(manager, REQ, dto, NOW)).rejects.toThrow(
        new ConflictException(
          'One of these people is already in a cover on this requirement.',
        ),
      );
      expect(tx.requirementCover.count).toHaveBeenCalledWith({
        where: {
          requirementId: REQ,
          status: { in: ['PENDING', 'ACTIVE'] },
          OR: [
            { fromUserId: { in: [FROM, TO] } },
            { toUserId: { in: [FROM, TO] } },
          ],
        },
      });
      expect(tx.requirementCover.create).not.toHaveBeenCalled();
    });

    it('writes a waiting cover for a future start without swapping anyone', async () => {
      const { tx, service } = build();
      const out = await service.create(manager, REQ, dto, NOW);
      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(tx.requirementCover.create).toHaveBeenCalledWith({
        data: {
          requirementId: REQ,
          fromUserId: FROM,
          toUserId: TO,
          startsOn: new Date('2026-12-10T00:00:00.000Z'),
          endsOn: new Date('2026-12-20T00:00:00.000Z'),
          createdById: ME,
        },
        select: { id: true },
      });
      expect(tx.requirementCover.updateMany).not.toHaveBeenCalled();
      expect(tx.requirementAssignment.delete).not.toHaveBeenCalled();
      expect(tx.requirementAssignment.create).not.toHaveBeenCalled();
      expect(out.id).toBe(COVER);
    });

    it('swaps at once when the start is today, auditing both ends as the creator and telling the two people', async () => {
      const { tx, service } = build();
      const { notifyCover } = await import('../common/cover-notices.js');
      vi.mocked(notifyCover).mockClear();
      await service.create(
        manager,
        REQ,
        { ...dto, startsOn: '2026-12-07' },
        NOW,
      );
      expect(tx.requirementCover.updateMany).toHaveBeenCalledWith({
        where: { id: COVER, status: 'PENDING' },
        data: { status: 'ACTIVE' },
      });
      expect(tx.requirementAssignment.delete).toHaveBeenCalledWith({
        where: { id: 'a-from' },
      });
      expect(tx.requirementAssignment.create).toHaveBeenCalledWith({
        data: { requirementId: REQ, userId: TO, assignedById: ME },
      });
      expect(tx.requirementAssignmentChange.createMany).toHaveBeenCalledWith({
        data: [
          {
            requirementId: REQ,
            userId: FROM,
            action: 'REMOVED',
            changedById: ME,
          },
          {
            requirementId: REQ,
            userId: TO,
            action: 'ASSIGNED',
            changedById: ME,
          },
        ],
      });
      expect(notifyCover).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({ id: COVER }),
        { kind: 'REQUIREMENT_COVER', title: 'Accountant' },
        'started',
      );
    });
  });

  describe('start and end through the runner', () => {
    async function runStart(
      setup: (tx: ReturnType<typeof build>['tx']) => void,
    ) {
      const built = build();
      built.prisma.requirementCover.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: COVER, requirementId: REQ }]);
      setup(built.tx);
      const { notifyCover } = await import('../common/cover-notices.js');
      vi.mocked(notifyCover).mockClear();
      await built.service.processDue(NOW);
      return { ...built, notifyCover };
    }

    async function runEnd(setup: (tx: ReturnType<typeof build>['tx']) => void) {
      const built = build();
      built.prisma.requirementCover.findMany
        .mockResolvedValueOnce([{ id: COVER, requirementId: REQ }])
        .mockResolvedValueOnce([]);
      setup(built.tx);
      const { notifyCover } = await import('../common/cover-notices.js');
      vi.mocked(notifyCover).mockClear();
      await built.service.processDue(NOW);
      return { ...built, notifyCover };
    }

    it('swaps the two people, audits both and tells them when a waiting cover starts', async () => {
      const { tx, notifyCover } = await runStart(() => undefined);
      expect(tx.requirementAssignment.delete).toHaveBeenCalledWith({
        where: { id: 'a-from' },
      });
      expect(tx.requirementAssignment.create).toHaveBeenCalledWith({
        data: { requirementId: REQ, userId: TO, assignedById: ME },
      });
      expect(tx.requirementAssignmentChange.createMany).toHaveBeenCalledTimes(
        1,
      );
      expect(notifyCover).toHaveBeenCalledTimes(1);
    });

    it('does nothing more when a concurrent tick already started the cover', async () => {
      const { tx, notifyCover } = await runStart((t) => {
        t.requirementCover.updateMany.mockResolvedValue({ count: 0 });
      });
      expect(tx.requirementCover.findFirstOrThrow).not.toHaveBeenCalled();
      expect(tx.requirementAssignment.delete).not.toHaveBeenCalled();
      expect(notifyCover).not.toHaveBeenCalled();
    });

    it.each([
      [
        'the covered person is gone',
        (t: ReturnType<typeof build>['tx']) =>
          t.requirementAssignment.findFirst.mockResolvedValue(null as never),
      ],
      [
        'the covering person is already assigned',
        (t: ReturnType<typeof build>['tx']) =>
          t.requirementAssignment.findFirst.mockResolvedValue({
            id: 'x',
          } as never),
      ],
      [
        'the covering person is archived',
        (t: ReturnType<typeof build>['tx']) =>
          t.requirementCover.findFirstOrThrow.mockResolvedValue({
            ...detail,
            toUser: { ...detail.toUser, archivedAt: new Date() },
          } as never),
      ],
    ])('cancels the cover and swaps nobody when %s', async (_name, setup) => {
      const { tx, notifyCover } = await runStart(setup);
      expect(tx.requirementCover.update).toHaveBeenCalledWith({
        where: { id: COVER },
        data: { status: 'CANCELLED' },
      });
      expect(tx.requirementAssignment.delete).not.toHaveBeenCalled();
      expect(tx.requirementAssignment.create).not.toHaveBeenCalled();
      expect(tx.requirementAssignmentChange.createMany).not.toHaveBeenCalled();
      expect(notifyCover).not.toHaveBeenCalled();
    });

    it('end is a no-op when the cover is no longer ACTIVE', async () => {
      const { tx, notifyCover } = await runEnd((t) => {
        t.requirementCover.updateMany.mockResolvedValue({ count: 0 });
      });
      expect(tx.requirementCover.findFirstOrThrow).not.toHaveBeenCalled();
      expect(tx.requirementAssignment.deleteMany).not.toHaveBeenCalled();
      expect(notifyCover).not.toHaveBeenCalled();
    });

    it('end puts the original person back when they are not already back and are active', async () => {
      const { tx, notifyCover } = await runEnd((t) => {
        t.requirementAssignment.findFirst.mockResolvedValue(null as never);
      });
      expect(tx.requirementAssignment.create).toHaveBeenCalledWith({
        data: { requirementId: REQ, userId: FROM, assignedById: ME },
      });
      expect(tx.requirementAssignmentChange.create).toHaveBeenCalledTimes(2);
      expect(notifyCover).toHaveBeenCalledTimes(1);
    });

    it('end does not restore a person who is already back', async () => {
      const { tx } = await runEnd((t) => {
        t.requirementAssignment.findFirst.mockResolvedValue({
          id: 'back',
        } as never);
      });
      expect(tx.requirementAssignment.create).not.toHaveBeenCalled();
      // Only the covering person's REMOVED row.
      expect(tx.requirementAssignmentChange.create).toHaveBeenCalledTimes(1);
    });

    it('end does not restore an archived person', async () => {
      const { tx } = await runEnd((t) => {
        t.requirementAssignment.findFirst.mockResolvedValue(null as never);
        t.requirementCover.findFirstOrThrow.mockResolvedValue({
          ...detail,
          fromUser: { ...detail.fromUser, archivedAt: new Date() },
        } as never);
      });
      expect(tx.requirementAssignment.create).not.toHaveBeenCalled();
      expect(tx.requirementAssignmentChange.create).toHaveBeenCalledTimes(1);
    });

    it('end writes no REMOVED row when the covering person had no assignment left', async () => {
      const { tx } = await runEnd((t) => {
        t.requirementAssignment.deleteMany.mockResolvedValue({ count: 0 });
        t.requirementAssignment.findFirst.mockResolvedValue({
          id: 'back',
        } as never);
      });
      expect(tx.requirementAssignmentChange.create).not.toHaveBeenCalled();
    });
  });

  describe('cancel', () => {
    it('is 404 for a cover on another requirement', async () => {
      const { tx, service } = build();
      tx.requirementCover.findFirst.mockResolvedValue(null as never);
      await expect(service.cancel(manager, REQ, COVER)).rejects.toThrow(
        new NotFoundException('This cover was not found.'),
      );
      expect(tx.requirementCover.findFirst).toHaveBeenCalledWith({
        where: { id: COVER, requirementId: REQ },
        select: { status: true },
      });
    });

    it('marks a waiting cover CANCELLED with a guarded update and returns the re-read row', async () => {
      const { tx, service } = build();
      const out = await service.cancel(manager, REQ, COVER);
      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(tx.requirementCover.updateMany).toHaveBeenCalledTimes(1);
      expect(tx.requirementCover.updateMany).toHaveBeenCalledWith({
        where: { id: COVER, status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });
      expect(tx.requirementAssignment.deleteMany).not.toHaveBeenCalled();
      expect(out.id).toBe(COVER);
    });

    it('hands the work back at once for a running cover', async () => {
      const { tx, service } = build();
      tx.requirementCover.findFirst.mockResolvedValue({ status: 'ACTIVE' });
      // The original person is no longer on the job, and is active, so they are put back.
      tx.requirementAssignment.findFirst.mockResolvedValue(null);
      const { notifyCover } = await import('../common/cover-notices.js');
      vi.mocked(notifyCover).mockClear();
      await service.cancel(manager, REQ, COVER);
      expect(tx.requirementCover.updateMany).toHaveBeenCalledWith({
        where: { id: COVER, status: 'ACTIVE' },
        data: { status: 'CANCELLED' },
      });
      expect(tx.requirementAssignment.deleteMany).toHaveBeenCalledWith({
        where: { requirementId: REQ, userId: TO },
      });
      expect(tx.requirementAssignmentChange.create).toHaveBeenNthCalledWith(1, {
        data: {
          requirementId: REQ,
          userId: TO,
          action: 'REMOVED',
          changedById: ME,
        },
      });
      expect(tx.requirementAssignment.create).toHaveBeenCalledWith({
        data: { requirementId: REQ, userId: FROM, assignedById: ME },
      });
      expect(tx.requirementAssignmentChange.create).toHaveBeenNthCalledWith(2, {
        data: {
          requirementId: REQ,
          userId: FROM,
          action: 'ASSIGNED',
          changedById: ME,
        },
      });
      expect(notifyCover).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({ id: COVER }),
        { kind: 'REQUIREMENT_COVER', title: 'Accountant' },
        'ended',
      );
    });

    it.each(['ENDED', 'CANCELLED'])(
      'is 409 for a cover already %s',
      async (status) => {
        const { tx, service } = build();
        tx.requirementCover.findFirst.mockResolvedValue({ status });
        await expect(service.cancel(manager, REQ, COVER)).rejects.toThrow(
          new ConflictException('This cover has already finished.'),
        );
        expect(tx.requirementCover.updateMany).not.toHaveBeenCalled();
      },
    );

    it('is 404 for an archived requirement and writes nothing', async () => {
      const { prisma, service } = build();
      prisma.requirement.findFirst.mockResolvedValue(null as never);
      await expect(service.cancel(manager, REQ, COVER)).rejects.toThrow(
        'This requirement was not found.',
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('processDue', () => {
    it('counts ending and starting rows, ends first, each under the requirement lock', async () => {
      const { prisma, tx, service } = build();
      const order: string[] = [];
      prisma.requirementCover.findMany
        .mockResolvedValueOnce([
          { id: 'e1', requirementId: 'r1' },
          { id: 'e2', requirementId: 'r2' },
        ])
        .mockResolvedValueOnce([{ id: 's1', requirementId: 'r3' }]);
      tx.requirementCover.updateMany.mockImplementation(
        async (args?: unknown) => {
          order.push((args as { where: { id: string } }).where.id);
          return { count: 0 };
        },
      );
      const n = await service.processDue(NOW);
      expect(n).toBe(3);
      expect(order).toEqual(['e1', 'e2', 's1']);
      expect(tx.$queryRaw).toHaveBeenCalledTimes(3);
      const today = new Date('2026-12-07T00:00:00.000Z');
      expect(prisma.requirementCover.findMany).toHaveBeenNthCalledWith(1, {
        where: { status: 'ACTIVE', endsOn: { lt: today } },
        select: { id: true, requirementId: true },
        take: 200,
      });
      expect(prisma.requirementCover.findMany).toHaveBeenNthCalledWith(2, {
        where: { status: 'PENDING', startsOn: { lte: today } },
        select: { id: true, requirementId: true },
        take: 200,
      });
    });

    it('does nothing and returns 0 when no cover is due', async () => {
      const { prisma, service } = build();
      expect(await service.processDue(NOW)).toBe(0);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('starts a due waiting cover and ends a due running one', async () => {
      const { prisma, tx, service } = build();
      prisma.requirementCover.findMany
        .mockResolvedValueOnce([{ id: 'e1', requirementId: REQ }])
        .mockResolvedValueOnce([{ id: 's1', requirementId: REQ }]);
      await service.processDue(NOW);
      expect(tx.requirementCover.updateMany).toHaveBeenNthCalledWith(1, {
        where: { id: 'e1', status: 'ACTIVE' },
        data: { status: 'ENDED' },
      });
      expect(tx.requirementCover.updateMany).toHaveBeenNthCalledWith(2, {
        where: { id: 's1', status: 'PENDING' },
        data: { status: 'ACTIVE' },
      });
    });

    it('is 404 inside the tick when a due requirement is gone, and stops', async () => {
      const { prisma, tx, service } = build();
      prisma.requirementCover.findMany
        .mockResolvedValueOnce([{ id: 'e1', requirementId: REQ }])
        .mockResolvedValueOnce([]);
      tx.$queryRaw.mockResolvedValue([]);
      await expect(service.processDue(NOW)).rejects.toThrow(NotFoundException);
      expect(tx.requirementCover.updateMany).not.toHaveBeenCalled();
    });
  });
});
