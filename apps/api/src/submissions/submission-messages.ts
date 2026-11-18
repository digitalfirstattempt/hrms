/** The 404 sentence for a candidate in the pipeline (a submission) that does not exist or is outside the caller's scope. One copy for Submissions, Interviews and Joinings. */
export const NO_SUBMISSION = 'This candidate was not found in the pipeline.';

/** The 400 sentence for a move to Joined before the submission has a joining row (T-432, D-095). */
export const NO_JOINING_DATE = 'Set the joining date first.';

/** The 400 sentence for a rejection reason that is unknown, archived, or sent with a move to any stage but Dropped (T-882, F-149). */
export const DROP_DATE_NOT_DROPPED =
  'A drop date goes only with a move to Dropped.';
export const DROP_DATE_IN_FUTURE = 'The drop date cannot be in the future.';
export const NO_REJECTION_REASON =
  'Choose a rejection reason from the list, and only when dropping the candidate.';

/** A status sent with a stage it does not belong to (T-1904, D-2280). */
export const statusNotInStage = (status: string, stage: string) =>
  `${status} belongs to another stage than ${stage}. Choose a status of ${stage}.`;
