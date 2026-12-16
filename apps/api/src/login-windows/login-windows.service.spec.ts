import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { LOGIN_WINDOW_MAX_DAYS } from '@fa/shared';
import { addDays, toDbDate } from '../common/date-only.js';
import { userEditScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { CreateLoginWindowDto } from './dto/create-login-window.dto.js';
import type { ListLoginWindowsQuery } from './dto/list-login-windows.query.js';
import {
  LOGIN_WINDOW_MAX_LIVE,
  LoginWindowsService,
} from './login-windows.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const PERSON = '7a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const WINDOW = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const caller = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role: 'BOSS' as const,
  reportsToId: null,
};
/** 06 Dec 2026, 10:00 India (04:30 UTC). */
const NOW = new Date('2026-12-06T04:30:00Z');
const TODAY = '2026-12-06';
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);

function windowRow(
  over: Partial<{
    startDate: string;
    endDate: string;
    revokedAt: Date | null;
  }> = {},
) {
  return {
    id: WINDOW,
    startDate: day(over.startDate ?? '2026-12-06'),
    endDate: day(over.endDate ?? '2026-12-10'),
    reason: 'Hospital visit',
    revokedAt: over.revokedAt ?? null,
    user: { id: PERSON, name: 'Deepa' },
    grantedBy: { id: ME, name: 'Deepa' },
  };
}

function query(over: Partial<ListLoginWindowsQuery> = {}) {
  return { page: 1, pageSize: 20, ...over } as ListLoginWindowsQuery;
}

function dto(over: Partial<CreateLoginWindowDto> = {}): CreateLoginWindowDto {
  return {
    userId: PERSON,
    startDate: '2026-12-07',
    endDate: '2026-12-09',
    reason: 'Hospital visit',
    ...over,
  };
}

describe('LoginWindowsService', () => {
  let prisma: {
    loginWindow: Record<
      | 'findMany'
      | 'count'
      | 'findFirst'
      | 'create'
      | 'updateMany'
      | 'findFirstOrThrow',
      ReturnType<typeof vi.fn>
    >;
    user: { findFirst: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
    $executeRaw: ReturnType<typeof vi.fn>;
  };
  let service: LoginWindowsService;

  beforeEach(() => {
    prisma = {
      loginWindow: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
        findFirst: vi.fn().mockResolvedValue({ id: WINDOW }),
        create: vi.fn().mockResolvedValue(windowRow()),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findFirstOrThrow: vi.fn().mockResolvedValue(windowRow()),
      },
      user: {
        findFirst: vi.fn().mockResolvedValue({ id: PERSON, archivedAt: null }),
      },
      $transaction: vi.fn((ops: unknown) =>
        typeof ops === 'function'
          ? (ops as (tx: unknown) => unknown)(prisma)
          : Promise.all(ops as Promise<unknown>[]),
      ),
      $executeRaw: vi.fn().mockResolvedValue(1),
    };
    service = new LoginWindowsService(prisma as unknown as PrismaService);
  });

  describe('list', () => {
    it('scopes to the people the caller may edit, newest first, with no live term by default', async () => {
      await service.list(caller, query({ page: 2, pageSize: 25 }), NOW);
      const where = { AND: [{ user: userEditScope(caller) }, {}, {}] };
      expect(prisma.loginWindow.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          skip: 25,
          take: 25,
        }),
      );
      expect(prisma.loginWindow.count).toHaveBeenCalledWith({ where });
      expect(where.AND[0]).toEqual({ user: { agencyId: caller.agencyId } });
    });

    it('live hides revoked and ended windows using the India day', async () => {
      await service.list(caller, query({ live: true }), NOW);
      const where = prisma.loginWindow.count.mock.calls[0]![0].where;
      expect(where.AND).toContainEqual({
        revokedAt: null,
        endDate: { gte: toDbDate(TODAY) },
      });
      expect(prisma.loginWindow.findMany.mock.calls[0]![0].where).toEqual(
        where,
      );
    });

    it('uses the India day, not the UTC day, for the live cut-off', async () => {
      // 05 Dec 2026 20:00 UTC is already 06 Dec in India.
      await service.list(
        caller,
        query({ live: true }),
        new Date('2026-12-05T20:00:00Z'),
      );
      const where = prisma.loginWindow.count.mock.calls[0]![0].where;
      expect(where.AND).toContainEqual({
        revokedAt: null,
        endDate: { gte: day('2026-12-06') },
      });
    });

    it('adds the person filter only when a userId is given', async () => {
      await service.list(caller, query({ userId: PERSON }), NOW);
      expect(
        prisma.loginWindow.findMany.mock.calls[0]![0].where.AND,
      ).toContainEqual({ userId: PERSON });
    });

    it('live false with a person keeps revoked and ended windows: only scope and person terms', async () => {
      await service.list(caller, query({ userId: PERSON, live: false }), NOW);
      const where = prisma.loginWindow.findMany.mock.calls[0]![0].where;
      expect(where).toEqual({
        AND: [{ user: userEditScope(caller) }, { userId: PERSON }, {}],
      });
      expect(JSON.stringify(where)).not.toContain('revokedAt');
      expect(JSON.stringify(where)).not.toContain('endDate');
    });

    it('returns an empty page past the end with the paging echoed', async () => {
      prisma.loginWindow.count.mockResolvedValue(3);
      const page = await service.list(
        caller,
        query({ page: 9, pageSize: 10 }),
        NOW,
      );
      expect(page).toEqual({ items: [], total: 3, page: 9, pageSize: 10 });
    });

    it('marks a window active only inside its dates and not revoked (both ends inclusive)', async () => {
      prisma.loginWindow.findMany.mockResolvedValue([
        windowRow({ startDate: '2026-12-01', endDate: '2026-12-10' }),
        windowRow({ startDate: '2026-12-01', endDate: '2026-12-05' }),
        windowRow({
          startDate: '2026-12-01',
          endDate: '2026-12-10',
          revokedAt: new Date('2026-12-05T01:00:00Z'),
        }),
        windowRow({ startDate: '2026-12-07', endDate: '2026-12-10' }),
        windowRow({ startDate: '2026-12-06', endDate: '2026-12-06' }),
      ]);
      const page = await service.list(caller, query(), NOW);
      expect(page.items.map((i) => i.active)).toEqual([
        true,
        false,
        false,
        false,
        true,
      ]);
      expect(page.items[2]!.revokedAt).toBe('2026-12-05T01:00:00.000Z');
      expect(page.items[0]!.revokedAt).toBeNull();
      expect(page.items[0]).toMatchObject({
        startDate: '2026-12-01',
        endDate: '2026-12-10',
      });
    });

    it('gives a TL, Recruiter or Accounts caller a scope that matches nobody', async () => {
      await service.list({ ...caller, role: 'TL' }, query(), NOW);
      const scope = prisma.loginWindow.findMany.mock.calls[0]![0].where.AND[0];
      expect(scope).toEqual({ user: userEditScope({ ...caller, role: 'TL' }) });
      expect(scope.user).not.toEqual({ agencyId: caller.agencyId });
    });
  });

  describe('create', () => {
    beforeEach(() => {
      prisma.loginWindow.findFirst.mockResolvedValue(null);
    });

    it('refuses a start date in the past before any lookup', async () => {
      await expect(
        service.create(caller, dto({ startDate: '2026-12-05' }), NOW),
      ).rejects.toThrow(
        new BadRequestException('The window cannot start in the past.'),
      );
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
    });

    it('accepts a window that starts today (boundary)', async () => {
      const res = await service.create(
        caller,
        dto({ startDate: TODAY, endDate: TODAY }),
        NOW,
      );
      expect(res.id).toBe(WINDOW);
    });

    it('refuses an end date before the start date, accepts a single day', async () => {
      await expect(
        service.create(
          caller,
          dto({ startDate: '2026-12-10', endDate: '2026-12-09' }),
          NOW,
        ),
      ).rejects.toThrow(
        new BadRequestException(
          'The end date must be on or after the start date.',
        ),
      );
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
      await expect(
        service.create(
          caller,
          dto({ startDate: '2026-12-10', endDate: '2026-12-10' }),
          NOW,
        ),
      ).resolves.toBeDefined();
    });

    it('enforces the longest window inclusively', async () => {
      const start = '2026-12-07';
      await expect(
        service.create(
          caller,
          dto({
            startDate: start,
            endDate: addDays(start, LOGIN_WINDOW_MAX_DAYS - 1),
          }),
          NOW,
        ),
      ).resolves.toBeDefined();
      await expect(
        service.create(
          caller,
          dto({
            startDate: start,
            endDate: addDays(start, LOGIN_WINDOW_MAX_DAYS),
          }),
          NOW,
        ),
      ).rejects.toThrow(
        new BadRequestException(
          `A window can last at most ${LOGIN_WINDOW_MAX_DAYS} days.`,
        ),
      );
    });

    it('looks the person up inside the caller scope and 404s when out of reach', async () => {
      prisma.user.findFirst.mockResolvedValue(null);
      await expect(service.create(caller, dto(), NOW)).rejects.toThrow(
        new NotFoundException('This person was not found.'),
      );
      expect(prisma.user.findFirst).toHaveBeenCalledWith({
        where: { AND: [{ id: PERSON }, userEditScope(caller)] },
        select: { id: true, archivedAt: true },
      });
      expect(prisma.loginWindow.create).not.toHaveBeenCalled();
    });

    it('404s for an archived person', async () => {
      prisma.user.findFirst.mockResolvedValue({
        id: PERSON,
        archivedAt: new Date('2026-11-01T00:00:00Z'),
      });
      await expect(service.create(caller, dto(), NOW)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.loginWindow.create).not.toHaveBeenCalled();
    });

    it('writes the window with the caller as grantor and database dates', async () => {
      const res = await service.create(caller, dto(), NOW);
      expect(prisma.loginWindow.create).toHaveBeenCalledWith({
        data: {
          userId: PERSON,
          startDate: toDbDate('2026-12-07'),
          endDate: toDbDate('2026-12-09'),
          reason: 'Hospital visit',
          grantedById: ME,
        },
        select: expect.objectContaining({
          user: { select: { id: true, name: true } },
          grantedBy: { select: { id: true, name: true } },
        }),
      });
      expect(res).toMatchObject({
        id: WINDOW,
        user: { id: PERSON, name: 'Deepa' },
        grantedBy: { id: ME, name: 'Deepa' },
        revokedAt: null,
      });
    });

    it('lets an Owner grant a window to their own record when the scope finds it (grantor and person are the caller)', async () => {
      prisma.user.findFirst.mockResolvedValue({ id: ME, archivedAt: null });
      await service.create(caller, dto({ userId: ME }), NOW);
      expect(prisma.user.findFirst).toHaveBeenCalledWith({
        where: { AND: [{ id: ME }, userEditScope(caller)] },
        select: { id: true, archivedAt: true },
      });
      expect(prisma.loginWindow.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ userId: ME, grantedById: ME }),
        }),
      );
    });

    it('accepts a single-day window starting today in India when UTC is still yesterday', async () => {
      const res = await service.create(
        caller,
        dto({ startDate: '2026-12-06', endDate: '2026-12-06' }),
        new Date('2026-12-05T20:00:00Z'),
      );
      expect(res.id).toBe(WINDOW);
      expect(prisma.loginWindow.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            startDate: toDbDate('2026-12-06'),
            endDate: toDbDate('2026-12-06'),
          }),
        }),
      );
    });

    describe('duplicates and cap', () => {
      it('locks the person, then checks live windows for the same dates', async () => {
        await service.create(caller, dto(), NOW);
        const sql = (prisma.$executeRaw.mock.calls[0]![0] as string[]).join('');
        expect(sql).toContain('pg_advisory_xact_lock');
        expect(prisma.$executeRaw.mock.calls[0]![1]).toBe(
          `login_windows:${PERSON}`,
        );
        const live = {
          userId: PERSON,
          revokedAt: null,
          endDate: { gte: day(TODAY) },
        };
        expect(prisma.loginWindow.findFirst).toHaveBeenCalledWith({
          where: {
            ...live,
            startDate: day('2026-12-07'),
            endDate: day('2026-12-09'),
          },
          select: { id: true },
        });
        expect(prisma.loginWindow.count).toHaveBeenCalledWith({ where: live });
      });

      it('rejects an identical live window with 409 and writes nothing', async () => {
        prisma.loginWindow.findFirst.mockResolvedValue({ id: WINDOW });
        await expect(service.create(caller, dto(), NOW)).rejects.toMatchObject({
          status: 409,
          message: 'This person already has a sign-in window for these dates.',
        });
        expect(prisma.loginWindow.create).not.toHaveBeenCalled();
      });

      it('rejects at the cap with 409', async () => {
        prisma.loginWindow.count.mockResolvedValue(LOGIN_WINDOW_MAX_LIVE);
        await expect(service.create(caller, dto(), NOW)).rejects.toMatchObject({
          status: 409,
        });
        expect(prisma.loginWindow.create).not.toHaveBeenCalled();
      });

      it('allows one below the cap', async () => {
        prisma.loginWindow.count.mockResolvedValue(LOGIN_WINDOW_MAX_LIVE - 1);
        await service.create(caller, dto(), NOW);
        expect(prisma.loginWindow.create).toHaveBeenCalledTimes(1);
      });

      it('does not lock or write for an out-of-scope person', async () => {
        prisma.user.findFirst.mockResolvedValue(null);
        await expect(service.create(caller, dto(), NOW)).rejects.toMatchObject({
          status: 404,
        });
        expect(prisma.$executeRaw).not.toHaveBeenCalled();
      });
    });

    it('reports active true for a window created for today and false for a later start', async () => {
      prisma.loginWindow.create.mockResolvedValueOnce(
        windowRow({ startDate: '2026-12-06', endDate: '2026-12-08' }),
      );
      expect((await service.create(caller, dto(), NOW)).active).toBe(true);
      prisma.loginWindow.create.mockResolvedValueOnce(
        windowRow({ startDate: '2026-12-07', endDate: '2026-12-08' }),
      );
      expect((await service.create(caller, dto(), NOW)).active).toBe(false);
    });

    it('measures "today" in India time', async () => {
      // 05 Dec 20:00 UTC = 06 Dec 01:30 India: starting on 05 Dec is the past.
      await expect(
        service.create(
          caller,
          dto({ startDate: '2026-12-05', endDate: '2026-12-06' }),
          new Date('2026-12-05T20:00:00Z'),
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('revoke', () => {
    it('404s when the window is outside the caller reach and writes nothing', async () => {
      prisma.loginWindow.findFirst.mockResolvedValue(null);
      await expect(service.revoke(caller, WINDOW, NOW)).rejects.toThrow(
        new NotFoundException('This sign-in window was not found.'),
      );
      expect(prisma.loginWindow.findFirst).toHaveBeenCalledWith({
        where: { AND: [{ id: WINDOW }, { user: userEditScope(caller) }] },
        select: { id: true },
      });
      expect(prisma.loginWindow.updateMany).not.toHaveBeenCalled();
    });

    it('409s when it was already revoked and does not re-read', async () => {
      prisma.loginWindow.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.revoke(caller, WINDOW, NOW)).rejects.toThrow(
        new ConflictException('This sign-in window was already revoked.'),
      );
      expect(prisma.loginWindow.findFirstOrThrow).not.toHaveBeenCalled();
    });

    it('stamps who and when, guarded on the window still standing, and reports it inactive', async () => {
      prisma.loginWindow.findFirstOrThrow.mockResolvedValue(
        windowRow({
          startDate: '2026-12-01',
          endDate: '2026-12-20',
          revokedAt: NOW,
        }),
      );
      const res = await service.revoke(caller, WINDOW, NOW);
      expect(prisma.loginWindow.updateMany).toHaveBeenCalledWith({
        where: { id: WINDOW, revokedAt: null },
        data: { revokedAt: NOW, revokedById: ME },
      });
      expect(res.revokedAt).toBe(NOW.toISOString());
      expect(res.active).toBe(false);
    });
  });
});
