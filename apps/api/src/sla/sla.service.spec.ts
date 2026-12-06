import { SLA_CLOCKS, type SlaClock } from '@fa/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import { interviewScope, submissionScope } from '../common/data-scope.js';
import { submissionSearch } from '../common/live-submission.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ListSlaQuery } from './dto/list-sla.query.js';
import {
  DAY_MS,
  HOUR_MS,
  feedbackWhere,
  stageClockWhere,
} from './sla-clock.js';
import { SlaService } from './sla.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const MANAGER = {
  id: 'm-1',
  role: 'MANAGER' as const,
  reportsToId: null,
  agencyId: AGENCY,
};
const RECRUITER = {
  id: 'r-1',
  role: 'RECRUITER' as const,
  reportsToId: 'tl-1',
  agencyId: AGENCY,
};
const NOW = new Date('2026-12-06T12:00:00Z');

const brief = (id = 's1') => ({
  id,
  owner: { id: 'r-1', name: 'Deepa' },
  candidate: {
    id: 'c1',
    code: 'CAND-0001',
    name: 'Deepa',
    currentCompany: null,
  },
  requirement: {
    id: 'q1',
    code: 'REQ-0001',
    title: 'Backend',
    client: { id: 'cl1', name: 'Acme' },
  },
});

function query(
  extra: Partial<ListSlaQuery> & { clock: SlaClock },
): ListSlaQuery {
  return { page: 1, pageSize: 10, ...extra } as ListSlaQuery;
}

describe('SlaService', () => {
  let interviewFindMany: ReturnType<typeof vi.fn>;
  let interviewCount: ReturnType<typeof vi.fn>;
  let submissionFindMany: ReturnType<typeof vi.fn>;
  let submissionCount: ReturnType<typeof vi.fn>;
  let transaction: ReturnType<typeof vi.fn>;
  let settingsGet: ReturnType<typeof vi.fn>;
  let service: SlaService;

  beforeEach(() => {
    interviewFindMany = vi.fn().mockResolvedValue([]);
    interviewCount = vi.fn().mockResolvedValue(0);
    submissionFindMany = vi.fn().mockResolvedValue([]);
    submissionCount = vi.fn().mockResolvedValue(0);
    const tx = {
      interview: { findMany: interviewFindMany, count: interviewCount },
      submission: { findMany: submissionFindMany, count: submissionCount },
    };
    transaction = vi.fn((fn: (t: typeof tx) => unknown) => fn(tx));
    settingsGet = vi.fn((key: string) => {
      const values: Record<string, number> = {
        'sla.feedbackHours': 4,
        'sla.shortlistHours': 24,
        'sla.joiningDays': 3,
      };
      return Promise.resolve(values[key]);
    });
    service = new SlaService(
      { $transaction: transaction } as unknown as PrismaService,
      { get: settingsGet } as unknown as AppSettingsService,
    );
  });

  it('reads the targets of the caller agency', async () => {
    await service.list(MANAGER, query({ clock: 'FEEDBACK' }), NOW);
    expect(settingsGet).toHaveBeenCalledWith('sla.feedbackHours', AGENCY);
    expect(settingsGet).toHaveBeenCalledWith('sla.shortlistHours', AGENCY);
    expect(settingsGet).toHaveBeenCalledWith('sla.joiningDays', AGENCY);
  });

  describe('FEEDBACK', () => {
    it('lists running interviews oldest first in one read transaction', async () => {
      const scheduledAt = new Date(NOW.getTime() - 5 * HOUR_MS);
      interviewFindMany.mockResolvedValue([
        { id: 'i1', round: 2, scheduledAt, timeSet: true, submission: brief() },
      ]);
      interviewCount.mockResolvedValueOnce(0).mockResolvedValue(1);
      const out = await service.list(
        MANAGER,
        query({ clock: 'FEEDBACK' }),
        NOW,
      );
      expect(transaction.mock.calls[0]?.[1]).toBe(READ_TRANSACTION);
      const call = interviewFindMany.mock.calls[0][0] as {
        where: unknown;
        orderBy: unknown;
        skip: number;
        take: number;
      };
      expect(call.where).toEqual({
        AND: [interviewScope(MANAGER), feedbackWhere(NOW, null)],
      });
      expect(call.orderBy).toEqual([{ scheduledAt: 'asc' }, { id: 'asc' }]);
      expect(call).toMatchObject({ skip: 0, take: 10 });
      expect(out.items[0]).toEqual({
        clock: 'FEEDBACK',
        submissionId: 's1',
        interviewId: 'i1',
        round: 2,
        interviewAt: scheduledAt.toISOString(),
        timeSet: true,
        candidate: brief().candidate,
        requirement: { id: 'q1', code: 'REQ-0001', title: 'Backend' },
        client: { id: 'cl1', name: 'Acme' },
        owner: { id: 'r-1', name: 'Deepa' },
        startedAt: scheduledAt.toISOString(),
        dueAt: new Date(scheduledAt.getTime() + 4 * HOUR_MS).toISOString(),
        elapsedHours: 5,
        overdueHours: 1,
        state: 'BREACHED',
      });
      expect(out).toMatchObject({ page: 1, pageSize: 10 });
    });

    it.each([
      ['exactly at the due time', 4 * HOUR_MS, 'BREACHED', 0, 4],
      ['a minute before the due time', 4 * HOUR_MS - 60_000, 'ON_TRACK', 0, 3],
      ['an hour overdue', 5 * HOUR_MS, 'BREACHED', 1, 5],
    ])('%s', async (_n, agoMs, state, overdue, elapsed) => {
      interviewFindMany.mockResolvedValue([
        {
          id: 'i1',
          round: 1,
          scheduledAt: new Date(NOW.getTime() - agoMs),
          timeSet: true,
          submission: brief(),
        },
      ]);
      const out = await service.list(
        MANAGER,
        query({ clock: 'FEEDBACK' }),
        NOW,
      );
      expect(out.items[0]).toMatchObject({
        state,
        overdueHours: overdue,
        elapsedHours: elapsed,
      });
    });

    it('a day-only round starts at the end of its day', async () => {
      const scheduledAt = new Date('2026-12-05T00:00:00Z');
      interviewFindMany.mockResolvedValue([
        {
          id: 'i1',
          round: 1,
          scheduledAt,
          timeSet: false,
          submission: brief(),
        },
      ]);
      const out = await service.list(
        MANAGER,
        query({ clock: 'FEEDBACK' }),
        NOW,
      );
      expect(out.items[0]).toMatchObject({
        timeSet: false,
        startedAt: new Date(scheduledAt.getTime() + DAY_MS).toISOString(),
        interviewAt: scheduledAt.toISOString(),
      });
    });

    it('wraps the client and search terms for an interview', async () => {
      await service.list(
        RECRUITER,
        query({ clock: 'FEEDBACK', clientId: 'C1', q: 'Deepa' }),
        NOW,
      );
      const where = (
        interviewFindMany.mock.calls[0][0] as { where: { AND: unknown[] } }
      ).where;
      expect(where.AND).toEqual([
        interviewScope(RECRUITER),
        feedbackWhere(NOW, null),
        { submission: { requirement: { clientId: 'C1' } } },
        { submission: submissionSearch('Deepa') },
      ]);
      // The same where counts the total.
      expect(interviewCount).toHaveBeenCalledWith({
        where: expect.objectContaining({ AND: where.AND }),
      });
    });

    it('adds no search term without a client or q', async () => {
      await service.list(MANAGER, query({ clock: 'FEEDBACK' }), NOW);
      const where = (
        interviewFindMany.mock.calls[0][0] as { where: { AND: unknown[] } }
      ).where;
      expect(where.AND).toHaveLength(2);
    });

    it('BREACHED uses now minus the target as the cutoff', async () => {
      await service.list(
        MANAGER,
        query({ clock: 'FEEDBACK', state: 'BREACHED' }),
        NOW,
      );
      const cutoff = new Date(NOW.getTime() - 4 * HOUR_MS);
      const where = (
        interviewFindMany.mock.calls[0][0] as { where: { AND: unknown[] } }
      ).where;
      expect(where.AND[1]).toEqual(
        feedbackWhere(NOW, { state: 'BREACHED', cutoff }),
      );
    });

    it('ON_TRACK uses a window newer than the cutoff', async () => {
      await service.list(
        MANAGER,
        query({ clock: 'FEEDBACK', state: 'ON_TRACK' }),
        NOW,
      );
      const cutoff = new Date(NOW.getTime() - 4 * HOUR_MS);
      const where = (
        interviewFindMany.mock.calls[0][0] as { where: { AND: unknown[] } }
      ).where;
      expect(where.AND[1]).toEqual(
        feedbackWhere(NOW, { state: 'ON_TRACK', cutoff }),
      );
    });
  });

  describe('stage clocks', () => {
    it('SHORTLIST starts at the newest stage change', async () => {
      const t = new Date(NOW.getTime() - 30 * HOUR_MS);
      submissionFindMany.mockResolvedValue([
        { ...brief(), stageChanges: [{ createdAt: t }] },
      ]);
      submissionCount.mockResolvedValue(1);
      const out = await service.list(
        MANAGER,
        query({ clock: 'SHORTLIST' }),
        NOW,
      );
      const call = submissionFindMany.mock.calls[0][0] as {
        where: unknown;
        orderBy: unknown;
      };
      expect(call.where).toEqual({
        AND: [submissionScope(MANAGER), stageClockWhere('SHORTLIST', null)],
      });
      expect(call.orderBy).toEqual([{ updatedAt: 'asc' }, { id: 'asc' }]);
      expect(out.items[0]).toMatchObject({
        clock: 'SHORTLIST',
        interviewId: null,
        round: null,
        interviewAt: null,
        timeSet: true,
        startedAt: t.toISOString(),
        dueAt: new Date(t.getTime() + 24 * HOUR_MS).toISOString(),
        elapsedHours: 30,
        overdueHours: 6,
        state: 'BREACHED',
      });
      expect(out.total).toBe(1);
    });

    it('JOINING target is in whole days with no timezone shift', async () => {
      const t = new Date('2026-12-06T00:00:00Z');
      submissionFindMany.mockResolvedValue([
        { ...brief(), stageChanges: [{ createdAt: t }] },
      ]);
      const out = await service.list(MANAGER, query({ clock: 'JOINING' }), NOW);
      expect(out.items[0]?.dueAt).toBe('2026-12-09T00:00:00.000Z');
      expect(out.items[0]?.state).toBe('ON_TRACK');
      expect(out.counts.find((c) => c.clock === 'JOINING')?.targetHours).toBe(
        72,
      );
    });

    it('a start in the future clamps elapsed hours at zero', async () => {
      submissionFindMany.mockResolvedValue([
        {
          ...brief(),
          stageChanges: [{ createdAt: new Date(NOW.getTime() + HOUR_MS) }],
        },
      ]);
      const out = await service.list(
        MANAGER,
        query({ clock: 'SHORTLIST' }),
        NOW,
      );
      expect(out.items[0]).toMatchObject({
        elapsedHours: 0,
        overdueHours: 0,
        state: 'ON_TRACK',
      });
    });

    it('BREACHED and ON_TRACK pass their cutoff to the stage window', async () => {
      await service.list(
        MANAGER,
        query({ clock: 'SHORTLIST', state: 'BREACHED' }),
        NOW,
      );
      const cutoff = new Date(NOW.getTime() - 24 * HOUR_MS);
      expect(
        (submissionFindMany.mock.calls[0][0] as { where: { AND: unknown[] } })
          .where.AND[1],
      ).toEqual(stageClockWhere('SHORTLIST', { state: 'BREACHED', cutoff }));
      await service.list(
        MANAGER,
        query({ clock: 'SHORTLIST', state: 'ON_TRACK' }),
        NOW,
      );
      expect(
        (submissionFindMany.mock.calls[1][0] as { where: { AND: unknown[] } })
          .where.AND[1],
      ).toEqual(stageClockWhere('SHORTLIST', { state: 'ON_TRACK', cutoff }));
    });

    it('adds the client and search terms unwrapped', async () => {
      await service.list(
        RECRUITER,
        query({ clock: 'JOINING', clientId: 'C1', q: 'Deepa' }),
        NOW,
      );
      expect(
        (submissionFindMany.mock.calls[0][0] as { where: unknown }).where,
      ).toEqual({
        AND: [
          submissionScope(RECRUITER),
          stageClockWhere('JOINING', null),
          { requirement: { clientId: 'C1' } },
          submissionSearch('Deepa'),
        ],
      });
    });

    it('a page past the end is empty with the real total and counts', async () => {
      submissionCount.mockResolvedValue(4);
      const out = await service.list(
        MANAGER,
        query({ clock: 'SHORTLIST', page: 9, pageSize: 10 }),
        NOW,
      );
      expect(out.items).toEqual([]);
      expect(out).toMatchObject({ page: 9, pageSize: 10 });
      expect(
        (submissionFindMany.mock.calls[0][0] as { skip: number }).skip,
      ).toBe(80);
      expect(out.counts).toHaveLength(SLA_CLOCKS.length);
    });
  });

  describe('counts', () => {
    it('ignore state, client and search, and use scope only', async () => {
      await service.list(
        RECRUITER,
        query({
          clock: 'SHORTLIST',
          state: 'BREACHED',
          clientId: 'C1',
          q: 'x',
        }),
        NOW,
      );
      const feedbackCounts = interviewCount.mock.calls.map(
        (c) => (c[0] as { where: unknown }).where,
      );
      expect(feedbackCounts).toContainEqual({
        AND: [interviewScope(RECRUITER), feedbackWhere(NOW, null)],
      });
      expect(feedbackCounts).toContainEqual({
        AND: [
          interviewScope(RECRUITER),
          feedbackWhere(NOW, {
            state: 'BREACHED',
            cutoff: new Date(NOW.getTime() - 4 * HOUR_MS),
          }),
        ],
      });
      // The list's own total (SHORTLIST, filtered) is one call; every other count is the unfiltered tracker header.
      const stageCounts = submissionCount.mock.calls
        .map((c) => (c[0] as { where: { AND: unknown[] } }).where)
        .filter((where) => where.AND.length === 2);
      expect(stageCounts).toHaveLength(4);
      for (const where of stageCounts) {
        expect(JSON.stringify(where)).not.toContain('"clientId"');
      }
      expect(stageCounts).toContainEqual({
        AND: [submissionScope(RECRUITER), stageClockWhere('JOINING', null)],
      });
    });

    it('returns running and breached per clock with target hours', async () => {
      interviewCount.mockResolvedValueOnce(5).mockResolvedValueOnce(2);
      const out = await service.list(
        MANAGER,
        query({ clock: 'FEEDBACK' }),
        NOW,
      );
      expect(out.counts.map((c) => c.clock)).toEqual([...SLA_CLOCKS]);
      expect(out.counts.map((c) => c.targetHours)).toEqual([4, 24, 72]);
      expect(out.counts[0]).toMatchObject({ running: 5, breached: 2 });
    });
  });

  describe('clock edges', () => {
    it('a stage clock due exactly now is BREACHED with zero overdue hours', async () => {
      const t = new Date(NOW.getTime() - 24 * HOUR_MS);
      submissionFindMany.mockResolvedValue([
        { ...brief(), stageChanges: [{ createdAt: t }] },
      ]);
      const out = await service.list(
        MANAGER,
        query({ clock: 'SHORTLIST' }),
        NOW,
      );
      expect(out.items[0]).toMatchObject({
        state: 'BREACHED',
        dueAt: NOW.toISOString(),
        overdueHours: 0,
        elapsedHours: 24,
      });
    });

    it('a stage clock a millisecond before due is ON_TRACK', async () => {
      const t = new Date(NOW.getTime() - 24 * HOUR_MS + 1);
      submissionFindMany.mockResolvedValue([
        { ...brief(), stageChanges: [{ createdAt: t }] },
      ]);
      const out = await service.list(
        MANAGER,
        query({ clock: 'SHORTLIST' }),
        NOW,
      );
      expect(out.items[0]).toMatchObject({
        state: 'ON_TRACK',
        overdueHours: 0,
        elapsedHours: 23,
      });
    });

    it('a feedback clock 59 minutes past due is BREACHED with zero overdue hours', async () => {
      interviewFindMany.mockResolvedValue([
        {
          id: 'i1',
          round: 1,
          scheduledAt: new Date(NOW.getTime() - 4 * HOUR_MS - 59 * 60_000),
          timeSet: true,
          submission: brief(),
        },
      ]);
      const out = await service.list(
        MANAGER,
        query({ clock: 'FEEDBACK' }),
        NOW,
      );
      expect(out.items[0]).toMatchObject({
        state: 'BREACHED',
        overdueHours: 0,
        elapsedHours: 4,
      });
    });

    it('a feedback clock that starts in the future is ON_TRACK with zero elapsed hours', async () => {
      const scheduledAt = new Date(NOW.getTime() + 2 * HOUR_MS);
      interviewFindMany.mockResolvedValue([
        {
          id: 'i1',
          round: 1,
          scheduledAt,
          timeSet: true,
          submission: brief(),
        },
      ]);
      const out = await service.list(
        MANAGER,
        query({ clock: 'FEEDBACK' }),
        NOW,
      );
      expect(out.items[0]).toMatchObject({
        state: 'ON_TRACK',
        elapsedHours: 0,
        overdueHours: 0,
        startedAt: scheduledAt.toISOString(),
        dueAt: new Date(scheduledAt.getTime() + 4 * HOUR_MS).toISOString(),
      });
    });

    it('counts show breached 0 and the running number when every clock is inside its target', async () => {
      const running = (where: { AND: unknown[] }, expected: unknown) =>
        JSON.stringify(where.AND[1]) === JSON.stringify(expected);
      interviewCount.mockImplementation(
        ({ where }: { where: { AND: unknown[] } }) =>
          Promise.resolve(running(where, feedbackWhere(NOW, null)) ? 4 : 0),
      );
      submissionCount.mockImplementation(
        ({ where }: { where: { AND: unknown[] } }) =>
          Promise.resolve(
            running(where, stageClockWhere('SHORTLIST', null))
              ? 4
              : running(where, stageClockWhere('JOINING', null))
                ? 4
                : 0,
          ),
      );
      const out = await service.list(
        MANAGER,
        query({ clock: 'FEEDBACK' }),
        NOW,
      );
      expect(out.counts).toEqual([
        { clock: 'FEEDBACK', running: 4, breached: 0, targetHours: 4 },
        { clock: 'SHORTLIST', running: 4, breached: 0, targetHours: 24 },
        { clock: 'JOINING', running: 4, breached: 0, targetHours: 72 },
      ]);
      // The breached count of each clock carries the now-minus-target cutoff.
      const breachedWheres = interviewCount.mock.calls
        .map((c) => (c[0] as { where: { AND: unknown[] } }).where.AND[1])
        .filter(
          (w) =>
            JSON.stringify(w) ===
            JSON.stringify(
              feedbackWhere(NOW, {
                state: 'BREACHED',
                cutoff: new Date(NOW.getTime() - 4 * HOUR_MS),
              }),
            ),
        );
      expect(breachedWheres).toHaveLength(1);
    });
  });
});
