import { BadRequestException } from '@nestjs/common';
import { DROPOUT_MAX_DAYS, type Role, type Stage } from '@fa/shared';
import { describe, expect, it, vi } from 'vitest';
import { interviewTotalsScope } from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import {
  assertDropoutWindow,
  DROPOUT_PAGE_SIZE,
  dropoutAnalytics,
} from './dropout-analytics.js';
import { instants, type Caller, type Db } from './report-metrics.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const caller = (role: Role, id = 'u1'): Caller => ({
  agencyId: AGENCY,
  id,
  role,
  reportsToId: null,
});
const RANGE = { from: '2026-03-01', to: '2026-03-31' };

type ChangeRow = {
  interviewId: string;
  fromScheduledAt: Date | null;
  toScheduledAt: Date;
  interview: { status: string };
};
type DropRow = {
  submissionId: string;
  fromStage: Stage | null;
  createdAt: Date;
  submission: { rejectionReason: { id: string; label: string } | null };
};

function setup(
  data: {
    byRound?: { round: number; status: string; _count: { _all: number } }[];
    cancelled?: number;
    moves?: ChangeRow[];
    drops?: DropRow[];
  } = {},
) {
  const db = {
    interview: {
      groupBy: vi.fn().mockResolvedValue(data.byRound ?? []),
      count: vi.fn().mockResolvedValue(data.cancelled ?? 0),
    },
    interviewChange: { findMany: vi.fn().mockResolvedValue(data.moves ?? []) },
    submissionStageChange: {
      findMany: vi.fn().mockResolvedValue(data.drops ?? []),
    },
  };
  return {
    db,
    run: (user: Caller, range = RANGE) =>
      dropoutAnalytics(db as unknown as Db, user, range),
  };
}

const grp = (round: number, status: string, n: number) => ({
  round,
  status,
  _count: { _all: n },
});
const drop = (
  submissionId: string,
  at: string,
  fromStage: Stage | null,
  reason: { id: string; label: string } | null = null,
): DropRow => ({
  submissionId,
  fromStage,
  createdAt: new Date(at),
  submission: { rejectionReason: reason },
});
const move = (
  interviewId: string,
  from: string | null,
  to: string,
  status: string,
): ChangeRow => ({
  interviewId,
  fromScheduledAt: from ? new Date(from) : null,
  toScheduledAt: new Date(to),
  interview: { status },
});

describe('assertDropoutWindow', () => {
  it('accepts a single day and a window of exactly the cap', () => {
    expect(() =>
      assertDropoutWindow({ from: '2026-11-05', to: '2026-11-05' }),
    ).not.toThrow();
    expect(DROPOUT_MAX_DAYS).toBe(366);
    expect(() =>
      assertDropoutWindow({ from: '2026-01-01', to: '2027-01-01' }),
    ).not.toThrow();
  });

  it('refuses a window one day over the cap with a 400 and the cap sentence', () => {
    const run = () =>
      assertDropoutWindow({ from: '2026-01-01', to: '2027-01-02' });
    expect(run).toThrow(BadRequestException);
    expect(run).toThrow('Choose a window of at most 366 days.');
  });
});

describe('dropoutAnalytics', () => {
  it('rejects an over-long window before any read', async () => {
    const { db, run } = setup();
    await expect(
      run(caller('BOSS'), { from: '2026-01-01', to: '2027-01-02' }),
    ).rejects.toThrow('Choose a window of at most 366 days.');
    expect(db.interview.groupBy).not.toHaveBeenCalled();
    expect(db.interview.count).not.toHaveBeenCalled();
    expect(db.interviewChange.findMany).not.toHaveBeenCalled();
    expect(db.submissionStageChange.findMany).not.toHaveBeenCalled();
  });

  it('returns zeros, null percents and empty lists when nothing happened', async () => {
    const { run } = setup();
    const body = await run(caller('BOSS'));
    expect(body.dropped).toBe(0);
    expect(body.reasons).toEqual([]);
    expect(body.leakage).toEqual([]);
    expect(body.noShows).toEqual({
      decided: 0,
      noShows: 0,
      noShowPercent: null,
      cancelled: 0,
      notRescheduledDecided: 0,
      rescheduledDecided: 0,
      rescheduledNoShows: 0,
      rescheduledNoShowPercent: null,
      notRescheduledNoShowPercent: null,
      movesPerRescheduled: null,
      rounds: [],
    });
  });

  describe('no-shows', () => {
    it('groups by round, sorted by round, with a percent per round', async () => {
      const { run } = setup({
        byRound: [
          grp(2, 'COMPLETED', 2),
          grp(1, 'COMPLETED', 3),
          grp(1, 'NO_SHOW', 1),
        ],
      });
      const { noShows } = await run(caller('BOSS'));
      expect(noShows.decided).toBe(6);
      expect(noShows.noShows).toBe(1);
      expect(noShows.noShowPercent).toBe(16.7);
      expect(noShows.rounds).toEqual([
        { round: 1, decided: 4, noShows: 1, noShowPercent: 25 },
        { round: 2, decided: 2, noShows: 0, noShowPercent: 0 },
      ]);
    });

    it('counts cancelled interviews on their own, outside the base', async () => {
      const { run } = setup({
        byRound: [grp(1, 'COMPLETED', 2)],
        cancelled: 3,
      });
      const { noShows } = await run(caller('BOSS'));
      expect(noShows.cancelled).toBe(3);
      expect(noShows.decided).toBe(2);
    });

    it('skips no-op moves, counts each moved interview once and averages the moves', async () => {
      const { run } = setup({
        byRound: [grp(1, 'NO_SHOW', 1), grp(1, 'COMPLETED', 1)],
        moves: [
          move('A', '2026-03-05T04:30:00Z', '2026-03-05T05:30:00Z', 'NO_SHOW'),
          move('A', '2026-03-05T05:30:00Z', '2026-03-05T06:30:00Z', 'NO_SHOW'),
          move(
            'B',
            '2026-03-06T03:30:00Z',
            '2026-03-06T03:30:00Z',
            'COMPLETED',
          ),
          move(
            'B',
            '2026-03-06T03:30:00Z',
            '2026-03-06T04:30:00Z',
            'COMPLETED',
          ),
        ],
      });
      const { noShows } = await run(caller('BOSS'));
      expect(noShows.decided).toBe(2);
      expect(noShows.noShows).toBe(1);
      expect(noShows.rescheduledDecided).toBe(2);
      expect(noShows.rescheduledNoShows).toBe(1);
      expect(noShows.rescheduledNoShowPercent).toBe(50);
      expect(noShows.notRescheduledDecided).toBe(0);
      expect(noShows.notRescheduledNoShowPercent).toBeNull();
      expect(noShows.movesPerRescheduled).toBe(1.5);
    });

    it('ignores an interview whose only move is a no-op', async () => {
      const { run } = setup({
        byRound: [grp(1, 'COMPLETED', 3)],
        moves: [
          move(
            'A',
            '2026-03-05T04:30:00Z',
            '2026-03-05T05:30:00Z',
            'COMPLETED',
          ),
          move(
            'C',
            '2026-03-07T03:30:00Z',
            '2026-03-07T03:30:00Z',
            'COMPLETED',
          ),
        ],
      });
      const { noShows } = await run(caller('BOSS'));
      expect(noShows.rescheduledDecided).toBe(1);
      expect(noShows.notRescheduledDecided).toBe(2);
      expect(noShows.movesPerRescheduled).toBe(1);
    });

    it('rounds moves per rescheduled interview to one decimal (5 moves over 3 is 1.7)', async () => {
      const { run } = setup({
        byRound: [grp(1, 'COMPLETED', 3)],
        moves: [
          move(
            'A',
            '2026-03-05T04:30:00Z',
            '2026-03-05T05:30:00Z',
            'COMPLETED',
          ),
          move(
            'A',
            '2026-03-05T05:30:00Z',
            '2026-03-05T06:30:00Z',
            'COMPLETED',
          ),
          move(
            'B',
            '2026-03-06T04:30:00Z',
            '2026-03-06T05:30:00Z',
            'COMPLETED',
          ),
          move(
            'B',
            '2026-03-06T05:30:00Z',
            '2026-03-06T06:30:00Z',
            'COMPLETED',
          ),
          move(
            'C',
            '2026-03-07T03:30:00Z',
            '2026-03-07T04:30:00Z',
            'COMPLETED',
          ),
        ],
      });
      const { noShows } = await run(caller('BOSS'));
      expect(noShows.rescheduledDecided).toBe(3);
      expect(noShows.movesPerRescheduled).toBe(1.7);
    });

    it('reads a move with a null earlier time as a first booking only through the where', async () => {
      const { db, run } = setup();
      await run(caller('BOSS'));
      const where = db.interviewChange.findMany.mock.calls[0][0].where;
      expect(where.fromScheduledAt).toEqual({ not: null });
    });

    it('applies the interview scope, live rule and window to all three interview reads', async () => {
      const { db, run } = setup();
      const user = caller('MANAGER', 'm1');
      await run(user);
      const inWindow = {
        AND: [
          interviewTotalsScope(user),
          { submission: LIVE_SUBMISSION },
          { scheduledAt: instants(RANGE) },
        ],
      };
      expect(db.interview.groupBy).toHaveBeenCalledWith({
        by: ['round', 'status'],
        where: {
          AND: [inWindow, { status: { in: ['COMPLETED', 'NO_SHOW'] } }],
        },
        _count: { _all: true },
      });
      expect(db.interview.count).toHaveBeenCalledWith({
        where: { AND: [inWindow, { status: 'CANCELLED' }] },
      });
      expect(db.interviewChange.findMany.mock.calls[0][0].where).toEqual({
        fromScheduledAt: { not: null },
        interview: {
          AND: [inWindow, { status: { in: ['COMPLETED', 'NO_SHOW'] } }],
        },
      });
    });

    it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
      'puts the %s scope in every interview read',
      async (role) => {
        const { db, run } = setup();
        const user = caller(role, 'x1');
        await run(user);
        const scope = interviewTotalsScope(user);
        for (const call of [
          db.interview.groupBy.mock.calls[0][0],
          db.interview.count.mock.calls[0][0],
        ]) {
          expect(call.where.AND[0].AND[0]).toEqual(scope);
        }
      },
    );

    it('spans the window as India midnight to India midnight', async () => {
      const { db, run } = setup();
      await run(caller('BOSS'), { from: '2026-11-30', to: '2026-11-30' });
      const where = db.interview.count.mock.calls[0][0].where;
      expect(where.AND[0].AND[2]).toEqual({
        scheduledAt: {
          gte: new Date('2026-11-29T18:30:00Z'),
          lt: new Date('2026-11-30T18:30:00Z'),
        },
      });
    });
  });

  describe('dropouts', () => {
    it('counts a candidate once, by their latest drop, with that drop’s stage', async () => {
      const { run } = setup({
        drops: [
          drop('S1', '2026-03-05T10:00:00Z', 'INTERVIEW_SCHEDULED'),
          drop('S1', '2026-01-09T10:00:00Z', 'CV_SUBMITTED'),
        ],
      });
      const body = await run(caller('BOSS'));
      expect(body.dropped).toBe(1);
      expect(body.leakage).toEqual([
        { stage: 'INTERVIEW_SCHEDULED', count: 1, percent: 100 },
      ]);
    });

    it('leaves out a candidate whose latest drop is after the window, even with an earlier in-window drop', async () => {
      const { run } = setup({
        drops: [
          drop('S2', '2026-04-02T10:00:00Z', 'SELECTED'),
          drop('S2', '2026-03-10T10:00:00Z', 'INTERVIEW_SCHEDULED'),
          drop('S1', '2026-03-12T10:00:00Z', 'CV_SUBMITTED'),
        ],
      });
      const body = await run(caller('BOSS'));
      expect(body.dropped).toBe(1);
      expect(body.leakage).toEqual([
        { stage: 'CV_SUBMITTED', count: 1, percent: 100 },
      ]);
    });

    it('sorts reasons by count, then label, with the no-reason bucket last', async () => {
      const salary = { id: 'r1', label: 'Salary' };
      const location = { id: 'r2', label: 'Location' };
      const { run } = setup({
        drops: [
          drop('S1', '2026-03-05T10:00:00Z', 'INTERVIEW_SCHEDULED', salary),
          drop('S2', '2026-03-06T10:00:00Z', 'INTERVIEW_SCHEDULED', salary),
          drop('S3', '2026-03-07T10:00:00Z', 'CV_SUBMITTED', location),
          drop('S4', '2026-03-08T10:00:00Z', 'CV_SUBMITTED', null),
        ],
      });
      const body = await run(caller('BOSS'));
      expect(body.dropped).toBe(4);
      expect(body.reasons).toEqual([
        { reasonId: 'r1', label: 'Salary', count: 2, percent: 50 },
        { reasonId: 'r2', label: 'Location', count: 1, percent: 25 },
        { reasonId: null, label: null, count: 1, percent: 25 },
      ]);
    });

    it('lists only stages with drops, in pipeline order, with percent over all dropped', async () => {
      const { run } = setup({
        drops: [
          drop('S1', '2026-03-05T10:00:00Z', 'INTERVIEW_SCHEDULED'),
          drop('S2', '2026-03-06T10:00:00Z', 'INTERVIEW_SCHEDULED'),
          drop('S3', '2026-03-07T10:00:00Z', 'CV_SUBMITTED'),
          drop('S4', '2026-03-08T10:00:00Z', 'INTERVIEW_SCHEDULED'),
        ],
      });
      const body = await run(caller('BOSS'));
      expect(body.leakage).toEqual([
        { stage: 'CV_SUBMITTED', count: 1, percent: 25 },
        { stage: 'INTERVIEW_SCHEDULED', count: 3, percent: 75 },
      ]);
    });

    it('keeps India-day edges: 23:59:59 India is in, 00:00 the next India day is out', async () => {
      const { run } = setup({
        drops: [
          drop('IN', '2026-11-30T18:29:59Z', 'INTERVIEW_SCHEDULED'),
          drop('OUT', '2026-11-30T18:30:00Z', 'INTERVIEW_SCHEDULED'),
          drop('FIRST', '2026-11-29T18:30:00Z', 'CV_SUBMITTED'),
          drop('BEFORE', '2026-11-29T18:29:59Z', 'CV_SUBMITTED'),
        ],
      });
      const body = await run(caller('BOSS'), {
        from: '2026-11-30',
        to: '2026-11-30',
      });
      expect(body.dropped).toBe(2);
      expect(body.leakage.map((l) => l.stage)).toEqual([
        'CV_SUBMITTED',
        'INTERVIEW_SCHEDULED',
      ]);
    });

    it('reads drops inside the scope, live rule and window, newest first', async () => {
      const { db, run } = setup();
      const user = caller('TL', 'tl1');
      await run(user);
      const dropWhere = { toStage: 'DROPPED', fromStage: { not: null } };
      expect(db.submissionStageChange.findMany).toHaveBeenCalledWith({
        where: {
          AND: [
            // The totals scope, spelled out: a vendor's rows still count (T-2486a).
            {
              submission: {
                owner: { OR: [{ id: 'tl1' }, { reportsToId: 'tl1' }] },
              },
            },
            dropWhere,
            {
              submission: {
                AND: [
                  LIVE_SUBMISSION,
                  { stage: 'DROPPED' },
                  {
                    stageChanges: {
                      some: {
                        AND: [dropWhere, { createdAt: instants(RANGE) }],
                      },
                    },
                  },
                ],
              },
            },
          ],
        },
        select: {
          id: true,
          submissionId: true,
          fromStage: true,
          createdAt: true,
          submission: {
            select: { rejectionReason: { select: { id: true, label: true } } },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: DROPOUT_PAGE_SIZE,
      });
    });

    it('pages the drop log by keyset and keeps a candidate once across pages', async () => {
      const { db, run } = setup();
      const full = Array.from({ length: DROPOUT_PAGE_SIZE }, (_, i) => ({
        id: `d${i}`,
        ...drop(`S${i}`, '2026-03-20T00:00:00Z', 'CV_SUBMITTED'),
      }));
      // Page 2 repeats S0 (an older drop row of the same candidate) and adds one new candidate.
      const second = [
        { id: 'dx', ...drop('S0', '2026-03-10T00:00:00Z', 'SCREENING') },
        { id: 'dy', ...drop('NEW', '2026-03-09T00:00:00Z', 'SCREENING') },
      ];
      db.submissionStageChange.findMany
        .mockResolvedValueOnce(full)
        .mockResolvedValueOnce(second);
      const body = await run(caller('BOSS'));
      expect(db.submissionStageChange.findMany).toHaveBeenCalledTimes(2);
      const calls = db.submissionStageChange.findMany.mock.calls;
      expect(calls[0][0].cursor).toBeUndefined();
      expect(calls[1][0]).toMatchObject({
        cursor: { id: `d${DROPOUT_PAGE_SIZE - 1}` },
        skip: 1,
        take: DROPOUT_PAGE_SIZE,
      });
      expect(body.dropped).toBe(DROPOUT_PAGE_SIZE + 1);
      expect(body.leakage.find((l) => l.stage === 'SCREENING')?.count).toBe(1);
    });

    it('stops after one query when the page is not full', async () => {
      const { db, run } = setup({
        drops: [drop('A', '2026-03-05T00:00:00Z', 'CV_SUBMITTED')],
      });
      await run(caller('BOSS'));
      expect(db.submissionStageChange.findMany).toHaveBeenCalledTimes(1);
    });
  });

  describe('interview move paging', () => {
    it('pages the change log by id and sums moves across pages', async () => {
      const { db, run } = setup({
        byRound: [grp(1, 'COMPLETED', 3)],
      });
      const full = Array.from({ length: DROPOUT_PAGE_SIZE }, (_, i) => ({
        id: `c${i}`,
        ...move(
          'I1',
          '2026-03-02T05:00:00Z',
          '2026-03-03T05:00:00Z',
          'COMPLETED',
        ),
      }));
      const second = [
        {
          id: 'cz',
          ...move(
            'I2',
            '2026-03-02T05:00:00Z',
            '2026-03-04T05:00:00Z',
            'NO_SHOW',
          ),
        },
      ];
      db.interviewChange.findMany
        .mockResolvedValueOnce(full)
        .mockResolvedValueOnce(second);
      const { noShows } = await run(caller('BOSS'));
      expect(db.interviewChange.findMany).toHaveBeenCalledTimes(2);
      const calls = db.interviewChange.findMany.mock.calls;
      expect(calls[0][0]).toMatchObject({
        orderBy: { id: 'asc' },
        take: DROPOUT_PAGE_SIZE,
      });
      expect(calls[0][0].cursor).toBeUndefined();
      expect(calls[1][0]).toMatchObject({
        cursor: { id: `c${DROPOUT_PAGE_SIZE - 1}` },
        skip: 1,
      });
      expect(noShows.rescheduledDecided).toBe(2);
      expect(noShows.rescheduledNoShows).toBe(1);
      expect(noShows.movesPerRescheduled).toBe(
        Math.round(((DROPOUT_PAGE_SIZE + 1) * 10) / 2) / 10,
      );
    });
  });
});
