import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  INTERVIEW_ROUND_REQUIRED,
  INTERVIEW_ROUND_REQUIRED_MESSAGE,
  INTERVIEW_STATUS_TRIGGER,
  SUBMISSION_STATUS_LABEL,
  SUBMISSION_STATUS_STAGE,
  moveMustBookRound,
  type Stage,
  type SubmissionStatus,
} from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import { lapseIncentives } from '../incentives/incentive-sync.js';
import { syncVendorPayout } from '../vendor-payouts/payout-sync.js';
import { snapshotRate } from '../invoices/rate-snapshot.js';
import { applyFilledRule } from '../requirements/filled-rule.js';
import { notifyStageMoved } from './activity-notices.js';
import { notifyJoined } from './joined-notice.js';
import { onDropAfterJoining } from '../replacement-cases/drop-after-joining.js';
import { loadStageNames } from '../pipeline-config/pipeline-rules.js';
import { moveStage } from './stage-move.js';
import {
  ONBOARDING_CLIENT,
  confirmsJoined,
  decidesOnboarding,
} from '../clients/onboarding-owner.js';
import { indiaDay } from '../common/date-only.js';
import {
  DROP_DATE_IN_FUTURE,
  DROP_DATE_NOT_DROPPED,
  INTERVIEW_DETAILS_NOT_ALLOWED,
  INTERVIEW_TIME_NOT_ALLOWED,
  INTERVIEW_TIME_REQUIRED,
  NO_JOINING_DATE,
  NOT_OUTCOME_DECIDER,
  NO_REJECTION_REASON,
  notJoiningConfirmer,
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
 * True for a move that may confirm a joining's outcome (T-2240, D-22240, FLOW-037): to Joined from any other stage
 * (Joined confirmed, including overturning Not joined), or to Dropped from any stage but Joined and Dropped (Not
 * joined). Whether a joining exists, and whether a move from Dropped is a drop-after-joining correction, is the
 * caller's read.
 */
export function confirmsJoiningOutcome(from: Stage, to: Stage): boolean {
  if (to === 'JOINED') return from !== 'JOINED';
  return to === 'DROPPED' && from !== 'JOINED' && from !== 'DROPPED';
}

/**
 * 403 unless the caller may confirm this outcome. A move to Joined is confirmed only by the Owner and the client's
 * effective onboarding owner (`confirmsJoined`, T-2363, D-22363: `NOT_JOINING_CONFIRMER`); everyone else sends a
 * stage-change request to the onboarding owner. The one exception is Dropped back to Joined for a candidate who had
 * joined (a correction of a drop after joining, D-22240), which any joining writer but a Recruiter makes. Not joined (Dropped from any stage but Joined and Dropped) is confirmed
 * by the Owner, the client's Manager and its onboarding owner (`decidesOnboarding`, T-2240, D-22240); a submission with
 * no joining (a drop before any joining date) passes. Any other move passes.
 */
export async function assertOutcomeDecider(
  db: Pick<Prisma.TransactionClient, 'joining' | 'submission'>,
  caller: { id: string; role: string },
  move: { submissionId: string; from: Stage; to: Stage },
): Promise<void> {
  if (caller.role === 'BOSS' || !confirmsJoiningOutcome(move.from, move.to)) {
    return;
  }
  if (move.to === 'JOINED') {
    const submission = await db.submission.findUnique({
      where: { id: move.submissionId },
      select: {
        requirement: { select: { client: { select: ONBOARDING_CLIENT } } },
        _count: {
          select: { stageChanges: { where: { toStage: 'JOINED' } } },
        },
      },
    });
    // The caller read the submission in scope already; a missing one is refused like a stranger's.
    if (!submission) throw notJoiningConfirmer();
    // Dropped back to Joined after the candidate had joined corrects a drop (D-22240); from Not joined it confirms Joined.
    // A Recruiter never moves to Joined directly, a correction included: it asks the onboarding owner (T-2363).
    if (
      move.from === 'DROPPED' &&
      caller.role !== 'RECRUITER' &&
      submission._count.stageChanges > 0
    ) {
      return;
    }
    if (!confirmsJoined(caller, submission.requirement.client)) {
      throw notJoiningConfirmer();
    }
    return;
  }
  const joining = await db.joining.findUnique({
    where: { submissionId: move.submissionId },
    select: {
      submission: {
        select: {
          requirement: { select: { client: { select: ONBOARDING_CLIENT } } },
        },
      },
    },
  });
  if (!joining) return;
  if (!decidesOnboarding(caller, joining.submission.requirement.client)) {
    throw new ForbiddenException(NOT_OUTCOME_DECIDER);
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
 */
export async function changeStage(
  tx: Prisma.TransactionClient,
  change: StageChange,
): Promise<void> {
  await moveStage(tx, change);
  if (change.from === change.to) return;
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
  await notifyStageMoved(tx, change);
  // A drop after joining opens the replacement case inside the period and tells the line (T-2365, D-22365).
  if (change.from === 'JOINED' && change.to === 'DROPPED') {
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
