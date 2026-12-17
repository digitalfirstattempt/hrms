import { ConflictException } from '@nestjs/common';
import type { PostInterviewStatus } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';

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

/** The latest post-interview change of one submission: its note and when it was made (T-2496). */
export type LatestPostInterviewChange = { note: string | null; at: Date };

/**
 * The latest post-interview change of each submission (T-2469, Book1 "Reason of status"; T-2496 adds when): the reason
 * given with the outcome now shown, by hand or from a round, and the time of that change (the Lineups Date column,
 * D-22496). Reads only the rows that have an outcome (a submission with none has no change row), from one page's
 * submissions already read in scope, so it is bounded by the page size. A submission without an outcome is missing
 * from the map.
 */
export async function latestPostInterviewChanges(
  db: PrismaService,
  rows: { id: string; postInterviewStatus: PostInterviewStatus | null }[],
): Promise<Map<string, LatestPostInterviewChange>> {
  const ids = rows
    .filter((row) => row.postInterviewStatus !== null)
    .map((row) => row.id);
  if (ids.length === 0) return new Map();
  const changes = await db.submissionPostInterviewChange.findMany({
    where: { submissionId: { in: ids } },
    distinct: ['submissionId'],
    orderBy: [{ submissionId: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
    select: { submissionId: true, note: true, createdAt: true },
  });
  return new Map(
    changes.map((c) => [c.submissionId, { note: c.note, at: c.createdAt }]),
  );
}

/** The note of the latest post-interview change of each submission (T-2469), over `latestPostInterviewChanges`. */
export async function latestPostInterviewNotes(
  db: PrismaService,
  rows: { id: string; postInterviewStatus: PostInterviewStatus | null }[],
): Promise<Map<string, string | null>> {
  const latest = await latestPostInterviewChanges(db, rows);
  return new Map([...latest].map(([id, change]) => [id, change.note]));
}
