import { RECRUITER_JOB_CAPACITY, isTeamLead, workloadLevel } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import { requirementScope, submissionScope } from '../common/data-scope.js';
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
      submissionScope(user),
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
 * cover every match.
 */
export async function recruiterWorkload(
  db: Db,
  user: Caller,
  query: { q?: string },
  page: { skip: number; take: number },
): Promise<Body> {
  const where = recruitersWhere(user, query);
  const people = await db.user.findMany({
    where,
    select: { id: true, name: true, reportsTo: { select: { name: true } } },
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
      db.requirementAssignment
        .groupBy({
          by: ['userId'],
          where: { user: where, ...assigned },
          having: { userId: { _count: { gt: RECRUITER_JOB_CAPACITY } } },
        })
        .then((rows) => rows.length),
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
    return {
      id: person.id,
      name: person.name,
      teamLead: person.reportsTo?.name ?? null,
      openJobs: open,
      activeCandidates: activeOf.get(person.id) ?? 0,
      loadPercent: percentOf(open, RECRUITER_JOB_CAPACITY) ?? 0,
      level: workloadLevel(open),
    };
  });
  return {
    capacity: RECRUITER_JOB_CAPACITY,
    items,
    total,
    overCapacity,
    openJobs,
    activeCandidates,
    unassignedJobs,
  };
}
