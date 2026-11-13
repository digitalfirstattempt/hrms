import { NotFoundException } from '@nestjs/common';
import { vi } from 'vitest';
import { requirementScope, submissionScope } from '../common/data-scope.js';
import {
  comparableRecruiters,
  compareRecruiters,
  monthWindow,
} from './recruiter-comparison.js';
import { recruiterWorkload } from './recruiter-workload.js';
import { recruitersWhere } from './report-defs.js';
import type { Db } from './report-metrics.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const manager = {
  agencyId: AGENCY,
  id: 'mgr1',
  role: 'MANAGER' as const,
  reportsToId: null,
};
const tl = {
  agencyId: AGENCY,
  id: 'tl1',
  role: 'TL' as const,
  reportsToId: 'mgr1',
};
const d = (day: string) => new Date(`${day}T00:00:00Z`);

describe('monthWindow', () => {
  it('runs from the first to the last day of the month, leap year included', () => {
    expect(monthWindow('2026-10')).toEqual({ from: '2026-10-01', to: '2026-10-31' });
    expect(monthWindow('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(monthWindow('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
  });
});

describe('comparableRecruiters', () => {
  it('lists the recruiters of the Recruiter report by name with their team lead, null when they have none', async () => {
    const db = {
      user: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'u1', name: 'Deepa', reportsTo: { name: 'Meera' } },
          { id: 'u2', name: 'Zed', reportsTo: null },
        ]),
        count: vi.fn().mockResolvedValue(2),
      },
    };
    const out = await comparableRecruiters(
      db as unknown as Db,
      manager,
      { q: 'd' },
      { skip: 20, take: 10 },
    );
    expect(out).toEqual({
      items: [
        { id: 'u1', name: 'Deepa', teamLead: 'Meera' },
        { id: 'u2', name: 'Zed', teamLead: null },
      ],
      total: 2,
    });
    expect(db.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: recruitersWhere(manager, { q: 'd' }),
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: 20,
        take: 10,
      }),
    );
    expect(db.user.count).toHaveBeenCalledWith({
      where: recruitersWhere(manager, { q: 'd' }),
    });
  });
});

describe('compareRecruiters', () => {
  function build(people: object[], targets: object[] = []) {
    return {
      user: { findMany: vi.fn().mockResolvedValue(people) },
      performanceTarget: { findMany: vi.fn().mockResolvedValue(targets) },
      submission: { count: vi.fn().mockResolvedValue(10) },
      interview: { count: vi.fn().mockResolvedValue(4) },
      joining: { count: vi.fn().mockResolvedValue(2) },
    };
  }
  const person = (id: string, name: string, lead: string | null) => ({
    id,
    name,
    reportsTo: lead ? { name: lead } : null,
  });

  it('answers 404 for the whole request when one recruiter is outside the scope', async () => {
    const db = build([person('u1', 'Deepa', 'Meera')]);
    await expect(
      compareRecruiters(db as unknown as Db, manager, ['u1', 'u9'], '2026-10'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [recruitersWhere(manager, {}), { id: { in: ['u1', 'u9'] } }] },
      }),
    );
    expect(db.submission.count).not.toHaveBeenCalled();
  });

  it('puts the recruiters side by side in the order asked, with targets and percentages', async () => {
    const db = build(
      [person('u1', 'Deepa', 'Meera'), person('u2', 'Zed', null)],
      [{ userId: 'u2', submissionsTarget: 20, joiningsTarget: 4 }],
    );
    const rows = await compareRecruiters(
      db as unknown as Db,
      manager,
      ['u2', 'u1'],
      '2026-10',
    );
    expect(rows.map((r) => r.id)).toEqual(['u2', 'u1']);
    expect(rows[0]).toMatchObject({
      name: 'Zed',
      teamLead: null,
      submissions: 10,
      joinings: 2,
      successPercent: 20,
      submissionsTarget: 20,
      joiningsTarget: 4,
      submissionsTargetPercent: 50,
      joiningsTargetPercent: 50,
    });
    // no target set: zero targets and no percentage
    expect(rows[1]).toMatchObject({
      teamLead: 'Meera',
      submissionsTarget: 0,
      joiningsTarget: 0,
      submissionsTargetPercent: null,
      joiningsTargetPercent: null,
    });
    expect(db.performanceTarget.findMany).toHaveBeenCalledWith({
      where: { userId: { in: ['u2', 'u1'] }, month: d('2026-10-01') },
      select: { userId: true, submissionsTarget: true, joiningsTarget: true },
    });
  });

  it('counts each recruiter on their own slice over the month in India time', async () => {
    const db = build([person('u1', 'Deepa', null)]);
    await compareRecruiters(db as unknown as Db, manager, ['u1'], '2026-10');
    const where = (db.submission.count.mock.calls[0]![0] as { where: { AND: unknown[] } }).where;
    expect(where.AND[0]).toEqual(submissionScope(manager));
    expect(where.AND[1]).toEqual({
      AND: [expect.anything(), { ownerId: 'u1' }],
    });
    expect(where.AND[2]).toEqual({
      createdAt: {
        gte: new Date('2026-09-30T18:30:00Z'),
        lt: new Date('2026-10-31T18:30:00Z'),
      },
    });
  });

  it('shows no success percent for a recruiter with no submissions', async () => {
    const db = build([person('u1', 'Deepa', null)]);
    db.submission.count.mockResolvedValue(0);
    const rows = await compareRecruiters(db as unknown as Db, manager, ['u1'], '2026-10');
    expect(rows[0]?.successPercent).toBeNull();
  });
});

describe('recruiterWorkload', () => {
  function build(over: { jobs?: object[]; cands?: object[]; over?: object[]; unassigned?: number } = {}) {
    return {
      user: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'u1', name: 'Deepa', reportsTo: { name: 'Meera' } },
          { id: 'u2', name: 'Asha', reportsTo: null },
          { id: 'u3', name: 'Ravi', reportsTo: null },
        ]),
        count: vi.fn().mockResolvedValue(3),
      },
      requirementAssignment: {
        groupBy: vi
          .fn()
          .mockResolvedValueOnce(
            over.jobs ?? [
              { userId: 'u1', _count: { _all: 5 } },
              { userId: 'u2', _count: { _all: 7 } },
            ],
          )
          .mockResolvedValueOnce(over.over ?? [{ userId: 'u2' }]),
        count: vi.fn().mockResolvedValue(12),
      },
      submission: {
        groupBy: vi.fn().mockResolvedValue(over.cands ?? [{ ownerId: 'u1', _count: { _all: 9 } }]),
        count: vi.fn().mockResolvedValue(9),
      },
      requirement: { count: vi.fn().mockResolvedValue(over.unassigned ?? 2) },
    };
  }
  const page = { skip: 0, take: 20 };

  it('shows each person open jobs, active candidates, load against capacity and the level', async () => {
    const db = build();
    const out = await recruiterWorkload(db as unknown as Db, manager, {}, page);
    expect(out.capacity).toBe(5);
    expect(out.items).toEqual([
      { id: 'u1', name: 'Deepa', teamLead: 'Meera', openJobs: 5, activeCandidates: 9, loadPercent: 100, level: 'FULL' },
      { id: 'u2', name: 'Asha', teamLead: null, openJobs: 7, activeCandidates: 0, loadPercent: 140, level: 'OVER' },
      { id: 'u3', name: 'Ravi', teamLead: null, openJobs: 0, activeCandidates: 0, loadPercent: 0, level: 'AVAILABLE' },
    ]);
    expect(out).toMatchObject({
      total: 3,
      overCapacity: 1,
      openJobs: 12,
      activeCandidates: 9,
      unassignedJobs: 2,
    });
  });

  it('counts only open, unarchived jobs inside the caller scope and active live candidates', async () => {
    const db = build();
    await recruiterWorkload(db as unknown as Db, manager, { q: 'x' }, page);
    const jobsWhere = (db.requirementAssignment.groupBy.mock.calls[0]![0] as { where: object }).where;
    expect(jobsWhere).toEqual({
      userId: { in: ['u1', 'u2', 'u3'] },
      requirement: {
        AND: [{ status: 'OPEN', archivedAt: null }, requirementScope(manager)],
      },
    });
    const overArgs = db.requirementAssignment.groupBy.mock.calls[1]![0] as {
      having: unknown;
    };
    expect(overArgs.having).toEqual({ userId: { _count: { gt: 5 } } });
    const candWhere = (db.submission.groupBy.mock.calls[0]![0] as { where: { AND: unknown[] } }).where;
    expect(candWhere.AND[1]).toEqual({ ownerId: { in: ['u1', 'u2', 'u3'] } });
    const active = (candWhere.AND[0] as { AND: unknown[] }).AND;
    expect(active).toContainEqual({ stage: { notIn: ['JOINED', 'DROPPED'] } });
    expect(active).toContainEqual({ requirement: { status: 'OPEN' } });
    expect(active).toContainEqual(submissionScope(manager));
    expect(db.user.count).toHaveBeenCalledWith({
      where: recruitersWhere(manager, { q: 'x' }),
    });
  });

  it('counts jobs nobody is on for an Owner or Manager', async () => {
    const db = build();
    await recruiterWorkload(db as unknown as Db, manager, {}, page);
    expect(db.requirement.count).toHaveBeenCalledWith({
      where: {
        AND: [
          { AND: [{ status: 'OPEN', archivedAt: null }, requirementScope(manager)] },
          { assignments: { none: {} } },
        ],
      },
    });
  });

  it('has no unassigned count for a Team Lead, whose scope is the jobs their team is on', async () => {
    const db = build();
    const out = await recruiterWorkload(db as unknown as Db, tl, {}, page);
    expect(out.unassignedJobs).toBeNull();
    expect(db.requirement.count).not.toHaveBeenCalled();
  });

  it('shows an empty team with zero loads', async () => {
    const db = build({ jobs: [], cands: [], over: [], unassigned: 0 });
    db.user.findMany.mockResolvedValue([]);
    db.user.count.mockResolvedValue(0);
    db.requirementAssignment.count.mockResolvedValue(0);
    db.submission.count.mockResolvedValue(0);
    const out = await recruiterWorkload(db as unknown as Db, manager, {}, page);
    expect(out).toMatchObject({
      items: [],
      total: 0,
      overCapacity: 0,
      openJobs: 0,
      activeCandidates: 0,
      unassignedJobs: 0,
    });
  });
});
