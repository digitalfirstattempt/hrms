import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { DAILY_COUNT_ROLES } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import { peopleScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { DailyCountsService } from './daily-counts.service.js';

const ME = '00000000-0000-4000-8000-000000000001';
const ANN = '00000000-0000-4000-8000-000000000002';
const ROW = '00000000-0000-4000-8000-000000000003';

describe('DailyCountsService', () => {
  // 5 Nov 2026, 10:00 India.
  const NOW = new Date('2026-11-05T04:30:00Z');
  const recruiter = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ME,
    role: 'RECRUITER' as const,
    reportsToId: null,
  };
  const owner = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ANN,
    role: 'BOSS' as const,
    reportsToId: null,
  };
  const counts = { calls: 40, lineups: 5, interviews: 2, selections: 1 };

  let tx: {
    dailyCount: {
      findUnique: ReturnType<typeof vi.fn>;
      upsert: ReturnType<typeof vi.fn>;
    };
    dailyCountChange: { create: ReturnType<typeof vi.fn> };
  };
  let prisma: {
    user: { findFirst: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let service: DailyCountsService;

  beforeEach(() => {
    tx = {
      dailyCount: {
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn().mockResolvedValue({
          id: ROW,
          day: new Date('2026-11-04T00:00:00Z'),
          ...counts,
        }),
      },
      dailyCountChange: { create: vi.fn().mockResolvedValue({}) },
    };
    prisma = {
      user: { findFirst: vi.fn().mockResolvedValue({ id: ME, name: 'Deepa' }) },
      $transaction: vi.fn((fn: (client: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
    };
    service = new DailyCountsService(prisma as unknown as PrismaService);
  });

  it("saves the caller's own day and audits the first save", async () => {
    const res = await service.saveMine(
      recruiter,
      { day: '2026-11-04', ...counts },
      NOW,
    );
    expect(res).toEqual({ day: '2026-11-04', ...counts });
    expect(tx.dailyCount.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ userId: ME, enteredById: ME }),
      }),
    );
    expect(tx.dailyCountChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        dailyCountId: ROW,
        fromValue: undefined,
        toValue: counts,
        reason: null,
        changedById: ME,
      }),
    });
  });

  it('writes no audit row when a save changes nothing', async () => {
    tx.dailyCount.findUnique.mockResolvedValue(counts);
    await service.saveMine(recruiter, { day: '2026-11-04', ...counts }, NOW);
    expect(tx.dailyCountChange.create).not.toHaveBeenCalled();
  });

  it('records the old values when a save changes a day', async () => {
    const before = { ...counts, calls: 10 };
    tx.dailyCount.findUnique.mockResolvedValue(before);
    await service.saveMine(recruiter, { day: '2026-11-04', ...counts }, NOW);
    expect(tx.dailyCountChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ fromValue: before, toValue: counts }),
    });
  });

  it('allows the last grace day and refuses a locked month with 409', async () => {
    const lastGraceDay = new Date('2026-11-03T12:00:00Z'); // 3 Nov, 17:30 India
    await expect(
      service.saveMine(
        recruiter,
        { day: '2026-10-31', ...counts },
        lastGraceDay,
      ),
    ).resolves.toBeDefined();
    await expect(
      service.saveMine(recruiter, { day: '2026-10-31', ...counts }, NOW),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.dailyCount.upsert).toHaveBeenCalledTimes(1);
  });

  it('refuses a future day and a day that does not exist', async () => {
    await expect(
      service.saveMine(recruiter, { day: '2026-11-06', ...counts }, NOW),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.saveMine(recruiter, { day: '2026-02-31', ...counts }, NOW),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lets the Owner correct a locked month, keeping the reason', async () => {
    await service.correct(
      owner,
      { userId: ME, day: '2026-09-10', ...counts, reason: 'Forgot to log' },
      NOW,
    );
    expect(tx.dailyCount.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ userId: ME, enteredById: ANN }),
      }),
    );
    expect(tx.dailyCountChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        reason: 'Forgot to log',
        changedById: ANN,
      }),
    });
  });

  it("answers 404 for a person outside the caller's scope", async () => {
    prisma.user.findFirst.mockResolvedValue(null);
    await expect(service.ofPerson(owner, ME, {}, NOW)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      service.correct(
        owner,
        { userId: ME, day: '2026-11-01', ...counts, reason: 'x' },
        NOW,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  describe('months and people (r2-23)', () => {
    const rows = [
      {
        day: new Date('2026-11-02T00:00:00Z'),
        calls: 2,
        lineups: 1,
        interviews: 0,
        selections: 0,
      },
      {
        day: new Date('2026-11-03T00:00:00Z'),
        calls: 3,
        lineups: 0,
        interviews: 1,
        selections: 1,
      },
    ];
    let findMany: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      findMany = vi.fn().mockResolvedValue([]);
      Object.assign(prisma, { dailyCount: { findMany } });
    });

    it('defaults the month to this month in India, not in UTC', async () => {
      // 31 Mar 2026 20:00 UTC is 1 Apr 01:30 in India.
      const now = new Date('2026-03-31T20:00:00Z');
      const res = await service.mine(recruiter, {}, now);
      expect(res.month).toBe('2026-04');
      expect(findMany).toHaveBeenCalledWith({
        where: {
          userId: ME,
          day: {
            gte: new Date('2026-04-01T00:00:00Z'),
            lt: new Date('2026-05-01T00:00:00Z'),
          },
        },
        select: {
          day: true,
          calls: true,
          lineups: true,
          interviews: true,
          selections: true,
        },
        orderBy: { day: 'asc' },
        take: 32,
      });
    });

    it('reads the month the query names, for the caller only', async () => {
      const res = await service.mine(recruiter, { month: '2026-02' }, NOW);
      expect(res.month).toBe('2026-02');
      expect(findMany.mock.calls[0][0].where).toEqual({
        userId: ME,
        day: {
          gte: new Date('2026-02-01T00:00:00Z'),
          lt: new Date('2026-03-01T00:00:00Z'),
        },
      });
    });

    it('sums the four counts over the days, and gives zeros and no days for an empty month', async () => {
      findMany.mockResolvedValueOnce(rows);
      const res = await service.mine(recruiter, { month: '2026-11' }, NOW);
      expect(res.days).toEqual([
        {
          day: '2026-11-02',
          calls: 2,
          lineups: 1,
          interviews: 0,
          selections: 0,
        },
        {
          day: '2026-11-03',
          calls: 3,
          lineups: 0,
          interviews: 1,
          selections: 1,
        },
      ]);
      expect(res.totals).toEqual({
        calls: 5,
        lineups: 1,
        interviews: 1,
        selections: 1,
      });
      const empty = await service.mine(recruiter, { month: '2026-10' }, NOW);
      expect(empty.days).toEqual([]);
      expect(empty.totals).toEqual({
        calls: 0,
        lineups: 0,
        interviews: 0,
        selections: 0,
      });
    });

    it('locks a month the day after its grace window, and not before', async () => {
      // February 2026 is editable until 3 Mar.
      const lastDay = new Date('2026-03-03T10:00:00Z');
      const nextDay = new Date('2026-03-04T10:00:00Z');
      const open = await service.mine(recruiter, { month: '2026-02' }, lastDay);
      expect(open).toMatchObject({
        editableUntil: '2026-03-03',
        locked: false,
      });
      const locked = await service.mine(
        recruiter,
        { month: '2026-02' },
        nextDay,
      );
      expect(locked).toMatchObject({
        editableUntil: '2026-03-03',
        locked: true,
      });
    });

    it('reads a person in scope, defaulting to this month, and returns the person beside the days', async () => {
      const res = await service.ofPerson(owner, ME, {}, NOW);
      expect(res.month).toBe('2026-11');
      expect(res.person).toEqual({ id: ME, name: 'Deepa' });
      expect(findMany.mock.calls[0][0].where.userId).toBe(ME);
    });

    it('looks a person up by id inside the people scope, among counting roles that are not archived', async () => {
      await service.ofPerson(owner, ME, { month: '2026-10' }, NOW);
      const where = prisma.user.findFirst.mock.calls[0][0].where;
      expect(where.AND).toHaveLength(4);
      expect(where.AND[0]).toEqual({ id: ME });
      expect(where.AND[1]).toEqual(peopleScope(owner));
      expect(where.AND[2].role.in).toEqual([...DAILY_COUNT_ROLES]);
      expect(where.AND[3]).toEqual({ archivedAt: null });
    });

    it('is a 404 without reading the days for a person out of reach', async () => {
      prisma.user.findFirst.mockResolvedValue(null);
      await expect(service.ofPerson(owner, ME, {}, NOW)).rejects.toThrow(
        new NotFoundException('This person was not found.'),
      );
      expect(findMany).not.toHaveBeenCalled();
    });
  });

  describe('writes (r2-23)', () => {
    it('refuses a day that has not come, before looking the person up', async () => {
      await expect(
        service.correct(
          owner,
          { userId: ME, day: '2026-11-06', ...counts, reason: 'x' },
          NOW,
        ),
      ).rejects.toThrow(
        new BadRequestException('A day that has not come cannot be logged.'),
      );
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
      expect(tx.dailyCount.upsert).not.toHaveBeenCalled();
    });

    it('treats the day after midnight in India as today, though it is still yesterday in UTC', async () => {
      // 5 Nov 2026 20:00 UTC is 6 Nov 01:30 in India: 6 Nov is today.
      const now = new Date('2026-11-05T20:00:00Z');
      await expect(
        service.saveMine(recruiter, { day: '2026-11-06', ...counts }, now),
      ).resolves.toBeDefined();
      await expect(
        service.saveMine(recruiter, { day: '2026-11-07', ...counts }, now),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses a day that does not exist with the format sentence', async () => {
      await expect(
        service.correct(
          owner,
          { userId: ME, day: '2026-02-30', ...counts, reason: 'x' },
          NOW,
        ),
      ).rejects.toThrow(
        new BadRequestException('Enter a real day as YYYY-MM-DD.'),
      );
      await expect(
        service.saveMine(recruiter, { day: 'abc', ...counts }, NOW),
      ).rejects.toThrow(
        new BadRequestException('Enter a real day as YYYY-MM-DD.'),
      );
      expect(tx.dailyCount.upsert).not.toHaveBeenCalled();
    });

    it('names the edit deadline when it refuses a locked month', async () => {
      await expect(
        service.saveMine(recruiter, { day: '2026-10-31', ...counts }, NOW),
      ).rejects.toThrow(
        new ConflictException(
          'This month is locked since 2026-11-03. Ask the Owner to correct a day.',
        ),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    const p2002 = () =>
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      });

    it('retries once when a racing first save wins the unique (person, day)', async () => {
      const saved = {
        id: ROW,
        day: new Date('2026-11-04T00:00:00Z'),
        ...counts,
      };
      tx.dailyCount.upsert
        .mockRejectedValueOnce(p2002())
        .mockResolvedValueOnce(saved);
      const res = await service.saveMine(
        recruiter,
        { day: '2026-11-04', ...counts },
        NOW,
      );
      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
      expect(tx.dailyCount.upsert).toHaveBeenCalledTimes(2);
      expect(res.calls).toBe(counts.calls);
    });

    it('answers 409 with a plain sentence when the retry also collides', async () => {
      tx.dailyCount.upsert.mockRejectedValue(p2002());
      await expect(
        service.saveMine(recruiter, { day: '2026-11-04', ...counts }, NOW),
      ).rejects.toThrow(
        new ConflictException(
          'This day was just saved by someone else. Reload and try again.',
        ),
      );
      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    });

    it('does not retry an error that is not a unique violation', async () => {
      tx.dailyCount.upsert.mockRejectedValue(new Error('db down'));
      await expect(
        service.saveMine(recruiter, { day: '2026-11-04', ...counts }, NOW),
      ).rejects.toThrow('db down');
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('upserts by person and day, and writes the audit row with the Owner as changer for a correction', async () => {
      const before = { ...counts, calls: 10 };
      tx.dailyCount.findUnique.mockResolvedValue(before);
      await service.correct(
        owner,
        { userId: ME, day: '2026-11-04', ...counts, reason: 'Wrong number' },
        NOW,
      );
      const day = new Date('2026-11-04T00:00:00Z');
      expect(tx.dailyCount.findUnique.mock.calls[0][0].where).toEqual({
        userId_day: { userId: ME, day },
      });
      const upsert = tx.dailyCount.upsert.mock.calls[0][0];
      expect(upsert.where).toEqual({ userId_day: { userId: ME, day } });
      expect(upsert.update).toEqual({ ...counts, enteredById: ANN });
      expect(tx.dailyCountChange.create).toHaveBeenCalledWith({
        data: {
          dailyCountId: ROW,
          fromValue: before,
          toValue: counts,
          reason: 'Wrong number',
          changedById: ANN,
        },
      });
    });

    it('audits the first save of a day even when every count is zero, with no old value', async () => {
      const zeros = { calls: 0, lineups: 0, interviews: 0, selections: 0 };
      tx.dailyCount.upsert.mockResolvedValue({
        id: ROW,
        day: new Date('2026-11-04T00:00:00Z'),
        ...zeros,
      });
      const res = await service.saveMine(
        recruiter,
        { day: '2026-11-04', ...zeros },
        NOW,
      );
      expect(res).toEqual({ day: '2026-11-04', ...zeros });
      expect(tx.dailyCountChange.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ fromValue: undefined, toValue: zeros }),
      });
    });

    it.each(['calls', 'lineups', 'interviews', 'selections'] as const)(
      'audits a save that changes only %s',
      async (key) => {
        tx.dailyCount.findUnique.mockResolvedValue({
          ...counts,
          [key]: counts[key] + 1,
        });
        await service.saveMine(
          recruiter,
          { day: '2026-11-04', ...counts },
          NOW,
        );
        expect(tx.dailyCountChange.create).toHaveBeenCalledTimes(1);
      },
    );

    it('still upserts a save that changes nothing, but writes no audit row', async () => {
      tx.dailyCount.findUnique.mockResolvedValue({ ...counts });
      await service.saveMine(recruiter, { day: '2026-11-04', ...counts }, NOW);
      expect(tx.dailyCount.upsert).toHaveBeenCalledTimes(1);
      expect(tx.dailyCountChange.create).not.toHaveBeenCalled();
    });

    it('takes the person from the session for a personal save, never from the body', async () => {
      await service.saveMine(
        recruiter,
        { day: '2026-11-04', ...counts, userId: ANN } as never,
        NOW,
      );
      expect(tx.dailyCount.upsert.mock.calls[0][0].create.userId).toBe(ME);
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
    });
  });
});
