import {
  INTERVIEW_LIST_STATUSES,
  LINEUP_STATUS_SETS,
  type Role,
} from '@fa/shared';
import { interviewScope } from '../common/data-scope.js';
import { indiaDayStart } from '../common/date-only.js';
import { interviewResultFilterWhere } from '../common/interview-outcome.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SelectedConfirmationService } from '../mail/selected-confirmation.service.js';
import type { ListInterviewsQuery } from './dto/list-interviews.query.js';
import {
  InterviewsService,
  interviewCountQueries,
  interviewTabQueries,
  lineupWhere,
  previousRange,
  timeFilter,
} from './interviews.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const caller = (role: Role) => ({
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role,
  name: 'Deepa',
  reportsToId:
    role === 'RECRUITER' ? 'a1b2c3d4-0000-4000-8000-00000000000a' : null,
});
const ACTIVE = { submission: LIVE_SUBMISSION };
const NO_TABS = {
  all: 0,
  ...Object.fromEntries(INTERVIEW_LIST_STATUSES.map((status) => [status, 0])),
};

function prismaMock(counts: number[] = []) {
  const count = vi.fn();
  for (const n of counts) count.mockResolvedValueOnce(n);
  count.mockResolvedValue(0);
  return {
    interview: { findMany: vi.fn().mockResolvedValue([]), count },
    $transaction: vi
      .fn()
      .mockImplementation(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  };
}

const service = (
  prisma: object,
  lineupStatuses: keyof typeof LINEUP_STATUS_SETS = 'open',
  keepHistory = true,
) =>
  new InterviewsService(
    prisma as unknown as PrismaService,
    {
      get: vi
        .fn()
        .mockImplementation(async (key: string) =>
          key === 'interviews.lineupStatuses' ? lineupStatuses : keepHistory,
        ),
    } as unknown as AppSettingsService,
    { send: vi.fn() } as unknown as SelectedConfirmationService,
  );

/** The `where` `list` builds for `query`, read from its `count` call. */
async function listWhere(role: Role, query: Partial<ListInterviewsQuery>) {
  const prisma = prismaMock();
  await service(prisma).list(caller(role), {
    page: 1,
    pageSize: 1,
    ...query,
  } as ListInterviewsQuery);
  return prisma.interview.count.mock.calls[0]?.[0].where;
}

afterEach(() => vi.useRealTimers());
const at = (iso: string) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(iso));
};

describe('previousRange (T-2462)', () => {
  it('is the day before for one day', () => {
    expect(previousRange('2026-12-13', '2026-12-13')).toEqual({
      from: '2026-12-12',
      to: '2026-12-12',
    });
  });

  it('is the seven days before a week, across a month edge', () => {
    expect(previousRange('2026-12-01', '2026-12-07')).toEqual({
      from: '2026-11-24',
      to: '2026-11-30',
    });
  });

  it('crosses a year and keeps the length of a month-long range', () => {
    expect(previousRange('2027-01-01', '2027-01-31')).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
    });
  });

  it('handles a leap February', () => {
    expect(previousRange('2028-03-01', '2028-03-02')).toEqual({
      from: '2028-02-28',
      to: '2028-02-29',
    });
  });
});

describe('interviewCountQueries (T-2462)', () => {
  it('starts the week on Monday and takes the Sunday into the week before', () => {
    // 13 Dec 2026 is a Sunday.
    const q = interviewCountQueries('2026-12-13');
    expect(q.current.thisWeek).toEqual({
      from: '2026-12-07',
      to: '2026-12-13',
      outcome: 'ALL',
    });
    expect(q.previous.thisWeek).toEqual({
      from: '2026-11-30',
      to: '2026-12-06',
      outcome: 'ALL',
    });
    expect(q.previous.today).toEqual({
      from: '2026-12-12',
      to: '2026-12-12',
      outcome: 'ALL',
    });
  });

  it('on a Monday the week is that day to Sunday and yesterday is the last Sunday', () => {
    const q = interviewCountQueries('2026-12-07');
    expect(q.current.thisWeek).toEqual({
      from: '2026-12-07',
      to: '2026-12-13',
      outcome: 'ALL',
    });
    expect(q.previous.today).toEqual({
      from: '2026-12-06',
      to: '2026-12-06',
      outcome: 'ALL',
    });
  });

  it('a week spanning November and December, and yesterday across the month edge', () => {
    const q = interviewCountQueries('2026-12-01');
    expect(q.current.thisWeek).toEqual({
      from: '2026-11-30',
      to: '2026-12-06',
      outcome: 'ALL',
    });
    expect(q.previous.thisWeek).toEqual({
      from: '2026-11-23',
      to: '2026-11-29',
      outcome: 'ALL',
    });
    expect(q.previous.today).toEqual({
      from: '2026-11-30',
      to: '2026-11-30',
      outcome: 'ALL',
    });
  });

  it('is the query of each card’s view', () => {
    const q = interviewCountQueries('2026-12-09');
    const week = { from: '2026-12-07', to: '2026-12-13' };
    const lastWeek = { from: '2026-11-30', to: '2026-12-06' };
    expect(q.current).toEqual({
      // T-2508: every round not cancelled, as the dashboard counts them; Upcoming and Pending stay before attendance (T-2470).
      today: { when: 'TODAY', outcome: 'ALL' },
      thisWeek: { ...week, outcome: 'ALL' },
      upcoming: { when: 'UPCOMING', phase: 'PRE_ATTENDANCE' },
      pending: { when: 'PAST', result: 'PENDING', phase: 'PRE_ATTENDANCE' },
      selected: { when: 'PAST', ...week, result: 'SELECTED' },
      noShow: {
        when: 'PAST',
        ...week,
        status: 'NO_SHOW',
        phase: 'PRE_ATTENDANCE',
      },
    });
    expect(q.previous).toEqual({
      today: { from: '2026-12-08', to: '2026-12-08', outcome: 'ALL' },
      thisWeek: { ...lastWeek, outcome: 'ALL' },
      selected: { when: 'PAST', ...lastWeek, result: 'SELECTED' },
      noShow: {
        when: 'PAST',
        ...lastWeek,
        status: 'NO_SHOW',
        phase: 'PRE_ATTENDANCE',
      },
    });
  });
});

describe('InterviewsService.counts (T-2462)', () => {
  it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER'])(
    'counts each card with the list’s own where for %s',
    async (role) => {
      at('2026-12-09T06:00:00.000Z');
      const prisma = prismaMock();
      await service(prisma).counts(caller(role));
      const q = interviewCountQueries('2026-12-09');
      const queries = [
        q.current.today,
        q.current.thisWeek,
        q.current.upcoming,
        q.current.pending,
        q.current.selected,
        q.current.noShow,
        q.previous.today,
        q.previous.thisWeek,
        q.previous.selected,
        q.previous.noShow,
        ...interviewTabQueries({}),
      ];
      const calls = prisma.interview.count.mock.calls;
      expect(calls).toHaveLength(queries.length);
      for (const [i, query] of queries.entries()) {
        const where = calls[i]?.[0].where;
        expect(where).toEqual(await listWhere(role, query));
        expect(where.AND[0]).toEqual(interviewScope(caller(role)));
        expect(where.AND[1]).toEqual(ACTIVE);
      }
    },
  );

  it('gives the Owner the whole agency scope, a Recruiter only their own', async () => {
    at('2026-12-09T06:00:00.000Z');
    const boss = prismaMock();
    await service(boss).counts(caller('BOSS'));
    expect(boss.interview.count.mock.calls[0]?.[0].where.AND[0]).toEqual(
      interviewScope(caller('BOSS')),
    );
    const own = prismaMock();
    await service(own).counts(caller('RECRUITER'));
    expect(
      JSON.stringify(own.interview.count.mock.calls[0]?.[0].where.AND[0]),
    ).toContain(ME);
  });

  it('maps the counts to the cards and the period before, in one read snapshot', async () => {
    at('2026-12-09T06:00:00.000Z');
    const prisma = prismaMock([3, 12, 7, 2, 4, 1, 5, 9, 6, 0]);
    const out = await service(prisma).counts(caller('MANAGER'));
    expect(out).toEqual({
      today: 3,
      thisWeek: 12,
      upcoming: 7,
      pending: 2,
      selected: 4,
      noShow: 1,
      previous: { today: 5, thisWeek: 9, selected: 6, noShow: 0 },
      tabs: NO_TABS,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction.mock.calls[0]?.[1]).toBe(READ_TRANSACTION);
  });

  it('answers zeros when nothing matches', async () => {
    at('2026-12-09T06:00:00.000Z');
    const out = await service(prismaMock()).counts(caller('TL'));
    expect(out).toEqual({
      today: 0,
      thisWeek: 0,
      upcoming: 0,
      pending: 0,
      selected: 0,
      noShow: 0,
      previous: { today: 0, thisWeek: 0, selected: 0, noShow: 0 },
      tabs: NO_TABS,
    });
  });

  it('takes the India day: 19:00 UTC on Sunday is already Monday in India', async () => {
    // 6 Dec 2026 19:00 UTC = 7 Dec 00:30 IST, a Monday.
    at('2026-12-06T19:00:00.000Z');
    const prisma = prismaMock();
    await service(prisma).counts(caller('BOSS'));
    const calls = prisma.interview.count.mock.calls;
    const now = new Date('2026-12-06T19:00:00.000Z');
    // Today is the India day of 7 Dec.
    expect(calls[0]?.[0].where.AND[2]).toEqual(
      timeFilter({ when: 'TODAY' }, now).list,
    );
    expect(calls[0]?.[0].where.AND[2].AND[0].scheduledAt.gte).toEqual(
      indiaDayStart('2026-12-07'),
    );
    // This week starts that Monday; yesterday is Sunday 6 Dec; last week is 30 Nov to 6 Dec.
    expect(calls[1]?.[0].where.AND[2].AND[0].scheduledAt).toEqual({
      gte: indiaDayStart('2026-12-07'),
      lt: indiaDayStart('2026-12-14'),
    });
    expect(calls[6]?.[0].where.AND[2].AND[0].scheduledAt).toEqual({
      gte: indiaDayStart('2026-12-06'),
      lt: indiaDayStart('2026-12-07'),
    });
    expect(calls[7]?.[0].where.AND[2].AND[0].scheduledAt).toEqual({
      gte: indiaDayStart('2026-11-30'),
      lt: indiaDayStart('2026-12-07'),
    });
  });

  it('18:29 UTC on Sunday is still Sunday in India, in the week before', async () => {
    at('2026-12-06T18:29:00.000Z');
    const prisma = prismaMock();
    await service(prisma).counts(caller('BOSS'));
    const calls = prisma.interview.count.mock.calls;
    expect(calls[1]?.[0].where.AND[2].AND[0].scheduledAt).toEqual({
      gte: indiaDayStart('2026-11-30'),
      lt: indiaDayStart('2026-12-07'),
    });
  });

  it('counts Pending with the derived Pending rule inside the Past view', async () => {
    at('2026-12-09T06:00:00.000Z');
    const prisma = prismaMock();
    await service(prisma).counts(caller('MANAGER'));
    const pending = prisma.interview.count.mock.calls[3]?.[0].where.AND;
    expect(pending).toContainEqual(
      interviewResultFilterWhere(
        'PENDING',
        new Date('2026-12-09T06:00:00.000Z'),
      ),
    );
    expect(pending).toContainEqual(
      timeFilter({ when: 'PAST' }, new Date('2026-12-09T06:00:00.000Z')).list,
    );
  });
});

describe('InterviewsService.counts: the status tabs (T-2377a)', () => {
  const NOW = '2026-12-09T06:00:00.000Z';
  const CARDS = 10;
  const FILTERS = {
    when: 'PAST',
    q: 'deepa',
    from: '2026-12-07',
    to: '2026-12-13',
  } as const;

  it('names every tab, Hold, Not interested and Cancelled included', async () => {
    at(NOW);
    const cards = Array.from({ length: CARDS }, () => 0);
    const out = await service(
      prismaMock([...cards, 40, 30, 9, 1, 5, 8, 4, 2, 7, 6, 3]),
    ).counts(caller('MANAGER'), FILTERS);
    expect(out.tabs).toEqual({
      all: 40,
      SCHEDULED: 30,
      RESCHEDULED: 9,
      NO_SHOW: 1,
      CANCELLED: 5,
      COMPLETED: 8,
      SELECTED: 4,
      REJECTED: 2,
      NOT_INTERESTED: 7,
      HOLD: 6,
      PENDING: 3,
    });
  });

  it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER'])(
    'counts each tab with the where the list has for it, for %s, in one transaction',
    async (role) => {
      at(NOW);
      const prisma = prismaMock();
      await service(prisma).counts(caller(role), FILTERS);
      const wheres = prisma.interview.count.mock.calls
        .slice(CARDS)
        .map(([args]) => args.where);
      const pre = { phase: 'PRE_ATTENDANCE' } as const;
      // What the web's list sends for All and for each `?status=`.
      const lists: Partial<ListInterviewsQuery>[] = [
        pre,
        { ...pre, preAttendance: 'SCHEDULED' },
        { ...pre, preAttendance: 'RESCHEDULED' },
        { ...pre, preAttendance: 'NO_SHOW' },
        { preAttendance: 'CANCELLED' },
        { status: 'COMPLETED' },
        { result: 'SELECTED' },
        { result: 'REJECTED' },
        { result: 'NOT_INTERESTED' },
        { result: 'HOLD' },
        { ...pre, result: 'PENDING' },
      ];
      expect(wheres).toHaveLength(lists.length);
      for (const [i, list] of lists.entries()) {
        expect(wheres[i]).toEqual(
          await listWhere(role, { ...FILTERS, ...list }),
        );
      }
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.interview.findMany).not.toHaveBeenCalled();
    },
  );

  it('takes a dashboard outcome on every tab, and counts All of it without the phase', () => {
    const [all, ...tabs] = interviewTabQueries({
      when: 'TODAY',
      outcome: 'SELECTED',
    });
    expect(all).toEqual({ when: 'TODAY', outcome: 'SELECTED' });
    for (const tab of tabs) expect(tab.outcome).toBe('SELECTED');
  });

  it('counts All of Today as every round not cancelled, as its list does', () => {
    expect(interviewTabQueries({ when: 'TODAY' })[0]).toEqual({
      when: 'TODAY',
      outcome: 'ALL',
    });
  });

  it('leaves the cards alone: they ignore the filters', async () => {
    at(NOW);
    const [plain, filtered] = [prismaMock(), prismaMock()];
    await service(plain).counts(caller('TL'));
    await service(filtered).counts(caller('TL'), FILTERS);
    expect(filtered.interview.count.mock.calls.slice(0, CARDS)).toEqual(
      plain.interview.count.mock.calls.slice(0, CARDS),
    );
  });
});

describe('InterviewsService.lineup: the range before (T-2462)', () => {
  const NOW = '2026-12-09T06:00:00.000Z';
  const rule = (statuses: keyof typeof LINEUP_STATUS_SETS = 'open') => ({
    statuses: LINEUP_STATUS_SETS[statuses],
    keepHistory: true,
    todayStart: indiaDayStart('2026-12-09'),
  });
  const range = (from: string, to: string) =>
    timeFilter({ from, to }, new Date(NOW)).where;

  it('counts the asked range and the equal range before, with the line-up rule', async () => {
    at(NOW);
    const prisma = prismaMock([4, 2, 1, 3, 5, 1, 0, 2]);
    const out = await service(prisma).lineup(caller('MANAGER'), {
      from: '2026-12-07',
      to: '2026-12-13',
    });
    expect(out).toEqual({
      fresh: 4,
      rescheduled: 2,
      total: 6,
      selected: 1,
      noShow: 3,
      previous: {
        from: '2026-11-30',
        to: '2026-12-06',
        fresh: 5,
        rescheduled: 1,
        total: 6,
        selected: 0,
        noShow: 2,
      },
    });
    const calls = prisma.interview.count.mock.calls;
    expect(calls).toHaveLength(8);
    const scope = [interviewScope(caller('MANAGER')), ACTIVE];
    expect(calls[0]?.[0].where).toEqual({
      AND: [
        ...scope,
        lineupWhere('FRESH', range('2026-12-07', '2026-12-13'), rule()),
      ],
    });
    expect(calls[1]?.[0].where).toEqual({
      AND: [
        ...scope,
        lineupWhere('RESCHEDULED', range('2026-12-07', '2026-12-13'), rule()),
      ],
    });
    expect(calls[2]?.[0].where).toEqual(
      await listWhere('MANAGER', {
        from: '2026-12-07',
        to: '2026-12-13',
        result: 'SELECTED',
      }),
    );
    expect(calls[3]?.[0].where).toEqual(
      await listWhere('MANAGER', {
        from: '2026-12-07',
        to: '2026-12-13',
        status: 'NO_SHOW',
      }),
    );
    expect(calls[4]?.[0].where).toEqual({
      AND: [
        ...scope,
        lineupWhere('FRESH', range('2026-11-30', '2026-12-06'), rule()),
      ],
    });
    expect(calls[7]?.[0].where).toEqual(
      await listWhere('MANAGER', {
        from: '2026-11-30',
        to: '2026-12-06',
        status: 'NO_SHOW',
      }),
    );
    expect(prisma.$transaction.mock.calls[0]?.[1]).toBe(READ_TRANSACTION);
  });

  it('honours the agency’s line-up statuses in both ranges', async () => {
    at(NOW);
    const prisma = prismaMock();
    await service(prisma, 'scheduledOnly').lineup(caller('BOSS'), {
      from: '2026-12-09',
      to: '2026-12-09',
    });
    const calls = prisma.interview.count.mock.calls;
    expect(calls[0]?.[0].where.AND[2]).toEqual(
      lineupWhere(
        'FRESH',
        range('2026-12-09', '2026-12-09'),
        rule('scheduledOnly'),
      ),
    );
    expect(calls[5]?.[0].where.AND[2]).toEqual(
      lineupWhere(
        'RESCHEDULED',
        range('2026-12-08', '2026-12-08'),
        rule('scheduledOnly'),
      ),
    );
  });

  it('takes the month before for a range of a whole month', async () => {
    at(NOW);
    const out = await service(prismaMock()).lineup(caller('TL'), {
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(out.previous).toMatchObject({
      from: '2026-10-31',
      to: '2026-11-30',
    });
  });

  it.each([
    ['a when tab', { when: 'UPCOMING' as const }],
    ['only from', { from: '2026-12-07' }],
    ['to before from', { from: '2026-12-07', to: '2026-12-01' }],
    ['one candidate', { candidateId: 'c1c2c3c4-0000-4000-8000-000000000001' }],
    [
      'when with a range',
      { when: 'PAST' as const, from: '2026-12-01', to: '2026-12-07' },
    ],
  ])('has no range before for %s', async (_, query) => {
    at(NOW);
    const prisma = prismaMock([2, 1, 0, 1]);
    const out = await service(prisma).lineup(caller('RECRUITER'), query);
    expect(out).toEqual({
      fresh: 2,
      rescheduled: 1,
      total: 3,
      selected: 0,
      noShow: 1,
      previous: null,
    });
    expect(prisma.interview.count).toHaveBeenCalledTimes(4);
    expect(prisma.interview.count.mock.calls[0]?.[0].where.AND[0]).toEqual(
      interviewScope(caller('RECRUITER')),
    );
  });
});
