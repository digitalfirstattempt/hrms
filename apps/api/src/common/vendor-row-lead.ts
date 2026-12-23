import type { Prisma } from '../generated/prisma/client.js';

/**
 * A job without an active temporary cover by this person (T-2486a, D-22486a). A cover that starts gives the covering
 * person a real `requirement_assignments` row (`RequirementCoversService.start`), so the assignment alone does not say
 * who was put on the job.
 */
export function notCovering(userId: string): Prisma.RequirementWhereInput {
  return { covers: { none: { status: 'ACTIVE', toUserId: userId } } };
}

/** Jobs this person was put on themselves, a temporary cover left out: the people who see its vendor candidates. */
export function putOnJob(userId: string): Prisma.RequirementWhereInput {
  return { assignments: { some: { userId } }, ...notCovering(userId) };
}

/** The people on a job with its active covers, as `jobTeamOf` reads them. */
export const JOB_TEAM_SELECT = {
  assignments: { select: { userId: true } },
  covers: { where: { status: 'ACTIVE' }, select: { toUserId: true } },
} satisfies Prisma.RequirementSelect;

/** The people put on a job read with `JOB_TEAM_SELECT`: `putOnJob` for rows already read. */
export function jobTeamOf(
  job: Prisma.RequirementGetPayload<{ select: typeof JOB_TEAM_SELECT }>,
): { userId: string }[] {
  const covering = new Set(job.covers.map((cover) => cover.toUserId));
  return job.assignments.filter((person) => !covering.has(person.userId));
}

/**
 * Whether a placement is hidden from the Team Lead above its recruiter (T-2486a, D-22486a): a vendor's candidate reaches
 * a Team Lead only when they are put on the job, so a notice or mail that names the candidate skips anyone else. It is
 * `submissionScope`'s vendor rule for one person already read. False for a staff candidate and for any other role; the
 * client's onboarding owner is told by their own rule, and a row's own recruiter always is.
 */
export function hiddenFromLead(
  lead: { id: string; role: string },
  row: { vendorId: string | null; jobTeam: readonly { userId: string }[] },
): boolean {
  if (lead.role !== 'TL' || !row.vendorId) return false;
  return !row.jobTeam.some((person) => person.userId === lead.id);
}
