import type { Role } from "./roles.js";

/**
 * Whether a partner agency (vendor, T-307, D-040) is working with us. The API's Prisma enum
 * `VendorStatus` uses this list. Only an `ACTIVE` vendor can sign in to the vendor portal (T-701).
 * `SUSPENDED` (T-854, D-168) is set and left only through the suspend and reinstate actions.
 */
export const VENDOR_STATUSES = ["ACTIVE", "ON_HOLD", "INACTIVE", "SUSPENDED"] as const;
export type VendorStatus = (typeof VENDOR_STATUSES)[number];

/** The statuses a vendor's edit form may set; `SUSPENDED` has its own action with a reason (T-854, D-168). */
export const VENDOR_EDIT_STATUSES = ["ACTIVE", "ON_HOLD", "INACTIVE"] as const satisfies readonly VendorStatus[];
export type VendorEditStatus = (typeof VENDOR_EDIT_STATUSES)[number];

/** Longest reason given when a vendor is suspended or reinstated (T-854, D-168). */
export const MAX_VENDOR_STATUS_REASON = 500;

export const VENDOR_STATUS_LABEL: Record<VendorStatus, string> = {
  ACTIVE: "Active",
  ON_HOLD: "On hold",
  INACTIVE: "Inactive",
  SUSPENDED: "Suspended",
};

/** Roles that may add, edit and archive vendors, and give them a portal login (T-307, T-701). */
export const VENDOR_WRITE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canWriteVendors(role: Role): boolean {
  return VENDOR_WRITE_ROLES.some((r) => r === role);
}

/**
 * Roles that see a vendor's recruiter seats: the seat list, its history, and the seat that added a candidate
 * (T-1140, D-430, D-432). A seat's name is the vendor's own staff, so it is Owner and Manager only, like the section.
 */
export function canSeeVendorSeats(role: Role): boolean {
  return VENDOR_WRITE_ROLES.some((r) => r === role);
}

/**
 * How a vendor is paid for a placement (T-702, D-100): a percentage of the candidate's offered
 * annual CTC, or one flat amount. The API's Prisma enum `VendorPayoutKind` uses this list.
 */
export const VENDOR_PAYOUT_KINDS = ["PERCENT_OF_CTC", "FLAT"] as const;
export type VendorPayoutKind = (typeof VENDOR_PAYOUT_KINDS)[number];

export const VENDOR_PAYOUT_KIND_LABEL: Record<VendorPayoutKind, string> = {
  PERCENT_OF_CTC: "Percent of CTC",
  FLAT: "Flat amount",
};

/** Where one vendor payout stands (T-702, D-100). The API's Prisma enum `VendorPayoutStatus` uses this list. */
export const VENDOR_PAYOUT_STATUSES = ["DUE", "PAID", "CANCELLED"] as const;
export type VendorPayoutStatus = (typeof VENDOR_PAYOUT_STATUSES)[number];

/**
 * `DUE` reads "Unpaid": the stored status only says the payout is not paid in full. Whether it is due, overdue, on hold or
 * waits for the client is its standing (`VENDOR_EARNINGS_BUCKETS`), which every payout row shows (T-2507).
 */
export const VENDOR_PAYOUT_STATUS_LABEL: Record<VendorPayoutStatus, string> = {
  DUE: "Unpaid",
  PAID: "Paid",
  CANCELLED: "Cancelled",
};

/**
 * Which of the vendor's earnings figures one payout counts in (T-2412): the Payouts page's Expected, Due, Overdue, Held and
 * Received. The API picks it from the same `addPayout` buckets the figures add up; a payout split across several shows
 * the most pressing one (Overdue, then Due, Held, Expected, Received). A cancelled payout has none.
 */
export const VENDOR_EARNINGS_BUCKETS = ["EXPECTED", "DUE", "OVERDUE", "HELD", "RECEIVED"] as const;
export type VendorEarningsBucket = (typeof VENDOR_EARNINGS_BUCKETS)[number];

export const VENDOR_EARNINGS_BUCKET_LABEL: Record<VendorEarningsBucket, string> = {
  EXPECTED: "Expected",
  DUE: "Due",
  OVERDUE: "Overdue",
  HELD: "Held",
  RECEIVED: "Received",
};

/**
 * The stage filter of the vendor's Lineups (T-2508, D-22508c): the portal dashboard's Selected and Joined cards count these
 * rows and open the page with the same filter. Both mean now: a candidate who left the stage is in neither.
 */
export const VENDOR_LINEUP_STAGES = ["SELECTED_OR_JOINED", "JOINED"] as const;
export type VendorLineupStage = (typeof VENDOR_LINEUP_STAGES)[number];

export const VENDOR_LINEUP_STAGE_LABEL: Record<VendorLineupStage, string> = {
  SELECTED_OR_JOINED: "Selected or joined now",
  JOINED: "Joined now",
};

/** Days after the client's receipt that the vendor or recruiter payout falls due (T-1651, Excel FLOW-047). */
export const RECEIPT_PAYOUT_DAYS = 7;

/**
 * What the Expected part of a vendor payout waits for (T-2508, D-22508c): the client's payment, the end of the replacement
 * period, or the decision on a proposed replacement liability. The vendor is told only "review" for the last one: a
 * liability not approved yet is staff's (D-510).
 */
export const VENDOR_PAYOUT_WAITS = ["CLIENT", "REPLACEMENT_PERIOD", "REVIEW"] as const;
export type VendorPayoutWait = (typeof VENDOR_PAYOUT_WAITS)[number];

/**
 * Whether a vendor's commission is safe to pay today (T-849, F-116, D-297; gates T-995, D-390). Worked out on every read, never
 * stored. A `DUE` payout is `NOT_YET_DUE` until both its due day and the end of its replacement period have come,
 * `BLOCKED` once they have while the client has not paid the invoice in full or a replacement liability is still being
 * decided (`VENDOR_COMMISSION_BLOCKERS` says which), and `ELIGIBLE` when none of that holds.
 */
export const VENDOR_COMMISSION_ELIGIBILITIES = ["ELIGIBLE", "NOT_YET_DUE", "BLOCKED", "SETTLED", "CANCELLED"] as const;
export type VendorCommissionEligibility = (typeof VENDOR_COMMISSION_ELIGIBILITIES)[number];

export const VENDOR_COMMISSION_ELIGIBILITY_LABEL: Record<VendorCommissionEligibility, string> = {
  ELIGIBLE: "Eligible",
  NOT_YET_DUE: "Not yet due",
  BLOCKED: "Blocked",
  SETTLED: "Settled",
  CANCELLED: "Cancelled",
};

/** Why a payout whose time has come is `BLOCKED` (T-995, D-390). */
export const VENDOR_COMMISSION_BLOCKERS = ["CLIENT_NOT_PAID", "LIABILITY_OPEN"] as const;
export type VendorCommissionBlocker = (typeof VENDOR_COMMISSION_BLOCKERS)[number];

export const VENDOR_COMMISSION_BLOCKER_LABEL: Record<VendorCommissionBlocker, string> = {
  CLIENT_NOT_PAID: "Client invoice not paid in full",
  LIABILITY_OPEN: "Replacement liability awaiting a decision",
};

/**
 * What a payout's audit row records (T-702, D-100). `DUE_MOVED` (T-764): the due day of a `DUE` payout followed a
 * moved joining date. T-852 (D-255): `PART_PAID` is a payment that leaves something owed, `PAID` the one that settles
 * it; `PART_REVERSED` reverses a payment and leaves others live (`REVERSED` puts the payout back to nothing paid);
 * `ADJUSTED` is an adjustment. `REPRICED` (T-2221, D-22221): an unpaid percent-of-revenue job payout followed the
 * placement's new invoice line after a void, with the amounts before and after. The API's Prisma enum `VendorPayoutEventKind` uses this list.
 */
export const VENDOR_PAYOUT_EVENT_KINDS = [
  "CREATED",
  "PAID",
  "REVERSED",
  "CANCELLED",
  "DUE_MOVED",
  "PART_PAID",
  "PART_REVERSED",
  "ADJUSTED",
  "APPROVED",
  "APPROVAL_REVOKED",
  "HELD",
  "RELEASED",
  "LIABILITY_RECORDED",
  "LIABILITY_APPROVED",
  "LIABILITY_REJECTED",
  "CLAWBACK_RECOVERED",
  "REPRICED",
  "CLAWBACK_OFFSET",
] as const;
export type VendorPayoutEventKind = (typeof VENDOR_PAYOUT_EVENT_KINDS)[number];

/**
 * Where a payout stands in approval (T-850, F-117, D-325), worked out on read from the payout's status, its
 * approval and hold columns and its due day: `PENDING` (due day not yet come), `ELIGIBLE` (due day come, waiting
 * for approval), `APPROVED` (cleared to pay), `HELD` (a hold blocks payment), `PAID` and `CANCELLED`.
 * `APPROVED` and `HELD` stay while a part payment leaves something owed.
 */
export const VENDOR_PAYOUT_APPROVAL_STATES = ["PENDING", "ELIGIBLE", "APPROVED", "HELD", "PAID", "CANCELLED"] as const;
export type VendorPayoutApprovalState = (typeof VENDOR_PAYOUT_APPROVAL_STATES)[number];

export const VENDOR_PAYOUT_APPROVAL_LABEL: Record<VendorPayoutApprovalState, string> = {
  PENDING: "Not eligible yet",
  ELIGIBLE: "Eligible",
  APPROVED: "Approved",
  HELD: "Held",
  PAID: "Paid",
  CANCELLED: "Cancelled",
};

/**
 * The dashboard card's payout buckets (T-2311, FLOW-050, T-2508): the counts of `GET /payments/overview` and the `bucket`
 * filter of `GET /vendor-payouts` that lists the same rows. Due and Overdue are the payout's standing, the status its row and
 * the vendor's portal show (T-2507c): a payout still waiting for the client is in neither.
 */
export const VENDOR_PAYOUT_BUCKETS = ["PENDING_APPROVAL", "EXPECTED", "DUE", "OVERDUE", "HELD", "RELEASED"] as const;
export type VendorPayoutBucket = (typeof VENDOR_PAYOUT_BUCKETS)[number];

export const VENDOR_PAYOUT_BUCKET_LABEL: Record<VendorPayoutBucket, string> = {
  PENDING_APPROVAL: "Not approved yet",
  EXPECTED: "Expected",
  DUE: "Due",
  OVERDUE: "Overdue",
  HELD: "On hold",
  RELEASED: "Paid",
};

/** Longest reason text on a hold or a revoked approval. */
export const MAX_PAYOUT_APPROVAL_REASON = 500;

/** Most days after joining a payout can fall due (ten years, like the replacement period); the database CHECK holds the same bound. */
export const MAX_PAYOUT_DAYS = 3650;

/** A percent payout is at most the whole CTC: 10,000 basis points (100%). */
export const MAX_PAYOUT_BASIS_POINTS = 10_000;

/** Largest amount a payout, flat amount or offered CTC can be, in paise (the `Int` column limit, as invoices). */
export const MAX_PAYOUT_PAISE = 2_147_483_647;

/** What is still owed on a payout (T-852, D-255): the amount plus its adjustments, less the payments in force. */
export function payoutOutstandingPaise(p: { amountPaise: number; adjustmentPaise: number; paidPaise: number }): number {
  return p.amountPaise + p.adjustmentPaise - p.paidPaise;
}

/** Roles that read vendor payouts: the Owner and Accounts all of them, a Manager their own vendors' (D-100). */
export const VENDOR_PAYOUT_READ_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const satisfies readonly Role[];

/** Roles that record, reverse and cancel vendor payouts (T-514, D-100): Owner and Accounts. */
export const VENDOR_PAYOUT_WRITE_ROLES = ["BOSS", "ACCOUNTS"] as const satisfies readonly Role[];

/** Roles that approve a payout and release a hold (T-850, D-326): the Owner and a Manager (own vendors only). Accounts pays, so does not approve. */
export const VENDOR_PAYOUT_APPROVE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

/** Roles that put a payout on hold or take its approval back (T-850, D-326): every role that reads payouts, so Accounts can stop a payment it doubts. */
export const VENDOR_PAYOUT_HOLD_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const satisfies readonly Role[];

export function canApproveVendorPayouts(role: Role): boolean {
  return VENDOR_PAYOUT_APPROVE_ROLES.some((r) => r === role);
}

export function canHoldVendorPayouts(role: Role): boolean {
  return VENDOR_PAYOUT_HOLD_ROLES.some((r) => r === role);
}

/**
 * The line the payout forecast prints (T-891, F-158, D-216): a forecast is an estimate over placements that
 * have not joined, so none of it is owed or payable yet. API and web both state it, from here.
 */
export const VENDOR_PAYOUT_FORECAST_NOTE =
  "Not yet payable. This is an estimate for candidates who are selected but have not joined. A payout is raised only when the candidate is marked Joined.";

export function canWriteVendorPayouts(role: Role): boolean {
  return VENDOR_PAYOUT_WRITE_ROLES.some((r) => r === role);
}

/**
 * Commercial agreement versions (T-847, F-114, D-330, D-331). A vendor's agreement is a list of versions; the one in
 * force on a joining day sets the commission and payout terms of that placement. The API's Prisma enum
 * `VendorAgreementEventKind` uses this list.
 */
export const VENDOR_AGREEMENT_EVENT_KINDS = ["CREATED", "VOIDED"] as const;
export type VendorAgreementEventKind = (typeof VENDOR_AGREEMENT_EVENT_KINDS)[number];

/** Longest note on a version, and longest reason for voiding one. */
export const MAX_VENDOR_AGREEMENT_NOTE = 500;

/** Roles that read a vendor's agreement versions: the Owner and Accounts all, a Manager their own vendors'. */
export const VENDOR_AGREEMENT_READ_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const satisfies readonly Role[];

/** Roles that add or void a version: the Owner, and a Manager for their own vendors. Accounts reads only. */
export const VENDOR_AGREEMENT_WRITE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canWriteVendorAgreement(role: Role): boolean {
  return VENDOR_AGREEMENT_WRITE_ROLES.some((r) => r === role);
}
