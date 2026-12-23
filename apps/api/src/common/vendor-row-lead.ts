import type { Prisma } from '../generated/prisma/client.js';

/** The people put on a job (`requirement_assignments`; a cover does not count), as `hiddenFromLead` reads them. */
export const JOB_TEAM_SELECT = {
  assignments: { select: { userId: true } },
} satisfies Prisma.RequirementSelect;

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
