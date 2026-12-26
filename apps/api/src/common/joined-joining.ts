import type { Prisma } from '../generated/prisma/client.js';
import { LIVE_SUBMISSION } from './live-submission.js';

/**
 * The submissions that count as a joining (T-432, D-095): live (D-032) and at stage Joined now.
 * Use it as a `Submission` filter (`AND` it with the caller's scope, never inside `OR`).
 */
export const JOINED_SUBMISSION: Prisma.SubmissionWhereInput = {
  AND: [LIVE_SUBMISSION, { stage: 'JOINED' }],
};

/**
 * The submissions whose candidate did join (T-2508, D-22508a): a move to Joined is in the stage log, whatever the stage
 * now, so a person who joined, was moved back and then dropped still counts. A planned joining date is not a joining.
 * The SQL twin is `EVER_JOINED_SQL` (`invoices/billable-page.ts`).
 */
export const EVER_JOINED_SUBMISSION = {
  stageChanges: { some: { toStage: 'JOINED' } },
} satisfies Prisma.SubmissionWhereInput;

/** `EVER_JOINED_SUBMISSION` of one submission, as a Prisma select of its `_count`: above 0 = the candidate did join (T-2541). */
export const JOINED_MOVES = {
  select: { stageChanges: { where: { toStage: 'JOINED' } } },
} satisfies Prisma.SubmissionCountOutputTypeDefaultArgs;

/** Whether the candidate of this submission did join (`EVER_JOINED_SUBMISSION`), read in the caller's transaction (T-2549). */
export async function everJoined(
  tx: Pick<Prisma.TransactionClient, 'submissionStageChange'>,
  submissionId: string,
): Promise<boolean> {
  const joined = await tx.submissionStageChange.findFirst({
    where: { submissionId, toStage: 'JOINED' },
    select: { id: true },
  });
  return joined !== null;
}

/**
 * The one definition of a joining that counts (T-432, D-095): a `joinings` row whose submission is
 * live and at Joined now. Which month it falls in is the row's `joiningDate`, in the India
 * calendar. A scheduled joining, a candidate moved back out of Joined and a dropped one do not
 * count. Performance, Reports and the dashboard all filter with it; none reads the stage log.
 * Compose it with `AND` next to the caller's `joiningScope`.
 */
export const JOINED_JOINING: Prisma.JoiningWhereInput = {
  submission: JOINED_SUBMISSION,
};
