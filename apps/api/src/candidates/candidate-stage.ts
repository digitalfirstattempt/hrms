import type { SessionUser } from '../auth/dto/session-user.response.js';
import { submissionScope } from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { Prisma } from '../generated/prisma/client.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/**
 * Candidates with one live submission the caller can see that matches every given filter, so "Interview at
 * Deepa Foods" is one application (T-2048). `GET /candidates?stage=` and the dashboard's pipeline steps both
 * use it, so a step's count is the number of people its link lists (T-2507); a person with two submissions
 * at a stage is one person in both.
 */
export function hasSubmissionWhere(
  caller: Caller,
  match: Prisma.SubmissionWhereInput[],
): Prisma.CandidateWhereInput {
  return {
    submissions: {
      some: { AND: [submissionScope(caller), LIVE_SUBMISSION, ...match] },
    },
  };
}
