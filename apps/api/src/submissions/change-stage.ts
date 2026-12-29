import { BadRequestException } from '@nestjs/common';
import {
  APPROVAL_STAGES,
  INTERVIEW_ROUND_REQUIRED,
  INTERVIEW_ROUND_REQUIRED_MESSAGE,
  INTERVIEW_STATUS_TRIGGER,
  isOwner,
  undoesOutcome,
  SUBMISSION_STATUS_LABEL,
  SUBMISSION_STATUS_STAGE,
  moveMustBookRound,
  type Role,
  type Stage,
  type SubmissionStatus,
} from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import {
  lapseIncentives,
  restoreLeftIncentives,
} from '../incentives/incentive-sync.js';
import {
  restoreLeftPayout,
  syncVendorPayout,
} from '../vendor-payouts/payout-sync.js';
import { snapshotRate } from '../invoices/rate-snapshot.js';
import { applyFilledRule } from '../requirements/filled-rule.js';
import { notifyStageMoved } from './activity-notices.js';
import { notifyJoined } from './joined-notice.js';
import { onDropAfterJoining } from '../replacement-cases/drop-after-joining.js';
import { loadStageNames } from '../pipeline-config/pipeline-rules.js';
import { moveStage } from './stage-move.js';
import {
  CANCELLED_BY_DROP,
  cancelComingRounds,
} from '../interviews/cancel-coming-rounds.js';
import { ONBOARDING_CLIENT, approvalFor } from '../clients/onboarding-owner.js';
import { lockDropCases } from '../common/seat-chain.js';
import { everJoined, JOINED_MOVES } from '../common/joined-joining.js';
import { indiaDay } from '../common/date-only.js';
import {
  DROP_DATE_IN_FUTURE,
  DROP_DATE_NOT_DROPPED,
  INTERVIEW_DETAILS_NOT_ALLOWED,
  INTERVIEW_TIME_NOT_ALLOWED,
  INTERVIEW_TIME_REQUIRED,
  NO_JOINING_DATE,
  NO_REJECTION_REASON,
  notJoiningConfirmer,
  notOutcomeDecider,
  notStageDecider,
  statusNotInStage,
} from './submission-messages.js';

type StageChange = Parameters<typeof moveStage>[1];

/** A move to Joined needs the joining row first (T-432, D-095: a joining counts on its date). Any other stage passes. */
export async function assertJoiningSet(
  db: Prisma.TransactionClient,
  submissionId: string,
  to: Stage,
): Promise<void> {
  if (to !== 'JOINED') return;
  const joining = await db.joining.findUnique({
    where: { submissionId },
    select: { id: true },
  });
  if (!joining) throw new BadRequestException(NO_JOINING_DATE);
}

/**
 * 403 unless the caller may make this move themselves (`approvalFor`, T-2516); everyone else sends a stage-change request.
 * - Joined: the Owner and the client's effective onboarding owner (T-2363, D-22363: `NOT_JOINING_CONFIRMER`).
 * - Dropped back to Joined for a candidate who had joined (T-2541, D-22541), and Not joined (Dropped with a joining, from any stage but Joined and Dropped): the Owner, the client's Manager and its
 *   onboarding owner (T-2240, D-22240: `NOT_OUTCOME_DECIDER`).
 * - Any other Selected or Dropped: the Owner and the client's Manager (D-22516: `NOT_STAGE_DECIDER`).
 * - Back to a stage before Selected, from Selected or Joined (T-2526, D-22523) or from Dropped for a candidate who had
 *   joined (T-2547, D-22547): the same two (`NOT_STAGE_DECIDER`).
 * Any other move passes; one that is neither to an outcome nor back from one reads nothing.
 */
export async function assertOutcomeDecider(
  db: Pick<Prisma.TransactionClient, 'submission' | 'pipelineStageRule'>,
  caller: { id: string; role: Role; agencyId: string },
  move: { submissionId: string; from: Stage; to: Stage },
): Promise<void> {
  if (
    isOwner(caller.role) ||
    move.from === move.to ||
    (!(APPROVAL_STAGES as readonly Stage[]).includes(move.to) &&
      !undoesOutcome(move.from, move.to))
  ) {
    return;
  }
  const submission = await db.submission.findUnique({
    where: { id: move.submissionId },
    select: {
      joining: { select: { id: true } },
      requirement: { select: { client: { select: ONBOARDING_CLIENT } } },
      _count: JOINED_MOVES,
    },
  });
  // The caller read the submission in scope already; a missing one is refused like a stranger's.
  const asks = submission
    ? approvalFor(caller, submission.requirement.client, {
        from: move.from,
        to: move.to,
        hasJoining: submission.joining !== null,
        hasJoined: submission._count.stageChanges > 0,
      })
    : move.to === 'JOINED'
      ? 'ONBOARDING_OWNER'
      : 'CLIENT_MANAGER';
  switch (asks) {
    case null:
      return;
    case 'ONBOARDING_OWNER':
      throw notJoiningConfirmer();
    case 'JOINING_DECIDERS':
      throw notOutcomeDecider(move.to === 'JOINED');
    case 'CLIENT_MANAGER': {
      const nameOf = await loadStageNames(db, caller.agencyId);
      throw notStageDecider(nameOf(move.to), undoesOutcome(move.from, move.to));
    }
  }
}

/**
 * A status goes only with the stage it belongs to (T-1904, D-2280), and the interview time goes exactly with
 * Proceed for interview (T-2058, D-2281), with its place and interviewer (T-2128, D-2372). All are 400. `db` and
 * `agencyId` give the refusal the agency's name of the stage (T-2508); a move that fits reads nothing.
 */
export async function assertStatusFits(
  db: Pick<Prisma.TransactionClient, 'pipelineStageRule'>,
  agencyId: string,
  to: Stage,
  status: SubmissionStatus | null | undefined,
  interviewAt?: string,
  interviewDetails = false,
): Promise<void> {
  if (status && SUBMISSION_STATUS_STAGE[status] !== to) {
    const nameOf = await loadStageNames(db, agencyId);
    throw new BadRequestException(
      statusNotInStage(SUBMISSION_STATUS_LABEL[status], nameOf(to)),
    );
  }
  const books = status === INTERVIEW_STATUS_TRIGGER;
  if (books && !interviewAt) {
    throw new BadRequestException(INTERVIEW_TIME_REQUIRED);
  }
  if (!books && interviewAt) {
    throw new BadRequestException(INTERVIEW_TIME_NOT_ALLOWED);
  }
  if (!books && interviewDetails) {
    throw new BadRequestException(INTERVIEW_DETAILS_NOT_ALLOWED);
  }
}

/**
 * 400 `INTERVIEW_ROUND_REQUIRED` for a move into Interview scheduled from another stage that books no round while the
 * candidate has none that stands (T-2509, D-22509): the stage would otherwise show an interview nobody booked, and skip
 * the client form the booking asks for. `books` = the move itself books the round (Proceed for interview).
 */
export function assertRoundBehindMove(move: {
  from: Stage;
  to: Stage;
  books: boolean;
  hasInterviewRound: boolean;
}): void {
  if (
    move.books ||
    !moveMustBookRound(move.from, move.to, move.hasInterviewRound)
  ) {
    return;
  }
  throw new BadRequestException({
    statusCode: 400,
    message: INTERVIEW_ROUND_REQUIRED_MESSAGE,
    error: 'Bad Request',
    code: INTERVIEW_ROUND_REQUIRED,
  });
}

/** A drop date goes only with a move to Dropped and is never in the future (T-2061, D-2190). */
export function assertDroppedOn(
  to: Stage,
  droppedOn: string | undefined,
  now: Date = new Date(),
): void {
  if (droppedOn === undefined) return;
  if (to !== 'DROPPED') throw new BadRequestException(DROP_DATE_NOT_DROPPED);
  if (droppedOn > indiaDay(now)) {
    throw new BadRequestException(DROP_DATE_IN_FUTURE);
  }
}

/** A rejection reason goes only with a move to Dropped and must be one of the active catalog (T-882, F-149). */
export async function assertRejectionReason(
  db: Prisma.TransactionClient,
  agencyId: string,
  to: Stage,
  reasonId: string | null | undefined,
): Promise<void> {
  if (!reasonId) return;
  const reason =
    to === 'DROPPED'
      ? await db.rejectionReason.findFirst({
          where: { id: reasonId, agencyId, archivedAt: null },
          select: { id: true },
        })
      : null;
  if (!reason) throw new BadRequestException(NO_REJECTION_REASON);
}

/**
 * A person-made stage change with every consequence, in the caller's transaction: the guarded move
 * and its log row (`moveStage`), then the vendor payout a move to or from Joined raises or cancels
 * (T-702, D-100), the incentives leaving Joined lapses (T-783, D-119) and the notice a move to Joined sends
 * (T-911), the replacement case and notice of a drop after joining (T-2365) and the requirement's filled rule a move to
 * or from Joined may trigger (T-887). `POST /submissions/:id/move`
 * and the approval of a stage-change request (T-800, D-133) both call it, so they cannot differ. A change within the
 * same stage (a new status, T-1904) is only the guarded write and its log row: no stage left or entered, no side effect.
 * One exception (T-2560, D-22560): Dropped with any status but Not attended, a new status within Dropped included, cancels
 * the rounds still to come, so the candidate is on Lineups only.
 */
export async function changeStage(
  tx: Prisma.TransactionClient,
  change: StageChange,
): Promise<void> {
  await moveStage(tx, change);
  if (change.to === 'DROPPED' && change.status !== 'NO_SHOW') {
    await cancelComingRounds(tx, {
      submissionId: change.submissionId,
      changedById: change.changedById,
      why: CANCELLED_BY_DROP,
      note: change.note,
      now: new Date(),
    });
  }
  if (change.from === change.to) return;
  // Someone who joined, was moved back (to Selected, say) and is dropped now dropped after joining too (T-2549, D-22549).
  const steppedBack =
    change.to === 'DROPPED' &&
    change.from !== 'JOINED' &&
    (await everJoined(tx, change.submissionId));
  const dropAfterJoining =
    change.to === 'DROPPED' && (change.from === 'JOINED' || steppedBack);
  // Before any payout (the lock order of `lockDropCases`): a replacement linked at the same moment is seen by the money below.
  if (dropAfterJoining || change.from === 'JOINED' || change.to === 'JOINED') {
    await lockDropCases(tx, change.submissionId);
  }
  if (steppedBack) {
    // The step back cancelled their own open money: put it back first, so the drop decides it as one straight from Joined.
    await restoreLeftPayout(tx, change.submissionId, change.changedById);
    await restoreLeftIncentives(tx, change.submissionId, change.changedById);
  }
  await syncVendorPayout(tx, {
    submissionId: change.submissionId,
    from: change.from,
    to: change.to,
    userId: change.changedById,
  });
  await lapseIncentives(tx, {
    submissionId: change.submissionId,
    from: change.from,
    to: change.to,
    userId: change.changedById,
  });
  await snapshotRate(tx, change);
  await notifyJoined(tx, change);
  // The drop notice below tells the same people, so a drop after joining is told once.
  if (!steppedBack) await notifyStageMoved(tx, change);
  // A drop after joining opens the replacement case inside the period and tells the line (T-2365, D-22365).
  if (dropAfterJoining) {
    await onDropAfterJoining(tx, {
      submissionId: change.submissionId,
      changedById: change.changedById,
      trigger: 'MOVE',
      now: new Date(),
    });
  }
  if (change.from === 'JOINED' || change.to === 'JOINED') {
    const { requirementId } = await tx.submission.findUniqueOrThrow({
      where: { id: change.submissionId },
      select: { requirementId: true },
    });
    await applyFilledRule(
      tx,
      requirementId,
      change.changedById,
      change.to === 'JOINED' ? 'JOINED' : 'LEFT_JOINED',
    );
  }
}
