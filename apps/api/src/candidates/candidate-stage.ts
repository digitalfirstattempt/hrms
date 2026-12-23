import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * Candidates with one live submission in `scope` that matches every given filter, so "Interview at
 * Deepa Foods" is one application (T-2048). `GET /candidates?stage=` and the dashboard's pipeline steps both
 * use it, so a step counts people as its link lists them (T-2507): a person with two submissions at a stage is one
 * person in both. The list passes `submissionScope`, the step `submissionTotalsScope` (T-2486a, D-22486a).
 */
export function hasSubmissionWhere(
  scope: Prisma.SubmissionWhereInput,
  match: Prisma.SubmissionWhereInput[],
): Prisma.CandidateWhereInput {
  return {
    submissions: {
      some: { AND: [scope, LIVE_SUBMISSION, ...match] },
    },
  };
}
