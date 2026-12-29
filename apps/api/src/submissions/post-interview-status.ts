import { ConflictException } from '@nestjs/common';
import {
  APPROVAL_POST_INTERVIEW_STATUSES,
  INTERVIEW_RESULTS,
  INTERVIEW_RESULT_LABEL,
  INTERVIEW_RESULT_POST_STATUS,
  POST_INTERVIEW_STATUS_LABEL,
  REJECTION_OVERTAKEN_STAGES,
  STEP_BACK_TO,
  completedRoundPostStatus,
  type InterviewResult,
  type PostInterviewStatus,
  type Stage,
  type SubmissionStatus,
  undoesOutcome,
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
 * two writes racing each other give 409. When the submission already has `to`, a typed reason in the note (`typedReason`)
 * other than the latest row's is logged too, from = to (T-2560, D-22560: round 2 Hold after round 1 Hold shows round 2's
 * reason); with none, or the same one, it returns false and writes nothing. Never touches the stage or the status within it.
 */
export async function setPostInterviewStatus(
  tx: Prisma.TransactionClient,
  change: {
    submissionId: string;
    /** Null clears it: undoing the one attended round (T-2509), or a move back with none (T-2547). */
    to: PostInterviewStatus | null;
    changedById: string;
    note: string | null;
  },
): Promise<boolean> {
  const { postInterviewStatus: from } = await tx.submission.findUniqueOrThrow({
    where: { id: change.submissionId },
    select: { postInterviewStatus: true },
  });
  if (from === change.to) {
    const reason = change.to === null ? null : typedReason(change.note);
    if (reason === null) return false;
    const latest = await tx.submissionPostInterviewChange.findFirst({
      where: { submissionId: change.submissionId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { note: true },
    });
    if (latest && typedReason(latest.note) === reason) return false;
  }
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

/**
 * The outcome-log note of an outcome a round set: the round, the outcome, then the reason typed with the result
 * (T-2509), which Lineups shows as the reason of the status.
 */
export function roundOutcomeNote(
  round: number,
  to: PostInterviewStatus,
  reason?: string | null,
): string {
  const text = reason?.trim();
  const base = `Round ${round}: ${POST_INTERVIEW_STATUS_LABEL[to]}.`;
  return text ? `${base} ${text}` : base;
}

/**
 * The reason a person typed in an outcome-log note (T-2560): the note without the round and outcome the code puts first
 * (`roundOutcomeNote`, or `Approved: Round N: <result>. ` of an approved request), or null when nothing else is there.
 */
export function typedReason(note: string | null): string | null {
  return (
    note?.replace(/^(Approved: )?Round \d+: [^.]*(\.\s*|$)/, '').trim() || null
  );
}

/**
 * Whether round `round` set the outcome of this log row (T-2509): the note is the machine's own, from
 * `roundOutcomeNote` or an approved result (`approvedOutcomeNote` over `resultMove`'s note). Anything else was set by a
 * person, or by another round. The log has no link to the round, so its note is read, as `vendorLineupMarks` does.
 */
export function outcomeSetByRound(
  round: number,
  change: { toStatus: PostInterviewStatus | null; note: string | null },
): boolean {
  const { toStatus, note } = change;
  if (toStatus === null || note === null) return false;
  return (
    note.startsWith(roundOutcomeNote(round, toStatus)) ||
    INTERVIEW_RESULTS.some((result) => {
      const approved = `Approved: Round ${round}: ${INTERVIEW_RESULT_LABEL[result]}`;
      return (
        INTERVIEW_RESULT_POST_STATUS[result] === toStatus &&
        (note === approved || note.startsWith(`${approved}. `))
      );
    })
  );
}

/**
 * The outcome a completed round stands for (T-2509): its result's, else the round done. A result whose stage-change
 * request was not approved never set its outcome (T-2479, D-22479), so it counts as the round done.
 */
async function outcomeOfRound(
  tx: Prisma.TransactionClient,
  submissionId: string,
  round: { round: number; result: InterviewResult | null },
): Promise<PostInterviewStatus> {
  const done = completedRoundPostStatus(round.round);
  if (!round.result) return done;
  const outcome = INTERVIEW_RESULT_POST_STATUS[round.result];
  const request = await tx.stageChangeRequest.findFirst({
    where: {
      submissionId,
      postInterviewStatus: outcome,
      statusChanges: {
        some: {
          fromStatus: null,
          note: { startsWith: `Round ${round.round}: ` },
        },
      },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { status: true },
  });
  return request && request.status !== 'APPROVED' ? done : outcome;
}

/**
 * Takes back the outcome of a round that is no longer Completed (T-2509, D-22509), in the caller's transaction and after
 * the round's own update, with its log row:
 * - no other round is completed: the outcome is cleared, whoever set it (T-2560, D-22560), since nobody attended and the
 *   row belongs on Interviews only. Not while the candidate stays at Selected or Joined;
 * - another round is completed: that round's outcome comes back, its reason too when the outcome is the same, but only when
 *   the outcome now shown is the one this round set: one a person set by hand since, or another round's, stays.
 */
export async function undoRoundOutcome(
  tx: Prisma.TransactionClient,
  undo: {
    submissionId: string;
    interviewId: string;
    round: number;
    /** What happened to the round, a sentence for the log ("Round 2 was set back to Scheduled."). */
    why: string;
    /** Where the update leaves the candidate: before Selected, no Selected or Rejected is restored (T-2547). */
    stageAfter: Stage;
    changedById: string;
  },
): Promise<void> {
  const left = await tx.interview.findFirst({
    where: {
      submissionId: undo.submissionId,
      status: 'COMPLETED',
      id: { not: undo.interviewId },
    },
    orderBy: [{ round: 'desc' }, { id: 'desc' }],
    select: { round: true, result: true },
  });
  if (!left) {
    if (undo.stageAfter === 'SELECTED' || undo.stageAfter === 'JOINED') return;
    await setPostInterviewStatus(tx, {
      submissionId: undo.submissionId,
      to: null,
      changedById: undo.changedById,
      note: undo.why,
    });
    return;
  }
  const latest = await tx.submissionPostInterviewChange.findFirst({
    where: { submissionId: undo.submissionId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { toStatus: true, note: true },
  });
  if (!latest || !outcomeSetByRound(undo.round, latest)) return;
  const said = await outcomeOfRound(tx, undo.submissionId, left);
  const to =
    isDecided(said) && STEP_BACK_TO.includes(undo.stageAfter)
      ? completedRoundPostStatus(left.round)
      : said;
  await setPostInterviewStatus(tx, {
    submissionId: undo.submissionId,
    to,
    changedById: undo.changedById,
    // The restored round is named first, so undoing that round later finds its own outcome.
    note: roundOutcomeNote(left.round, to, undo.why),
  });
}

/** Whether an outcome stands for a stage move (Selected, Rejected), so a move back takes it back (T-2547). */
function isDecided(outcome: PostInterviewStatus | null): boolean {
  return APPROVAL_POST_INTERVIEW_STATUSES.some((s) => s === outcome);
}

/** The outcome-log note of an outcome taken back by a move with no note of its own (T-2547). */
export const OUTCOME_TAKEN_BACK = 'The candidate was moved back.';

/**
 * Takes back an outcome of Selected or Rejected when a move leaves Selected, Joined or Dropped for a stage before Selected
 * (`undoesOutcome`, T-2547, D-22547), in the caller's transaction and after the move. What the rounds still say takes its
 * place, as after a completed round with no result: 1st or 2nd round done, else Interview done; none without an attended
 * round, except at Interview completed, which is Interview done (D-22521). A move with the status Hold is Shortlisted, as
 * a Hold result is. Any other outcome, set by hand, stays while a round is Completed or none was ever booked; with rounds
 * and nobody attended it is cleared too, as `undoRoundOutcome` does (T-2560, D-22560). Nothing is logged when it was taken
 * back already.
 */
export async function takeBackOutcome(
  tx: Prisma.TransactionClient,
  move: {
    submissionId: string;
    from: Stage;
    to: Stage;
    status: SubmissionStatus | null;
    changedById: string;
    note: string | null | undefined;
    /** An approved request that takes a result back (T-2560): Interview completed does not say the candidate attended. */
    resultTakenBack?: boolean;
  },
): Promise<void> {
  if (!undoesOutcome(move.from, move.to)) return;
  const { postInterviewStatus } = await tx.submission.findUniqueOrThrow({
    where: { id: move.submissionId },
    select: { postInterviewStatus: true },
  });
  if (postInterviewStatus === null) return;
  const attended = await tx.interview.findFirst({
    where: { submissionId: move.submissionId, status: 'COMPLETED' },
    orderBy: [{ round: 'desc' }, { id: 'desc' }],
    select: { round: true },
  });
  const nobodyAttended =
    !attended && (move.to !== 'INTERVIEW_COMPLETED' || move.resultTakenBack);
  if (!isDecided(postInterviewStatus)) {
    if (!nobodyAttended) return;
    const booked = await tx.interview.findFirst({
      where: { submissionId: move.submissionId },
      select: { id: true },
    });
    if (!booked) return;
  }
  const left = attended
    ? completedRoundPostStatus(attended.round)
    : 'INTERVIEW_DONE';
  const to = nobodyAttended
    ? null
    : move.status === 'SELECTED_HOLD'
      ? 'SHORTLISTED'
      : left;
  const why = move.note?.trim() || OUTCOME_TAKEN_BACK;
  await setPostInterviewStatus(tx, {
    submissionId: move.submissionId,
    to,
    changedById: move.changedById,
    // The round is named first, so setting that round back finds its own outcome (`outcomeSetByRound`).
    note: attended && to ? roundOutcomeNote(attended.round, to, why) : why,
  });
}

/**
 * Clears the outcome, whoever set it, of a candidate dropped as Not attended (T-2560, D-22560), in the caller's transaction
 * and after the rounds are written: a round stands and none is Completed, so the row belongs on Interviews only. With no
 * round that stands the outcome stays, since Interviews would not show the candidate either.
 */
export async function clearNotAttendedOutcome(
  tx: Prisma.TransactionClient,
  drop: { submissionId: string; changedById: string; note: string },
): Promise<void> {
  // Bounded: the rounds of one submission.
  const rounds = await tx.interview.findMany({
    where: { submissionId: drop.submissionId, status: { not: 'CANCELLED' } },
    select: { status: true },
  });
  if (rounds.length === 0 || rounds.some((r) => r.status === 'COMPLETED')) {
    return;
  }
  await setPostInterviewStatus(tx, { ...drop, to: null });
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

/** The note of a stage-log row as first written (staff may edit it, `editStageRemark`). */
const FIRST_NOTE_SELECT = {
  note: true,
  noteEdits: {
    select: { previousNote: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: 1,
  },
} satisfies Prisma.SubmissionStageChangeSelect;

/** Whether the vendor put the row forward itself: its first log row's note, as written, starts like `vendorSubmitNote`. */
function isVendorPutForward(first: {
  note: string | null;
  noteEdits: readonly { previousNote: string | null }[];
}): boolean {
  const [firstEdit] = first.noteEdits;
  const written = firstEdit ? firstEdit.previousNote : first.note;
  return written?.startsWith(VENDOR_SUBMIT_NOTE_PREFIX) ?? false;
}

/**
 * Which of these candidates their vendor put forward on a job that asked the agency's required-at-submission fields
 * (T-2561, D-22561): any submission, live or not, so an answer does not go away when the job closes. A job published to
 * every vendor asks none (D-945); one published only after the put-forward did ask. The ids must come from rows already
 * read in the caller's scope.
 */
export async function candidatesAskedRequiredFields(
  db: PrismaService,
  candidateIds: readonly string[],
): Promise<Set<string>> {
  const first = await db.submissionStageChange.findMany({
    where: {
      fromStage: null,
      submission: { candidateId: { in: [...candidateIds] } },
    },
    distinct: ['submissionId'],
    select: {
      ...FIRST_NOTE_SELECT,
      createdAt: true,
      submission: {
        select: {
          candidateId: true,
          requirement: {
            select: { publishedToVendors: true, publishedAt: true },
          },
        },
      },
    },
  });
  return new Set(
    first
      .filter((change) => {
        const { publishedToVendors, publishedAt } =
          change.submission.requirement;
        const asked =
          !publishedToVendors ||
          (publishedAt !== null && change.createdAt < publishedAt);
        return asked && isVendorPutForward(change);
      })
      .map((change) => change.submission.candidateId),
  );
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
      ...FIRST_NOTE_SELECT,
    },
  });
  for (const change of changes) {
    if (change.toStage === 'JOINED') joined.add(change.submissionId);
    if (change.fromStage === null && isVendorPutForward(change)) {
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
