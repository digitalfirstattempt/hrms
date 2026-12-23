import type { Role } from '@fa/shared';
import { describe, expect, it, vi } from 'vitest';
import { requirementScope } from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { recruitersWhere } from './report-defs.js';
import type { Caller, Db } from './report-metrics.js';
import { recruiterWorkload } from './recruiter-workload.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const caller = (role: Role, id = 'u1'): Caller => ({
  agencyId: AGENCY,
  id,
  role,
  reportsToId: null,
});
const PAGE = { skip: 0, take: 20 };

type Person = {
  id: string;
  name: string;
  jobCapacity: number | null;
  reportsTo: { name: string } | null;
};
const person = (
  id: string,
  jobCapacity: number | null,
  reportsTo: string | null = null,
): Person => ({
  id,
  name: `Deepa ${id}`,
  jobCapacity,
  reportsTo: reportsTo ? { name: reportsTo } : null,
});

function setup(
  data: {
    people?: Person[];
    jobs?: { userId: string; _count: { _all: number } }[];
    candidates?: { ownerId: string; _count: { _all: number } }[];
    total?: number;
    lowest?: number | null;
    busy?: { userId: string; _count: { _all: number } }[];
    capacities?: { id: string; jobCapacity: number | null }[];
    openJobs?: number;
    activeCandidates?: number;
    unassigned?: number;
  } = {},
) {
  const db = {
    user: {
      findMany: vi.fn(
        (args: { where?: unknown; select: Record<string, unknown> }) =>
          Promise.resolve(
            'reportsTo' in args.select
              ? (data.people ?? [])
              : (data.capacities ?? []),
          ),
      ),
      count: vi
        .fn()
        .mockResolvedValue(data.total ?? (data.people ?? []).length),
      aggregate: vi
        .fn()
        .mockResolvedValue({ _min: { jobCapacity: data.lowest ?? null } }),
    },
    requirementAssignment: {
      groupBy: vi.fn((args: { where?: unknown; having?: unknown }) =>
        Promise.resolve(args.having ? (data.busy ?? []) : (data.jobs ?? [])),
      ),
      count: vi.fn().mockResolvedValue(data.openJobs ?? 0),
    },
    submission: {
      groupBy: vi.fn().mockResolvedValue(data.candidates ?? []),
      count: vi.fn().mockResolvedValue(data.activeCandidates ?? 0),
    },
    requirement: { count: vi.fn().mockResolvedValue(data.unassigned ?? 0) },
  };
  return db;
}
const asDb = (db: ReturnType<typeof setup>) => db as unknown as Db;
/** The groupBy that picks the people over the floor (the one with `having`), or fails the test. */
function busyCall(db: ReturnType<typeof setup>) {
  const call = db.requirementAssignment.groupBy.mock.calls.find(
    (c) => c[0].having,
  );
  if (!call) throw new Error('the busy groupBy was not called');
  return call[0];
}
const run = (
  db: ReturnType<typeof setup>,
  user: Caller,
  query: { q?: string; userIds?: string[] } = {},
  page = PAGE,
  capacity = 5,
) => recruiterWorkload(asDb(db), user, query, page, capacity);

const OPEN_JOB = { status: 'OPEN', archivedAt: null };

describe('recruiterWorkload', () => {
  it('shapes a page with own and agency capacity and the totals', async () => {
    const db = setup({
      people: [person('A', null, 'TL One'), person('B', 3)],
      jobs: [
        { userId: 'A', _count: { _all: 4 } },
        { userId: 'B', _count: { _all: 2 } },
      ],
      candidates: [{ ownerId: 'A', _count: { _all: 10 } }],
      total: 7,
      openJobs: 12,
      activeCandidates: 40,
      unassigned: 3,
    });
    const body = await run(db, caller('BOSS'));
    expect(body.items).toEqual([
      {
        id: 'A',
        name: 'Deepa A',
        teamLead: 'TL One',
        openJobs: 4,
        activeCandidates: 10,
        capacity: 5,
        ownCapacity: null,
        loadPercent: 80,
        level: 'AVAILABLE',
      },
      {
        id: 'B',
        name: 'Deepa B',
        teamLead: null,
        openJobs: 2,
        activeCandidates: 0,
        capacity: 3,
        ownCapacity: 3,
        loadPercent: 66.7,
        level: 'AVAILABLE',
      },
    ]);
    expect(body).toMatchObject({
      capacity: 5,
      total: 7,
      openJobs: 12,
      activeCandidates: 40,
      unassignedJobs: 3,
    });
  });

  it('reads zero for a person with no assignment and no active candidate', async () => {
    const db = setup({ people: [person('A', null)] });
    const [item] = (await run(db, caller('BOSS'))).items;
    expect(item).toMatchObject({
      openJobs: 0,
      activeCandidates: 0,
      loadPercent: 0,
      level: 'AVAILABLE',
    });
  });

  it('is FULL at capacity and OVER above it, with a load that can pass 100', async () => {
    const db = setup({
      people: [person('A', null), person('B', null)],
      jobs: [
        { userId: 'A', _count: { _all: 5 } },
        { userId: 'B', _count: { _all: 6 } },
      ],
    });
    const { items } = await run(db, caller('BOSS'));
    expect(items[0]).toMatchObject({ level: 'FULL', loadPercent: 100 });
    expect(items[1]).toMatchObject({ level: 'OVER', loadPercent: 120 });
  });

  it('keeps an own capacity of 0 instead of the agency default', async () => {
    const db = setup({
      people: [person('A', 0), person('B', 0)],
      jobs: [{ userId: 'B', _count: { _all: 2 } }],
    });
    const { items } = await run(db, caller('BOSS'));
    expect(items[0]).toMatchObject({
      capacity: 0,
      ownCapacity: 0,
      loadPercent: 0,
      level: 'FULL',
    });
    expect(items[1]).toMatchObject({ capacity: 0, level: 'OVER' });
  });

  it('answers an empty page without throwing', async () => {
    const db = setup({ total: 0 });
    const body = await run(db, caller('BOSS'));
    expect(body.items).toEqual([]);
    expect(body.total).toBe(0);
    expect(body.overCapacity).toBe(0);
    expect(db.requirementAssignment.groupBy.mock.calls[0][0]).toMatchObject({
      where: { userId: { in: [] } },
    });
    expect(db.submission.groupBy.mock.calls[0][0].where.AND[1]).toEqual({
      ownerId: { in: [] },
    });
  });

  it('pages and sorts the people and counts them with the same where', async () => {
    const db = setup();
    const user = caller('MANAGER', 'm1');
    await run(db, user, { q: 'Deepa' }, { skip: 40, take: 20 });
    const find = db.user.findMany.mock.calls[0][0];
    expect(find).toMatchObject({
      skip: 40,
      take: 20,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      where: recruitersWhere(user, { q: 'Deepa' }),
    });
    expect(db.user.count).toHaveBeenCalledWith({
      where: recruitersWhere(user, { q: 'Deepa' }),
    });
  });

  describe('what counts as load', () => {
    it('counts only open, unarchived jobs inside the caller’s scope, for the page and for the total', async () => {
      const db = setup({ people: [person('A', null)] });
      const user = caller('MANAGER', 'm1');
      await run(db, user);
      const jobs = db.requirementAssignment.groupBy.mock.calls.find(
        (c) => !c[0].having,
      )?.[0];
      expect(jobs).toEqual({
        by: ['userId'],
        where: {
          userId: { in: ['A'] },
          requirement: { AND: [OPEN_JOB, requirementScope(user)] },
        },
        _count: { _all: true },
      });
      expect(db.requirementAssignment.count).toHaveBeenCalledWith({
        where: {
          user: recruitersWhere(user, {}),
          requirement: { AND: [OPEN_JOB, requirementScope(user)] },
        },
      });
    });

    it('counts a candidate only when live, on an open job, in scope and not Joined or Dropped', async () => {
      const db = setup({ people: [person('A', null)] });
      const user = caller('TL', 'tl1');
      await run(db, user);
      const active = {
        AND: [
          LIVE_SUBMISSION,
          { requirement: { status: 'OPEN' } },
          // The totals scope, spelled out: a vendor's rows still count (T-2486a).
          { owner: { OR: [{ id: 'tl1' }, { reportsToId: 'tl1' }] } },
          { stage: { notIn: ['JOINED', 'DROPPED'] } },
        ],
      };
      expect(db.submission.groupBy).toHaveBeenCalledWith({
        by: ['ownerId'],
        where: { AND: [active, { ownerId: { in: ['A'] } }] },
        _count: { _all: true },
      });
      expect(db.submission.count).toHaveBeenCalledWith({
        where: { AND: [active, { owner: recruitersWhere(user, {}) }] },
      });
    });
  });

  describe('unassigned jobs', () => {
    it('is null for a Team Lead, who cannot have an unassigned job in scope', async () => {
      const db = setup();
      const body = await run(db, caller('TL'));
      expect(body.unassignedJobs).toBeNull();
      expect(db.requirement.count).not.toHaveBeenCalled();
    });

    it.each<Role>(['BOSS', 'MANAGER'])(
      'is counted for the %s over open jobs with no assignment',
      async (role) => {
        const db = setup({ unassigned: 3 });
        const user = caller(role, 'x1');
        const body = await run(db, user);
        expect(body.unassignedJobs).toBe(3);
        expect(db.requirement.count).toHaveBeenCalledWith({
          where: {
            AND: [
              { AND: [OPEN_JOB, requirementScope(user)] },
              { assignments: { none: {} } },
            ],
          },
        });
      },
    );
  });

  describe('over capacity', () => {
    it('checks only people above the lowest capacity and compares each with their own', async () => {
      const db = setup({
        lowest: 3,
        busy: [
          { userId: 'U1', _count: { _all: 4 } },
          { userId: 'U2', _count: { _all: 4 } },
        ],
        capacities: [
          { id: 'U1', jobCapacity: 3 },
          { id: 'U2', jobCapacity: null },
        ],
      });
      const body = await run(db, caller('BOSS'));
      // U1: 4 > 3 is over; U2 has no own capacity, uses the agency's 5: 4 is not over.
      expect(body.overCapacity).toBe(1);
      const busy = busyCall(db);
      expect(busy.having).toEqual({ userId: { _count: { gt: 3 } } });
      expect(db.user.findMany.mock.calls.at(-1)?.[0]).toEqual({
        where: { id: { in: ['U1', 'U2'] } },
        select: { id: true, jobCapacity: true },
      });
    });

    it('skips the capacity lookup when nobody is busy', async () => {
      const db = setup({ busy: [] });
      const body = await run(db, caller('BOSS'));
      expect(body.overCapacity).toBe(0);
      // only the page of people was read
      expect(db.user.findMany).toHaveBeenCalledTimes(1);
    });

    it('uses the agency capacity as the floor when every own capacity is null', async () => {
      const db = setup({ lowest: null });
      await run(db, caller('BOSS'), {}, PAGE, 7);
      const busy = busyCall(db);
      expect(busy.having).toEqual({ userId: { _count: { gt: 7 } } });
    });

    it('uses the agency capacity as the floor when it is below every own capacity', async () => {
      const db = setup({ lowest: 9 });
      await run(db, caller('BOSS'), {}, PAGE, 5);
      const busy = busyCall(db);
      expect(busy.having).toEqual({ userId: { _count: { gt: 5 } } });
    });

    it('counts a person with capacity 0 and one open job', async () => {
      const db = setup({
        lowest: 0,
        busy: [{ userId: 'U1', _count: { _all: 1 } }],
        capacities: [{ id: 'U1', jobCapacity: 0 }],
      });
      expect((await run(db, caller('BOSS'))).overCapacity).toBe(1);
    });

    it('reads the people, assignments and lowest capacity inside the same filter and scope', async () => {
      const db = setup({ busy: [{ userId: 'U1', _count: { _all: 9 } }] });
      const user = caller('MANAGER', 'm1');
      await run(db, user, { q: 'Deepa' });
      const where = recruitersWhere(user, { q: 'Deepa' });
      expect(db.user.aggregate).toHaveBeenCalledWith({
        where,
        _min: { jobCapacity: true },
      });
      const busy = busyCall(db);
      expect(busy.where).toEqual({
        user: where,
        requirement: { AND: [OPEN_JOB, requirementScope(user)] },
      });
    });
  });

  it('counts only the people asked for, still inside the recruiter filter and its scope (T-2508)', async () => {
    const db = setup();
    const user = caller('MANAGER', 'm1');
    await run(db, user, { userIds: ['U1', 'U2'] });
    const where = {
      AND: [recruitersWhere(user, {}), { id: { in: ['U1', 'U2'] } }],
    };
    expect(db.user.findMany.mock.calls[0][0].where).toEqual(where);
    expect(db.user.count).toHaveBeenCalledWith({ where });
  });

  it('searches the people by name through the recruiter filter', async () => {
    const db = setup();
    const user = caller('BOSS');
    await run(db, user, { q: 'Deepa' });
    expect(db.user.findMany.mock.calls[0][0].where).toMatchObject({
      AND: [
        expect.anything(),
        { role: 'RECRUITER', archivedAt: null },
        { name: { contains: 'Deepa', mode: 'insensitive' } },
      ],
    });
  });
});
