import { MAIL_NOT_SET_UP, MAIL_SEND_FAILED } from '../mail/mail.service.js';

/** The sentences a failed scheduled report run stores (`scheduled-report-runner.ts`). */
export const NO_RECIPIENT =
  'None of the people this report goes to can get it any more.';
export const INTERRUPTED =
  'The server stopped before this report was sent. It may not have gone out.';
export const SAVED_REPORT_GONE =
  'The saved report was deleted, so this schedule sent nothing.';
export const UNKNOWN = 'The report could not be sent.';

/** Fixed sentences a run can store: the runner's own, mail's and the report exports' Nest exceptions. */
const KNOWN = new Set<string>([
  NO_RECIPIENT,
  INTERRUPTED,
  SAVED_REPORT_GONE,
  UNKNOWN,
  MAIL_NOT_SET_UP,
  MAIL_SEND_FAILED,
  'You do not have permission to do this.',
  'This report has no status filter.',
  'This report has no cost centre filter.',
  'This dataset has no filter.',
  'You cannot use one of the columns you chose.',
  'One of the columns you chose is not in this dataset.',
  'The from date must be on or before the to date.',
]);

/** Export sentences that carry a number or a noun (row cap, window, filter value). */
const KNOWN_SHAPES = [
  /^This report has \d+ rows and (an export|a download) holds at most \d+\. /,
  /^Choose a window of at most \d+ days\.$/,
  /^Choose a valid [a-z ]+\.$/,
];

/**
 * A run's stored error as staff see it (T-2398a, D-22398aa). Runs saved before T-2398a stored a relay failure's raw
 * reason (host, port, driver text) next to useful sentences, so only a known sentence is shown as stored; anything
 * else reads as `MAIL_SEND_FAILED`. New runs store `MAIL_SEND_FAILED` for a relay failure already.
 */
export function staffRunError(error: string | null): string | null {
  if (error === null) return null;
  if (KNOWN.has(error) || KNOWN_SHAPES.some((shape) => shape.test(error))) {
    return error;
  }
  return MAIL_SEND_FAILED;
}
