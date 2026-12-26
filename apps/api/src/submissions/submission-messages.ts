import { ForbiddenException } from '@nestjs/common';
import {
  NOT_JOINING_CONFIRMER,
  NOT_JOINING_CONFIRMER_MESSAGE,
  NOT_OUTCOME_DECIDER,
  NOT_OUTCOME_DECIDER_MESSAGE,
  NOT_REJOIN_DECIDER_MESSAGE,
  NOT_STAGE_DECIDER,
  needsApprovalMessage,
} from '@fa/shared';

/** The 404 sentence for a candidate in the pipeline (a submission) that does not exist or is outside the caller's scope. One copy for Submissions, Interviews and Joinings. */
export const NO_SUBMISSION = 'This candidate was not found in the pipeline.';

/** The 400 sentence for a move to Joined before the submission has a joining row (T-432, D-095). */
export const NO_JOINING_DATE = 'Set the joining date first.';

/**
 * The 403 of confirming Not joined, or of moving a candidate who had joined from Dropped `backToJoined` (T-2541, D-22541),
 * by someone who does not decide the joining (T-2240, D-22240), with its code.
 */
export function notOutcomeDecider(backToJoined = false): ForbiddenException {
  return new ForbiddenException({
    statusCode: 403,
    error: 'Forbidden',
    code: NOT_OUTCOME_DECIDER,
    message: backToJoined
      ? NOT_REJOIN_DECIDER_MESSAGE
      : NOT_OUTCOME_DECIDER_MESSAGE,
  });
}

/** The 403 of a move to Joined by anyone but the Owner and the client's onboarding owner (T-2363, D-22363), with its code. */
export function notJoiningConfirmer(): ForbiddenException {
  return new ForbiddenException({
    statusCode: 403,
    error: 'Forbidden',
    code: NOT_JOINING_CONFIRMER,
    message: NOT_JOINING_CONFIRMER_MESSAGE,
  });
}

/** The 403 of a move to Selected or Dropped, or a step back (T-2526, D-22523), by anyone but the client's Manager and the Owner (T-2516, D-22516), with its code. */
export function notStageDecider(
  stageLabel: string,
  stepBack = false,
): ForbiddenException {
  return new ForbiddenException({
    statusCode: 403,
    error: 'Forbidden',
    code: NOT_STAGE_DECIDER,
    message: needsApprovalMessage(stageLabel, stepBack),
  });
}

/** The 400 sentence for a rejection reason that is unknown, archived, or sent with a move to any stage but Dropped (T-882, F-149). */
export const DROP_DATE_NOT_DROPPED =
  'A drop date goes only with a move to Dropped.';
export const DROP_DATE_IN_FUTURE = 'The drop date cannot be in the future.';
export const NO_REJECTION_REASON =
  'Choose a rejection reason from the list, and only when dropping the candidate.';

/** A status sent with a stage it does not belong to (T-1904, D-2280). */
export const statusNotInStage = (status: string, stage: string) =>
  `${status} belongs to another stage than ${stage}. Choose a status of ${stage}.`;
/** Proceed for interview without the interview time (T-2058, D-2281). */
export const INTERVIEW_TIME_REQUIRED =
  'Give the interview date and time to proceed for interview.';
/** An interview time sent with any other status (T-2058). */
export const INTERVIEW_DETAILS_NOT_ALLOWED =
  'The interview place, mode and interviewer go only with the status Proceed for interview.';
export const INTERVIEW_TIME_NOT_ALLOWED =
  'An interview time goes only with the status Proceed for interview.';
/** The interview place, mode or interviewer sent on `POST /submissions` without the interview date (T-2356). */
export const INTERVIEW_DETAILS_NEED_TIME =
  'Give the interview date to add the interview place, mode or interviewer.';

/** The client form of a dropped candidate stays as it was (T-2465). */
export const CLIENT_FORM_DROPPED =
  'This candidate was dropped, so their client form cannot be changed.';
/** `PATCH /submissions/:id/client-answers` for a client that asks no fields of its own (T-2465). */
export const NO_CLIENT_FORM = 'This client has no form fields to fill.';
/** The same answers sent again (T-2465). */
export const CLIENT_FORM_UNCHANGED =
  'The client form already has these answers.';
