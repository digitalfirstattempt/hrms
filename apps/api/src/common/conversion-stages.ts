import type { Stage } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * The conversion steps of a pipeline funnel (D-049, T-2047, D-2112), shared by vendor performance and the dashboard's
 * recruiter conversion card (T-2152), so a vendor-wise and a recruiter-wise "shortlisted" mean the same thing.
 */

/** Stages that count as shortlisted: the client picked the CV for an interview, or went beyond. */
export const SHORTLISTED_STAGES: readonly Stage[] = [
  'INTERVIEW_SCHEDULED',
  'INTERVIEW_COMPLETED',
  'SELECTED',
  'JOINED',
];

/** Stages that count as selected (T-2047): the client selected the candidate, or they joined. */
export const SELECTED_STAGES: readonly Stage[] = ['SELECTED', 'JOINED'];

/** The stage that counts as placed. */
export const PLACED_STAGE: Stage = 'JOINED';

/**
 * A submission that reached one of `stages`: it is at one now, or its stage log moved it to one, so a candidate who
 * dropped out after a shortlist still counts as shortlisted. The Prisma twin of the vendor performance SQL. Compose it
 * with `AND` next to the caller's `submissionScope`.
 */
export function reachedStage(
  stages: readonly Stage[],
): Prisma.SubmissionWhereInput {
  return {
    OR: [
      { stage: { in: [...stages] } },
      { stageChanges: { some: { toStage: { in: [...stages] } } } },
    ],
  };
}
