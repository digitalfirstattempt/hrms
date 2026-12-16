import { ConflictException } from '@nestjs/common';
import type { PostInterviewStatus } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';

/** The 409 when the post-interview status changed between the read and the write (T-2469). */
export const POST_INTERVIEW_CHANGED =
  'Someone else just changed this candidate. Refresh to see it.';

/**
 * The one writer of `submissions.postInterviewStatus` (T-2469, D-22469), inside the caller's transaction: sets `to`
 * and logs a `submission_post_interview_changes` row with from, to, who and the note. Guarded on the value it read, so
 * two writes racing each other give 409. Returns false and writes nothing when the submission already has `to`. Never
 * touches the stage or the status within it.
 */
export async function setPostInterviewStatus(
  tx: Prisma.TransactionClient,
  change: {
    submissionId: string;
    to: PostInterviewStatus;
    changedById: string;
    note: string | null;
  },
): Promise<boolean> {
  const { postInterviewStatus: from } = await tx.submission.findUniqueOrThrow({
    where: { id: change.submissionId },
    select: { postInterviewStatus: true },
  });
  if (from === change.to) return false;
  const { count } = await tx.submission.updateMany({
    where: { id: change.submissionId, postInterviewStatus: from },
    data: { postInterviewStatus: change.to },
  });
  if (count === 0) throw new ConflictException(POST_INTERVIEW_CHANGED);
  await tx.submissionPostInterviewChange.create({
    data: {
      submissionId: change.submissionId,
      fromStatus: from,
      toStatus: change.to,
      changedById: change.changedById,
      note: change.note,
    },
  });
  return true;
}
