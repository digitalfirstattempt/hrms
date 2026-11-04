import { addDays } from '../common/date-only.js';

/** What decides a vendor document's review day (T-885, D-249). Days are `YYYY-MM-DD` in India. */
export type DocumentClock = {
  /** The day staff last verified it, or the day the vendor was added. */
  startedOn: string;
  reviewIntervalDays: number;
  expiresOn: string | null;
  /** The day a change was reported and not yet verified, or null. */
  changeReportedOn: string | null;
};

/**
 * The day a document is next reviewed: a reported change is reviewed that day; otherwise the interval after the
 * clock started. An expiry day earlier than that wins, so a document is never "current" past its own expiry.
 */
export function reviewDay(clock: DocumentClock): string {
  const due =
    clock.changeReportedOn ??
    addDays(clock.startedOn, clock.reviewIntervalDays);
  return clock.expiresOn !== null && clock.expiresOn < due
    ? clock.expiresOn
    : due;
}

/** The unique key of one due period of a document, for `notifications.documentKey` (D-251). */
export function documentNoticeKey(documentId: string, dueOn: string): string {
  return `${documentId}:${dueOn}`;
}
