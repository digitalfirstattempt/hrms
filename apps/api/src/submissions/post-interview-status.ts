import { ConflictException } from '@nestjs/common';
import {
  REJECTION_OVERTAKEN_STAGES,
  type PostInterviewStatus,
  type Stage,
} from '@fa/shared';
import { indiaDay } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/** The 409 when the post-interview status changed between the read and the write (T-2469). */
export const POST_INTERVIEW_CHANGED =
  'Someone else just changed this candidate. Refresh to see it.';

/**
 * The `postInterviewStatus` filter of Lineups, submissions and interviews (T-2507): the stored outcome, but a Rejected one
 * the candidate has moved past is left out, as the lists do not show it (`isRejectionOvertaken`).
 */
export function postInterviewStatusWhere(
  status: PostInterviewStatus,
): Prisma.SubmissionWhereInput {
  return status === 'REJECTED'
    ? {
        postInterviewStatus: status,
        stage: { notIn: [...REJECTION_OVERTAKEN_STAGES] },
      }
    : { postInterviewStatus: status };
}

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

/**
 * When each row last moved into its current stage (T-2496, D-22496): the latest stage change whose `toStage` is the
 * row's stage and whose `fromStage` is another stage (or none), so a status change within the stage does not move it.
 * The Lineups Date for a row with no outcome change, staff and vendor portal alike. One read over one page's rows,
 * already read in the caller's scope, one change per submission.
 */
export async function latestStageMoves(
  db: PrismaService,
  rows: readonly { id: string; stage: Stage }[],
): Promise<Map<string, Date>> {
  if (rows.length === 0) return new Map();
  const changes = await db.submissionStageChange.findMany({
    where: {
      OR: rows.map((row) => ({
        submissionId: row.id,
        toStage: row.stage,
        OR: [{ fromStage: null }, { fromStage: { not: row.stage } }],
      })),
    },
    distinct: ['submissionId'],
    orderBy: [{ submissionId: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
    select: { submissionId: true, createdAt: true },
  });
  return new Map(changes.map((c) => [c.submissionId, c.createdAt]));
}

/** How the first stage-log note of a row a vendor put forward itself starts; the vendor's name follows (D-22502). */
const VENDOR_SUBMIT_NOTE_PREFIX = 'Submitted by vendor ';

/** The first stage-log note of a vendor's own put-forward: `vendorLineupMarks` recognises the row by its start. */
export function vendorSubmitNote(vendorName: string): string {
  return `${VENDOR_SUBMIT_NOTE_PREFIX}${vendorName}.`;
}

/**
 * What the stage log says of each vendor Lineups row (T-2502, D-22502): `submitted`, the vendor put it forward itself
 * (the first log row's note starts with `VENDOR_SUBMIT_NOTE_PREFIX`; only the start, because vendors are renamed and a
 * reuse note may follow; the note as first written, because staff may edit it, `editStageRemark`), and `joined`, it reached Joined at some point. `joinings.droppedOn` is no test for the second:
 * it is set on every move to Dropped, from Selected too. One read over one page's rows, already read in the caller's
 * scope, at most two log rows each.
 */
export async function vendorLineupMarks(
  db: PrismaService,
  rows: readonly { id: string }[],
): Promise<{ submitted: Set<string>; joined: Set<string> }> {
  const submitted = new Set<string>();
  const joined = new Set<string>();
  if (rows.length === 0) return { submitted, joined };
  const changes = await db.submissionStageChange.findMany({
    where: {
      submissionId: { in: rows.map((row) => row.id) },
      OR: [{ fromStage: null }, { toStage: 'JOINED' }],
    },
    distinct: ['submissionId', 'toStage'],
    select: {
      submissionId: true,
      fromStage: true,
      toStage: true,
      note: true,
      noteEdits: {
        select: { previousNote: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 1,
      },
    },
  });
  for (const change of changes) {
    if (change.toStage === 'JOINED') joined.add(change.submissionId);
    if (change.fromStage !== null) continue;
    const [firstEdit] = change.noteEdits;
    const written = firstEdit ? firstEdit.previousNote : change.note;
    if (written?.startsWith(VENDOR_SUBMIT_NOTE_PREFIX)) {
      submitted.add(change.submissionId);
    }
  }
  return { submitted, joined };
}

/**
 * The Lineups Date of one row (D-22496 item 1): the India day of its latest outcome change, else of its latest move
 * into the current stage, else null. Not `updatedAt`: a remark edit moves that.
 */
export function lineupDateOf(
  outcomeAt: Date | undefined,
  movedAt: Date | undefined,
): string | null {
  const at = outcomeAt ?? movedAt;
  return at ? indiaDay(at) : null;
}
