import { BadRequestException } from '@nestjs/common';
import { vi } from 'vitest';
import { interviewScope, stageChangeScope } from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { assertDropoutWindow, dropoutAnalytics } from './dropout-analytics.js';
import type { Db } from './report-metrics.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const manager = {
  agencyId: AGENCY,
  id: 'mgr1',
  role: 'MANAGER' as const,
  reportsToId: null,
};
const range = { from: '2026-10-01', to: '2026-10-31' };
const at = (iso: string) => new Date(iso);

function build(
  over: {
    byRound?: object[];
    cancelled?: number;
    moves?: object[];
    drops?: object[];
  } = {},
) {
  const db = {
    interview: {
      groupBy: vi.fn().mockResolvedValue(over.byRound ?? []),
      count: vi.fn().mockResolvedValue(over.cancelled ?? 0),
    },
    interviewChange: { findMany: vi.fn().mockResolvedValue(over.moves ?? []) },
    submissionStageChange: { findMany: vi.fn().mockResolvedValue(over.drops ?? []) },
  };
  return db;
}

const run = (db: ReturnType<typeof build>, r = range) =>
  dropoutAnalytics(db as unknown as Db, manager, r);

describe('assertDropoutWindow', () => {
  it('accepts exactly 366 days and refuses 367', () => {
    expect(() =>
      assertDropoutWindow({ from: '2026-01-01', to: '2027-01-01' }),
    ).not.toThrow();
    expect(() =>
      assertDropoutWindow({ from: '2026-01-01', to: '2027-01-02' }),
    ).toThrow(BadRequestException);
  });

  it('refuses a long window before reading anything', async () => {
    const db = build();
    await expect(
      run(db, { from: '2025-01-01', to: '2026-12-31' }),
    ).rejects.toThrow('at most 366 days');
    expect(db.interview.groupBy).not.toHaveBeenCalled();
  });
});

describe('no-show summary', () => {
  it('reads the window interviews under the interview scope and the live-submission rule, in India time', async () => {
    const db = build();
    await run(db);
    const inWindow = {
      AND: [
        interviewScope(manager),
        { submission: LIVE_SUBMISSION },
        {
          scheduledAt: {
            gte: at('2026-09-30T18:30:00Z'),
            lt: at('2026-10-31T18:30:00Z'),
          },
        },
      ],
    };
    expect(db.interview.groupBy).toHaveBeenCalledWith({
      by: ['round', 'status'],
      where: { AND: [inWindow, { status: { in: ['COMPLETED', 'NO_SHOW'] } }] },
      _count: { _all: true },
    });
    expect(db.interview.count).toHaveBeenCalledWith({
      where: { AND: [inWindow, { status: 'CANCELLED' }] },
    });
  });

  it('is empty with null percents when no interview was decided', async () => {
    const out = await run(build({ cancelled: 2 }));
    expect(out.noShows).toEqual({
      decided: 0,
      noShows: 0,
      noShowPercent: null,
      cancelled: 2,
      notRescheduledDecided: 0,
      rescheduledDecided: 0,
      rescheduledNoShows: 0,
      rescheduledNoShowPercent: null,
      notRescheduledNoShowPercent: null,
      movesPerRescheduled: null,
      rounds: [],
    });
  });

  it('counts completed and missed interviews per round, sorted by round, scheduled and cancelled out of the base', async () => {
    const out = await run(
      build({
        byRound: [
          { round: 2, status: 'COMPLETED', _count: { _all: 6 } },
          { round: 1, status: 'COMPLETED', _count: { _all: 7 } },
          { round: 1, status: 'NO_SHOW', _count: { _all: 3 } },
        ],
      }),
    );
    expect(out.noShows).toMatchObject({ decided: 16, noShows: 3, noShowPercent: 18.8 });
    expect(out.noShows.rounds).toEqual([
      { round: 1, decided: 10, noShows: 3, noShowPercent: 30 },
      { round: 2, decided: 6, noShows: 0, noShowPercent: 0 },
    ]);
  });

  it('separates rescheduled interviews, counting only changes that moved the time and one interview once', async () => {
    const t1 = at('2026-10-05T10:00:00Z');
    const t2 = at('2026-10-06T10:00:00Z');
    const out = await run(
      build({
        byRound: [
          { round: 1, status: 'COMPLETED', _count: { _all: 6 } },
          { round: 1, status: 'NO_SHOW', _count: { _all: 4 } },
        ],
        moves: [
          // interview a: moved twice, ends as a no-show
          { interviewId: 'a', fromScheduledAt: t1, toScheduledAt: t2, interview: { status: 'NO_SHOW' } },
          { interviewId: 'a', fromScheduledAt: t2, toScheduledAt: t1, interview: { status: 'NO_SHOW' } },
          // interview b: a status-only change, same time, ignored
          { interviewId: 'b', fromScheduledAt: t1, toScheduledAt: t1, interview: { status: 'NO_SHOW' } },
          // interview c: moved once, completed
          { interviewId: 'c', fromScheduledAt: t1, toScheduledAt: t2, interview: { status: 'COMPLETED' } },
        ],
      }),
    );
    expect(out.noShows).toMatchObject({
      decided: 10,
      noShows: 4,
      rescheduledDecided: 2,
      notRescheduledDecided: 8,
      rescheduledNoShows: 1,
      rescheduledNoShowPercent: 50,
      // 3 no-shows left among 8 not rescheduled
      notRescheduledNoShowPercent: 37.5,
      // 3 moves over 2 interviews = 1.5
      movesPerRescheduled: 1.5,
    });
  });

  it('asks the log only for changes that had an earlier time, on decided interviews of the window', async () => {
    const db = build();
    await run(db);
    expect(db.interviewChange.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          fromScheduledAt: { not: null },
          interview: { AND: [expect.anything(), { status: { in: ['COMPLETED', 'NO_SHOW'] } }] },
        },
      }),
    );
  });
});

describe('dropouts', () => {
  const drop = (
    submissionId: string,
    fromStage: string,
    createdAt: string,
    reason: { id: string; label: string } | null,
  ) => ({
    submissionId,
    fromStage,
    createdAt: at(createdAt),
    submission: { rejectionReason: reason },
  });

  it('reads drops of live, still-dropped submissions that had a drop in the window, under the stage-change scope', async () => {
    const db = build();
    await run(db);
    const drop = { toStage: 'DROPPED', fromStage: { not: null } };
    expect(db.submissionStageChange.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            stageChangeScope(manager),
            drop,
            {
              submission: {
                AND: [
                  LIVE_SUBMISSION,
                  { stage: 'DROPPED' },
                  {
                    stageChanges: {
                      some: {
                        AND: [
                          drop,
                          {
                            createdAt: {
                              gte: at('2026-09-30T18:30:00Z'),
                              lt: at('2026-10-31T18:30:00Z'),
                            },
                          },
                        ],
                      },
                    },
                  },
                ],
              },
            },
          ],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    );
  });

  it('is empty with no drops', async () => {
    const out = await run(build());
    expect(out.dropped).toBe(0);
    expect(out.reasons).toEqual([]);
    expect(out.leakage).toEqual([]);
  });

  it('counts a candidate once, by their latest drop: an earlier drop is ignored and a later drop out of the window means none', async () => {
    const out = await run(
      build({
        drops: [
          // newest first. s1 dropped again in November (after the window): not counted at all
          drop('s1', 'INTERVIEW_COMPLETED', '2026-11-03T00:00:00Z', null),
          drop('s1', 'CV_SUBMITTED', '2026-10-10T00:00:00Z', null),
          // s2: dropped in January and again in October: counts in October with October's stage
          drop('s2', 'SELECTED', '2026-10-12T00:00:00Z', { id: 'r1', label: 'Salary' }),
          drop('s2', 'CV_SUBMITTED', '2026-01-12T00:00:00Z', { id: 'r1', label: 'Salary' }),
        ],
      }),
    );
    expect(out.dropped).toBe(1);
    expect(out.leakage).toEqual([{ stage: 'SELECTED', count: 1, percent: 100 }]);
  });

  it('includes a drop at the first instant of the window and excludes the first instant after it', async () => {
    const out = await run(
      build({
        drops: [
          drop('s1', 'CV_SUBMITTED', '2026-10-31T18:30:00Z', null),
          drop('s2', 'CV_SUBMITTED', '2026-09-30T18:30:00Z', null),
        ],
      }),
    );
    expect(out.dropped).toBe(1);
  });

  it('groups by reason, a reasonless drop under null, ordered by count then label with the unlabelled last', async () => {
    const out = await run(
      build({
        drops: [
          drop('s1', 'CV_SUBMITTED', '2026-10-02T00:00:00Z', { id: 'r2', label: 'Salary' }),
          drop('s2', 'CV_SUBMITTED', '2026-10-03T00:00:00Z', { id: 'r1', label: 'Location' }),
          drop('s3', 'CV_SUBMITTED', '2026-10-04T00:00:00Z', null),
          drop('s4', 'CV_SUBMITTED', '2026-10-05T00:00:00Z', { id: 'r2', label: 'Salary' }),
          drop('s5', 'CV_SUBMITTED', '2026-10-06T00:00:00Z', null),
          drop('s6', 'CV_SUBMITTED', '2026-10-07T00:00:00Z', { id: 'r3', label: 'Another' }),
        ],
      }),
    );
    expect(out.reasons.map((r) => [r.label, r.count, r.percent])).toEqual([
      ['Salary', 2, 33.3],
      [null, 2, 33.3],
      ['Another', 1, 16.7],
      ['Location', 1, 16.7],
    ]);
    expect(out.reasons[1]?.reasonId).toBeNull();
  });

  it('lists the stages dropped from in pipeline order with their share', async () => {
    const out = await run(
      build({
        drops: [
          drop('s1', 'SELECTED', '2026-10-02T00:00:00Z', null),
          drop('s2', 'CV_SUBMITTED', '2026-10-03T00:00:00Z', null),
          drop('s3', 'CV_SUBMITTED', '2026-10-04T00:00:00Z', null),
          drop('s4', 'CV_SUBMITTED', '2026-10-05T00:00:00Z', null),
        ],
      }),
    );
    expect(out.leakage).toEqual([
      { stage: 'CV_SUBMITTED', count: 3, percent: 75 },
      { stage: 'SELECTED', count: 1, percent: 25 },
    ]);
  });
});
