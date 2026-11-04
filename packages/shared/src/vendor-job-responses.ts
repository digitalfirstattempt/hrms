/**
 * What a vendor tells First Attempt about a job it can see (T-879, F-146, D-258): it will take it up
 * (`ACCEPTED`), is keen but wants to talk first (`INTERESTED`) or passes (`DECLINED`). The API's Prisma
 * enum `VendorJobResponseKind` uses this list. A response is advice to staff and never gates a submit.
 */
export const VENDOR_JOB_RESPONSES = ["ACCEPTED", "INTERESTED", "DECLINED"] as const;
export type VendorJobResponseKind = (typeof VENDOR_JOB_RESPONSES)[number];

export const VENDOR_JOB_RESPONSE_LABEL: Record<VendorJobResponseKind, string> = {
  ACCEPTED: "Accepted",
  INTERESTED: "Interested",
  DECLINED: "Declined",
};

/** Longest note a vendor may add to its response. */
export const VENDOR_JOB_RESPONSE_NOTE_MAX = 500;
