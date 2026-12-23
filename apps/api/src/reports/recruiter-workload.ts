import { isTeamLead, jobCapacityOf, workloadLevel } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import {
  requirementScope,
  submissionTotalsScope,
} from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type {
  RecruiterWorkloadResponse,
  RecruiterWorkloadRow,
} from './dto/workload.response.js';
import { recruitersWhere } from './report-defs.js';
import { percentOf, type Caller, type Db } from './report-metrics.js';

type Body = Omit<
  RecruiterWorkloadResponse,
  'generatedAt' | 'page' | 'pageSize'
>;

/** An open job: open status and not archived. Assignments to anything else are not load. */
const OPEN_JOB: Prisma.RequirementWhereInput = {
  status: 'OPEN',
  archivedAt: null,
};

/** A candidate still moving: live, on an open job, and not yet Joined or Dropped. */
function activeSubmissions(user: Caller): Prisma.SubmissionWhereInput {
  return {
    AND: [
      LIVE_SUBMISSION,
      { requirement: { status: 'OPEN' } },
      submissionTotalsScope(user),
      { stage: { notIn: ['JOINED', 'DROPPED'] } },
    ],
  };
}

/** Open jobs in the caller's scope, as the requirement filter of an assignment. */
function openJobsOf(user: Caller): Prisma.RequirementWhereInput {
  return { AND: [OPEN_JOB, requirementScope(user)] };
}

/**
 * Who carries how much (T-844, F-111, D-157): for the recruiters the Recruiter report lists
 * (`recruitersWhere`), their open jobs and active candidates today, read-only. Both counts are
 * `AND`ed with the caller's scope, so a Manager sees a recruiter's load on their own clients only.
 * A page of people is counted with one `groupBy` per kind; the totals and the over-capacity count
 * cover every match. Each person is measured against their own capacity, or `agencyCapacity` when
 * they have none (T-2070, D-2300).
 */
export async function recruiterWorkload(
  db: Db,
  user: Caller,
  query: { q?: string; userIds?: string[] },
  page: { skip: number; take: number },
  agencyCapacity: number,
): Promise<Body> {
  const listed = recruitersWhere(user, query);
  const where: Prisma.UserWhereInput = query.userIds
    ? { AND: [listed, { id: { in: query.userIds } }] }
    : listed;
  const people = await db.user.findMany({
    where,
    select: {
      id: true,
      name: true,
      jobCapacity: true,
      reportsTo: { select: { name: true } },
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    ...page,
  });
  const ids = people.map((p) => p.id);
  const assigned = { requirement: openJobsOf(user) };
  const [jobs, candidates, total, overCapacity, openJobs, activeCandidates] =
    await Promise.all([
      db.requirementAssignment.groupBy({
        by: ['userId'],
        where: { userId: { in: ids }, ...assigned },
        _count: { _all: true },
      }),
      db.submission.groupBy({
        by: ['ownerId'],
        where: { AND: [activeSubmissions(user), { ownerId: { in: ids } }] },
        _count: { _all: true },
      }),
      db.user.count({ where }),
      overCapacityCount(db, where, assigned, agencyCapacity),
      db.requirementAssignment.count({ where: { user: where, ...assigned } }),
      db.submission.count({
        where: { AND: [activeSubmissions(user), { owner: where }] },
      }),
    ]);
  const jobsOf = new Map(jobs.map((r) => [r.userId, r._count._all]));
  const activeOf = new Map(candidates.map((r) => [r.ownerId, r._count._all]));
  // A Team Lead's `requirementScope` is the jobs their team is on, so none of them can be unassigned.
  const unassignedJobs = isTeamLead(user.role)
    ? null
    : await db.requirement.count({
        where: { AND: [openJobsOf(user), { assignments: { none: {} } }] },
      });
  const items = people.map((person): RecruiterWorkloadRow => {
    const open = jobsOf.get(person.id) ?? 0;
    const capacity = jobCapacityOf(person.jobCapacity, agencyCapacity);
    return {
      id: person.id,
      name: person.name,
      teamLead: person.reportsTo?.name ?? null,
      openJobs: open,
      activeCandidates: activeOf.get(person.id) ?? 0,
      capacity,
      ownCapacity: person.jobCapacity,
      loadPercent: percentOf(open, capacity) ?? 0,
      level: workloadLevel(open, capacity),
    };
  });
  return {
    capacity: agencyCapacity,
    items,
    total,
    overCapacity,
    openJobs,
    activeCandidates,
    unassignedJobs,
  };
}

/**
 * How many of the matching people are over their own capacity. Only people with more open jobs than the
 * lowest capacity in play can be over, so one `groupBy` keeps those (at most one row per person) and their
 * capacities are compared one by one.
 */
async function overCapacityCount(
  db: Db,
  where: Prisma.UserWhereInput,
  assigned: Prisma.RequirementAssignmentWhereInput,
  agencyCapacity: number,
): Promise<number> {
  const lowest = await db.user.aggregate({
    where,
    _min: { jobCapacity: true },
  });
  const floor = Math.min(
    agencyCapacity,
    lowest._min.jobCapacity ?? agencyCapacity,
  );
  const busy = await db.requirementAssignment.groupBy({
    by: ['userId'],
    where: { user: where, ...assigned },
    having: { userId: { _count: { gt: floor } } },
    _count: { _all: true },
  });
  if (busy.length === 0) return 0;
  const capacities = await db.user.findMany({
    where: { id: { in: busy.map((row) => row.userId) } },
    select: { id: true, jobCapacity: true },
  });
  const own = new Map(capacities.map((u) => [u.id, u.jobCapacity]));
  return busy.filter(
    (row) =>
      row._count._all >
      jobCapacityOf(own.get(row.userId) ?? null, agencyCapacity),
  ).length;
}
