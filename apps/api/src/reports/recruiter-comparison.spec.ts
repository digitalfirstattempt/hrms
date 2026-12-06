import { NotFoundException } from '@nestjs/common';
import type { Role } from '@fa/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toDbDate } from '../common/date-only.js';
import {
  compareRecruiters,
  comparableRecruiters,
  monthWindow,
} from './recruiter-comparison.js';
import { recruitersWhere } from './report-defs.js';
import { pipelineMetrics, type Caller, type Db } from './report-metrics.js';

vi.mock('./report-metrics.js', async (importActual) => ({
  ...(await importActual<typeof import('./report-metrics.js')>()),
  pipelineMetrics: vi.fn(),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const caller = (role: Role, id = 'u1'): Caller => ({
  agencyId: AGENCY,
  id,
  role,
  reportsToId: null,
});
const metricsMock = vi.mocked(pipelineMetrics);

type Target = {
  userId: string;
  submissionsTarget: number;
  joiningsTarget: number;
};
function setup(
  people: { id: string; name: string; reportsTo: { name: string } | null }[],
  targets: Target[] = [],
  total = people.length,
) {
  const db = {
    user: {
      findMany: vi.fn().mockResolvedValue(people),
      count: vi.fn().mockResolvedValue(total),
    },
    performanceTarget: { findMany: vi.fn().mockResolvedValue(targets) },
  };
  return db;
}
const asDb = (db: ReturnType<typeof setup>) => db as unknown as Db;
const man = (id: string, reportsTo: string | null = null) => ({
  id,
  name: `Deepa ${id}`,
  reportsTo: reportsTo ? { name: reportsTo } : null,
});

beforeEach(() => {
  metricsMock.mockReset();
  metricsMock.mockResolvedValue({
    submissions: 0,
    interviews: 0,
    selections: 0,
    joinings: 0,
  });
});

describe('monthWindow', () => {
  it('covers the whole month, leap years and the year end', () => {
    expect(monthWindow('2026-02')).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    });
    expect(monthWindow('2028-02')).toEqual({
      from: '2028-02-01',
      to: '2028-02-29',
    });
    expect(monthWindow('2026-12')).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(monthWindow('2026-04').to).toBe('2026-04-30');
  });
});

describe('comparableRecruiters', () => {
  it('sorts by name then id, pages, and counts with the same where', async () => {
    const db = setup([man('A', 'Deepa TL'), man('B')], [], 12);
    const user = caller('MANAGER', 'm1');
    const out = await comparableRecruiters(
      asDb(db),
      user,
      { q: 'Deepa' },
      { skip: 10, take: 10 },
    );
    const where = recruitersWhere(user, { q: 'Deepa' });
    expect(db.user.findMany).toHaveBeenCalledWith({
      where,
      select: { id: true, name: true, reportsTo: { select: { name: true } } },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      skip: 10,
      take: 10,
    });
    expect(db.user.count).toHaveBeenCalledWith({ where });
    expect(out).toEqual({
      items: [
        { id: 'A', name: 'Deepa A', teamLead: 'Deepa TL' },
        { id: 'B', name: 'Deepa B', teamLead: null },
      ],
      total: 12,
    });
  });

  it('answers an empty page past the end', async () => {
    const db = setup([], [], 3);
    const out = await comparableRecruiters(
      asDb(db),
      caller('BOSS'),
      {},
      { skip: 100, take: 10 },
    );
    expect(out).toEqual({ items: [], total: 3 });
  });
});

describe('compareRecruiters', () => {
  it('is a 404 for the whole request when one recruiter is outside the scope or missing', async () => {
    const db = setup([man('A')]);
    const run = compareRecruiters(
      asDb(db),
      caller('MANAGER', 'm1'),
      ['A', 'B'],
      '2026-10',
    );
    await expect(run).rejects.toThrow(NotFoundException);
    await expect(run).rejects.toThrow('One of these recruiters was not found.');
    expect(metricsMock).not.toHaveBeenCalled();
    expect(db.performanceTarget.findMany).not.toHaveBeenCalled();
  });

  it('finds people inside the recruiter scope and the requested ids', async () => {
    const db = setup([man('A'), man('B')]);
    const user = caller('TL', 'tl1');
    await compareRecruiters(asDb(db), user, ['A', 'B'], '2026-10');
    expect(db.user.findMany).toHaveBeenCalledWith({
      where: {
        AND: [recruitersWhere(user, {}), { id: { in: ['A', 'B'] } }],
      },
      select: { id: true, name: true, reportsTo: { select: { name: true } } },
    });
  });

  it('returns rows in the requested column order, not the database order', async () => {
    const db = setup([man('A'), man('B')]);
    const rows = await compareRecruiters(
      asDb(db),
      caller('BOSS'),
      ['B', 'A'],
      '2026-10',
    );
    expect(rows.map((r) => r.id)).toEqual(['B', 'A']);
  });

  it('counts each person over the month with their own slice', async () => {
    const db = setup([man('A'), man('B')]);
    const user = caller('BOSS');
    await compareRecruiters(asDb(db), user, ['A', 'B'], '2026-10');
    expect(metricsMock).toHaveBeenCalledTimes(2);
    for (const id of ['A', 'B']) {
      expect(metricsMock).toHaveBeenCalledWith(
        db,
        user,
        { from: '2026-10-01', to: '2026-10-31' },
        { ownerId: id },
      );
    }
  });

  it('reads the targets of the first of the month for the asked people', async () => {
    const db = setup([man('A')]);
    await compareRecruiters(asDb(db), caller('BOSS'), ['A'], '2026-10');
    expect(db.performanceTarget.findMany).toHaveBeenCalledWith({
      where: { userId: { in: ['A'] }, month: toDbDate('2026-10-01') },
      select: { userId: true, submissionsTarget: true, joiningsTarget: true },
    });
  });

  it('gives zero targets and null percents when a person has no target row', async () => {
    const db = setup(
      [man('A', 'Deepa TL'), man('B')],
      [{ userId: 'A', submissionsTarget: 20, joiningsTarget: 0 }],
    );
    metricsMock.mockImplementation((_db, _user, _range, where) =>
      Promise.resolve({
        submissions: (where as { ownerId: string }).ownerId === 'A' ? 5 : 8,
        interviews: 4,
        selections: 3,
        joinings: (where as { ownerId: string }).ownerId === 'A' ? 1 : 2,
      }),
    );
    const rows = await compareRecruiters(
      asDb(db),
      caller('BOSS'),
      ['A', 'B'],
      '2026-10',
    );
    expect(rows[0]).toEqual({
      id: 'A',
      name: 'Deepa A',
      teamLead: 'Deepa TL',
      submissions: 5,
      interviews: 4,
      selections: 3,
      joinings: 1,
      successPercent: 20,
      submissionsTarget: 20,
      joiningsTarget: 0,
      submissionsTargetPercent: 25,
      joiningsTargetPercent: null,
    });
    expect(rows[1]).toMatchObject({
      teamLead: null,
      submissions: 8,
      joinings: 2,
      successPercent: 25,
      submissionsTarget: 0,
      joiningsTarget: 0,
      submissionsTargetPercent: null,
      joiningsTargetPercent: null,
    });
  });

  it('lets the target percent pass 100 and gives a null success rate with no submissions', async () => {
    const db = setup(
      [man('A')],
      [{ userId: 'A', submissionsTarget: 4, joiningsTarget: 1 }],
    );
    metricsMock.mockResolvedValue({
      submissions: 6,
      interviews: 0,
      selections: 0,
      joinings: 0,
    });
    const [row] = await compareRecruiters(
      asDb(db),
      caller('BOSS'),
      ['A'],
      '2026-10',
    );
    expect(row.submissionsTargetPercent).toBe(150);
    expect(row.joiningsTargetPercent).toBe(0);
    metricsMock.mockResolvedValue({
      submissions: 0,
      interviews: 0,
      selections: 0,
      joinings: 0,
    });
    const [none] = await compareRecruiters(
      asDb(db),
      caller('BOSS'),
      ['A'],
      '2026-10',
    );
    expect(none.successPercent).toBeNull();
  });
});
