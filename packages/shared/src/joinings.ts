import type { Role } from "./roles.js";

/**
 * Roles that schedule a joining date and move it (T-305, D-037): the people who run a team. The web
 * hides the buttons from everyone else; the API refuses them.
 */
export const JOINING_WRITE_ROLES = ["BOSS", "MANAGER", "TL"] as const satisfies readonly Role[];

/** Roles that read joinings: the writers, plus Accounts, who bill from them (T-501). */
export const JOINING_READ_ROLES = [...JOINING_WRITE_ROLES, "ACCOUNTS"] as const satisfies readonly Role[];

export function canScheduleJoining(role: Role): boolean {
  return JOINING_WRITE_ROLES.some((r) => r === role);
}

/**
 * Roles that see all three payouts of a joining (T-2366, D-22366, Excel note 2026-11-26): the client fee, the
 * incentives and the vendor payout. Every other role gets only the incentives in its incentive scope (a Recruiter
 * their own); the API leaves the fee and vendor payout keys out of their response. Values still follow each
 * payout's own scope (`incentiveScope`, `vendorPayoutScope`).
 */
export const JOINING_PAYOUT_ALL_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const satisfies readonly Role[];

export function canSeeAllJoiningPayouts(role: Role): boolean {
  return JOINING_PAYOUT_ALL_ROLES.some((r) => r === role);
}

/**
 * The documents every joiner brings on the first day (T-768, D-121): one list for every client, the
 * only place it is written. The Prisma enum `JoiningDocumentType` follows it.
 */
export const JOINING_DOCUMENT_TYPES = [
  "ID_PROOF",
  "ADDRESS_PROOF",
  "EDUCATION_CERTIFICATES",
  "RELIEVING_LETTER",
  "PAYSLIPS",
  "PHOTO",
] as const;
export type JoiningDocumentType = (typeof JOINING_DOCUMENT_TYPES)[number];

export const JOINING_DOCUMENT_LABEL: Record<JoiningDocumentType, string> = {
  ID_PROOF: "ID proof",
  ADDRESS_PROOF: "Address proof",
  EDUCATION_CERTIFICATES: "Education certificates",
  RELIEVING_LETTER: "Relieving letter",
  PAYSLIPS: "Last 3 payslips",
  PHOTO: "Passport photo",
};

/** Where a document stands. A document nobody has touched has no row and counts as pending. */
export const JOINING_DOCUMENT_STATUSES = ["PENDING", "RECEIVED", "WAIVED"] as const;
export type JoiningDocumentStatus = (typeof JOINING_DOCUMENT_STATUSES)[number];

export const JOINING_DOCUMENT_STATUS_LABEL: Record<JoiningDocumentStatus, string> = {
  PENDING: "Pending",
  RECEIVED: "Received",
  WAIVED: "Waived",
};

/**
 * Where a joining stands (T-2061, FLOW-038, D-2190; T-2157, FLOW-037, D-22157), read from the pipeline stage, the
 * joining's `activeSince` and the stage log, never stored apart: Pending (`SCHEDULED`) = not yet at Joined (the date is
 * set at Selected, D-095), Joined confirmed = moved to Joined, Active = Joined and a manager has confirmed the person is
 * working (`activeSince` set), Not joined = at Dropped without ever reaching Joined, Dropped = at Dropped after Joined.
 */
export const JOINING_STATUSES = ["SCHEDULED", "JOINED", "ACTIVE", "NOT_JOINED", "DROPPED"] as const;
export type JoiningStatus = (typeof JOINING_STATUSES)[number];

export const JOINING_STATUS_LABEL: Record<JoiningStatus, string> = {
  SCHEDULED: "Pending",
  JOINED: "Joined confirmed",
  ACTIVE: "Active",
  NOT_JOINED: "Not joined",
  DROPPED: "Dropped after joining",
};

/**
 * The joining follow-up outcomes the onboarding person records (T-2157, Excel FLOW-036, FLOW-037): Pending, Joined
 * confirmed, Not joined. A subset of `JOINING_STATUSES`, not a list of its own.
 */
export const JOINING_OUTCOME_STATUSES = ["SCHEDULED", "JOINED", "NOT_JOINED"] as const satisfies readonly JoiningStatus[];

/**
 * The status of a joining whose submission is at `stage`, with `activeSince` (`YYYY-MM-DD` or null); `everJoined` is
 * whether the stage log has a move to Joined (so a later Dropped is a drop after joining).
 */
export function joiningStatusOf(stage: string, activeSince: string | null, everJoined: boolean): JoiningStatus {
  if (stage === "DROPPED") return everJoined ? "DROPPED" : "NOT_JOINED";
  if (stage === "JOINED") return activeSince ? "ACTIVE" : "JOINED";
  return "SCHEDULED";
}

/** Longest EMP ID on a joining, the client's employee ID for the joiner (T-2361); the API DTO and the DB CHECK say the same. */
export const JOINING_EMPLOYEE_CODE_MAX = 50;
