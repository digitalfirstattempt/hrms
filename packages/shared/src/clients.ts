import {
  CLIENT_COMMERCIAL_MODELS,
  CLIENT_COMMERCIAL_MODEL_LABEL,
  STAFFING_FEE_MODELS,
  type ClientCommercialModel,
} from "./client-commercial.js";

/**
 * Client (hiring company) status. The API's Prisma enum `ClientStatus` uses this list. `CLOSED` is shown as "Inactive"
 * (T-2344, D-22344, the client brief's Active, Inactive or On hold); the stored value stays `CLOSED`.
 */
export const CLIENT_STATUSES = ["ACTIVE", "ON_HOLD", "CLOSED"] as const;
export type ClientStatus = (typeof CLIENT_STATUSES)[number];

export const CLIENT_STATUS_LABEL: Record<ClientStatus, string> = {
  ACTIVE: "Active",
  ON_HOLD: "On hold",
  CLOSED: "Inactive",
};

/**
 * When a client's fee is earned (T-201, D-012). The API's Prisma enum `ClientFeeModel` uses
 * this list. The amount is `clients.feePaise`, per joining or per selection.
 */
export const CLIENT_FEE_MODELS = ["PER_JOINING", "PER_SELECTION"] as const;
export type ClientFeeModel = (typeof CLIENT_FEE_MODELS)[number];

export const CLIENT_FEE_MODEL_LABEL: Record<ClientFeeModel, string> = {
  PER_JOINING: "Per joining",
  PER_SELECTION: "Per selection",
};

/**
 * What a client buys from First Attempt (T-892, D-186, F-159). The API's Prisma enum
 * `ClientServiceType` uses this list. `BOTH` is one client with both services; contracts,
 * billing and reports stay separate per service.
 */
export const CLIENT_SERVICE_TYPES = ["RECRUITMENT", "PAYROLL_STAFFING", "BOTH"] as const;
export type ClientServiceType = (typeof CLIENT_SERVICE_TYPES)[number];

export const CLIENT_SERVICE_TYPE_LABEL: Record<ClientServiceType, string> = {
  RECRUITMENT: "Recruitment",
  PAYROLL_STAFFING: "Payroll Staffing",
  BOTH: "Both services",
};

/**
 * How often a client is billed (T-2344, D-22344): the payment cycle of a recruitment client, the billing cycle of a payroll
 * one. The API's Prisma enum `ClientBillingCycle` uses this list. Null on the client = none agreed. Common to both types.
 */
export const CLIENT_BILLING_CYCLES = ["MONTHLY", "ON_JOINING", "MILESTONE", "QUARTERLY"] as const;
export type ClientBillingCycle = (typeof CLIENT_BILLING_CYCLES)[number];

export const CLIENT_BILLING_CYCLE_LABEL: Record<ClientBillingCycle, string> = {
  MONTHLY: "Monthly",
  ON_JOINING: "On joining",
  MILESTONE: "On milestones",
  QUARTERLY: "Quarterly",
};

/**
 * The one label and hint of `clients.billingCycle` (T-2347a, D-22347a): the same words on every client type's form, the
 * client detail sheet and the browser tests. The brief's "Payment cycle" (Recruitment) and "Billing cycle" (Payroll) are
 * this one field.
 */
export const CLIENT_BILLING_CYCLE_FIELD = {
  label: "Billing cycle",
  hint: "How often the client is invoiced",
} as const;

/**
 * What a drop after joining inside the replacement period does to the vendor payout and the recruiter incentive of the
 * placement (T-2367, D-22367, Owner answer 2026-11-26). One setting per client, default `PRO_RATA`; the Prisma enum
 * `ClientDropPayoutRule` uses this list. The client fee is never credited by it: Accounts raises a credit note by hand.
 *
 * - `ZERO`: nothing is paid; the vendor owes the whole payout back and the incentive lapses.
 * - `PRO_RATA`: paid for the days served of the replacement period; the vendor owes the rest back.
 * - `FULL`: paid in full; nothing changes.
 */
export const CLIENT_DROP_PAYOUT_RULES = ["ZERO", "PRO_RATA", "FULL"] as const;
export type ClientDropPayoutRule = (typeof CLIENT_DROP_PAYOUT_RULES)[number];

export const CLIENT_DROP_PAYOUT_RULE_LABEL: Record<ClientDropPayoutRule, string> = {
  ZERO: "Zero",
  PRO_RATA: "Pro rata by days served",
  FULL: "Full",
};

/** The default for a new client and for every client that existed before the setting (T-2367). */
export const DEFAULT_CLIENT_DROP_PAYOUT_RULE: ClientDropPayoutRule = "PRO_RATA";

/**
 * Why a client gets each drop payout rule (T-2440, CH-17): what it does and when to pick it, shown under the select on
 * the client form for the chosen rule. It follows what the client pays back after a drop.
 */
export const CLIENT_DROP_PAYOUT_RULE_WHY: Record<ClientDropPayoutRule, string> = {
  ZERO: "The vendor pays back the whole payout and the incentive lapses. Pick it when the client gets a free replacement or a full refund.",
  PRO_RATA: "Paid only for the days the candidate served; the vendor pays back the rest. Pick it when the client's refund shrinks with days served.",
  FULL: "Nothing is taken back and the client's fee can still be invoiced. Pick it when the client still pays in full after a drop.",
};

/**
 * The one label and hint of `clients.dropPayoutRule` on the client form and the detail sheet (T-2367). `why` is the
 * reason for the field, shown after the hint on the form (T-2440).
 */
export const CLIENT_DROP_PAYOUT_RULE_FIELD = {
  label: "Drop payout rule",
  hint: "Vendor payout and incentive when a candidate drops inside the replacement period",
  why: "Match it to the client deal, so the agency does not pay for a hire the client gets back for free.",
} as const;

/** Longest replacement conditions text on a client (T-2344). */
export const CLIENT_REPLACEMENT_CONDITIONS_MAX = 2000;

/** The commercial models of a recruitment fee: they price one placement (T-2344). The rest are `STAFFING_FEE_MODELS`. */
export const RECRUITMENT_FEE_MODELS = [
  "FLAT",
  "PERCENT_OF_CTC",
  "SLAB",
  "MILESTONE",
] as const satisfies readonly ClientCommercialModel[];

/** Client fields that only a recruitment client has (T-2344, D-22344); a Payroll Staffing client refuses them. */
export const RECRUITMENT_ONLY_CLIENT_FIELDS = [
  "feeModel",
  "targetJoinings",
  "replacementDeadlineDays",
  "replacementConditions",
] as const;
export type RecruitmentOnlyClientField = (typeof RECRUITMENT_ONLY_CLIENT_FIELDS)[number];

export interface ClientFieldsForServiceType {
  /** Client fields this type refuses: the API answers 400 when one is given a value, the form hides them. */
  refused: readonly RecruitmentOnlyClientField[];
  /** The commercial models this type may use. */
  commercialModels: readonly ClientCommercialModel[];
}

/**
 * Which client fields and commercial models fit a service type (T-2344, D-22344). One list for the API's check and the
 * client form. Recruitment and Both accept every field; Payroll Staffing refuses the recruitment-only ones. Sourcing fee,
 * fee basis, billing cycle, billing days and credit days are common to every type.
 */
export function clientFieldsForServiceType(serviceType: ClientServiceType): ClientFieldsForServiceType {
  switch (serviceType) {
    case "RECRUITMENT":
      return { refused: [], commercialModels: RECRUITMENT_FEE_MODELS };
    case "PAYROLL_STAFFING":
      return { refused: RECRUITMENT_ONLY_CLIENT_FIELDS, commercialModels: STAFFING_FEE_MODELS };
    case "BOTH":
      return { refused: [], commercialModels: CLIENT_COMMERCIAL_MODELS };
  }
}

/** Why a recruitment-only field is refused on a Payroll Staffing client (T-2344). */
export function clientFieldRefusal(field: RecruitmentOnlyClientField): string {
  return `${CLIENT_COMMERCIAL_FIELD_LABEL[field]} is for recruitment clients. Leave it empty on a Payroll Staffing client.`;
}

/** Why a commercial model does not fit the client's service type, or null when it does (T-2344). */
export function commercialModelRefusal(model: ClientCommercialModel, serviceType: ClientServiceType): string | null {
  if (clientFieldsForServiceType(serviceType).commercialModels.includes(model)) return null;
  return serviceType === "PAYROLL_STAFFING"
    ? `${CLIENT_COMMERCIAL_MODEL_LABEL[model]} is a recruitment fee. Choose per head, retainer, markup or cost plus for a Payroll Staffing client.`
    : `${CLIENT_COMMERCIAL_MODEL_LABEL[model]} is a payroll staffing fee. Choose flat, percentage, slab or milestone for a Recruitment client.`;
}

/**
 * What a client's monthly-CTC or take-home based fee is worked out on (T-1642). The API's Prisma
 * enum `ClientFeeCtcBasis` uses this list. Null on the client = no basis agreed.
 */
export const CLIENT_FEE_CTC_BASES = ["MONTHLY_CTC", "TAKE_HOME"] as const;
export type ClientFeeCtcBasis = (typeof CLIENT_FEE_CTC_BASES)[number];

export const CLIENT_FEE_CTC_BASIS_LABEL: Record<ClientFeeCtcBasis, string> = {
  MONTHLY_CTC: "Monthly CTC",
  TAKE_HOME: "Take-home pay",
};

/**
 * What a client's percent sourcing fee is a share of (T-2312, D-22312): its own basis, apart from the fee basis of the
 * recurring fee. The API's Prisma enum `ClientSourcingFeeBasis` uses this list. Null on the client = follow the fee basis.
 */
export const CLIENT_SOURCING_FEE_BASES = ["ANNUAL_CTC", "MONTHLY_CTC", "TAKE_HOME"] as const;
export type ClientSourcingFeeBasis = (typeof CLIENT_SOURCING_FEE_BASES)[number];

export const CLIENT_SOURCING_FEE_BASIS_LABEL: Record<ClientSourcingFeeBasis, string> = {
  ANNUAL_CTC: "Annual CTC",
  MONTHLY_CTC: "Monthly CTC",
  TAKE_HOME: "Take-home pay",
};

/**
 * What a client's percent sourcing fee is a share of, in a sentence: its own basis when set, else the client's fee
 * basis (`feeBasisPhrase`), so a client with no sourcing basis keeps pricing on its fee basis (T-2312).
 */
export function sourcingBasisPhrase(
  sourcingBasis: ClientSourcingFeeBasis | null | undefined,
  feeBasis: ClientFeeCtcBasis | null | undefined,
): string {
  if (sourcingBasis === "MONTHLY_CTC") return "monthly CTC";
  if (sourcingBasis === "TAKE_HOME") return "monthly take-home";
  if (sourcingBasis === "ANNUAL_CTC") return "annual CTC";
  return feeBasisPhrase(feeBasis);
}

/**
 * What a percent fee is a share of, in a sentence ("5% of monthly take-home"): the client's fee basis of the
 * recurring fee; the percent sourcing fee follows it only while the client has no sourcing basis of its own (T-2312);
 * null = the annual CTC.
 */
export function feeBasisPhrase(basis: ClientFeeCtcBasis | null | undefined): string {
  if (basis === "MONTHLY_CTC") return "monthly CTC";
  if (basis === "TAKE_HOME") return "monthly take-home";
  return "annual CTC";
}

/**
 * Who may read a client's fee edit history (T-1721 fix, Excel FLOW-016: client revenue is for management and finance
 * only). The service checks the role itself, so a `clients.view` grant to a Recruiter or a default for a TL never opens it.
 */
export const CLIENT_FEE_HISTORY_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const;

/**
 * Who sees the fee columns of a client record (`feePaise`, `sourcingFeePaise`, `sourcingFeeBasisPoints`, `feeCtcBasis`, T-1762, Excel FLOW-016 "client
 * revenue visible to manager/finance only"). Same list as the fee history and as `REQUIREMENT_FEE_ROLES` (D-022). For anyone
 * else the API sends these as null.
 */
export function canSeeClientFee(role: string): boolean {
  return (CLIENT_FEE_HISTORY_ROLES as readonly string[]).includes(role);
}

/**
 * Who reads a client's commercial terms, their versions, the try-it quote and the dated fee revisions
 * (T-1805, D-2170, Excel FLOW-016 "no client rate leakage"): the same management and finance roles as the fee
 * columns. A TL got these under D-267 and D-336; now a TL and a Recruiter get 403.
 */
export const CLIENT_COMMERCIAL_READ_ROLES = CLIENT_FEE_HISTORY_ROLES;

export function canReadClientCommercial(role: string): boolean {
  return canSeeClientFee(role);
}

/**
 * Onboarding approval of a client (T-831, F-098, D-222). The API's Prisma enum
 * `ClientApprovalStatus` uses this list. New clients start `PENDING`; the Owner or the client's
 * Manager decides `APPROVED` or `REJECTED` (a rejection needs a reason).
 */
export const CLIENT_APPROVAL_STATUSES = ["PENDING", "APPROVED", "REJECTED"] as const;
export type ClientApprovalStatus = (typeof CLIENT_APPROVAL_STATUSES)[number];

/** What a decision can set; `PENDING` is only the starting state. */
export const CLIENT_APPROVAL_DECISIONS = ["APPROVED", "REJECTED"] as const;
export type ClientApprovalDecision = (typeof CLIENT_APPROVAL_DECISIONS)[number];

export const CLIENT_APPROVAL_STATUS_LABEL: Record<ClientApprovalStatus, string> = {
  PENDING: "Pending approval",
  APPROVED: "Approved",
  REJECTED: "Rejected",
};

export const CLIENT_APPROVAL_REASON_MAX = 1000;

/**
 * What a client contact handles (T-834, D-228, F-101). The API's Prisma enum
 * `ClientContactFunction` uses this list; the order is the escalation matrix order.
 */
export const CLIENT_CONTACT_FUNCTIONS = ["HR_HEAD", "SPOKE_HR", "HR", "FINANCE", "OPERATIONS", "OTHER"] as const;
export type ClientContactFunction = (typeof CLIENT_CONTACT_FUNCTIONS)[number];

export const CLIENT_CONTACT_FUNCTION_LABEL: Record<ClientContactFunction, string> = {
  HR_HEAD: "HR head",
  SPOKE_HR: "Spoke HR",
  HR: "HR",
  FINANCE: "Finance",
  OPERATIONS: "Operations",
  OTHER: "Other",
};

/** Escalation levels of a contact: 1 is the first call, 3 the last resort (D-228). */
export const CLIENT_CONTACT_ESCALATION_LEVELS = [1, 2, 3] as const;
export type ClientContactEscalationLevel = (typeof CLIENT_CONTACT_ESCALATION_LEVELS)[number];

/**
 * The commercial fields of a client whose edits leave a before and after row (T-1914, D-1914). `client_commercial_edits.field`
 * holds one of these keys, or `agreement.<key>` for a fee term of a client agreement (T-1913).
 */
export const CLIENT_COMMERCIAL_FIELD_LABEL = {
  feeModel: "Fee earned",
  serviceType: "Service type",
  feePaise: "Fee",
  sourcingFeePaise: "Sourcing fee",
  sourcingFeeBasisPoints: "Sourcing fee percentage",
  feeCtcBasis: "Fee worked out on",
  sourcingFeeCtcBasis: "Sourcing fee worked out on",
  billingDays: "Billing days",
  creditDays: "Credit days",
  replacementDeadlineDays: "Replacement deadline days",
  targetJoinings: "Target joinings",
  commercialModel: "Fee model",
  feeBasisPoints: "Fee percentage",
  minFeePaise: "Minimum fee",
  feeBase: "Fee calculation base",
  feeRules: "Slabs or instalments",
  billingCycle: "Billing cycle",
  replacementConditions: "Replacement conditions",
  dropPayoutRule: "Drop payout rule",
} as const;
export type ClientCommercialField = keyof typeof CLIENT_COMMERCIAL_FIELD_LABEL;
export const CLIENT_COMMERCIAL_FIELDS = Object.keys(CLIENT_COMMERCIAL_FIELD_LABEL) as ClientCommercialField[];

/** Why an unapproved client cannot be billed or activated (T-1914, T-2052). */
export const CLIENT_NOT_APPROVED_MESSAGE =
  "This client is not approved yet. A Manager or the Owner must approve it before it can be billed or set active.";

/** Why a requirement cannot be raised on an unapproved client (T-2052, D-2171). */
export const CLIENT_NOT_APPROVED_FOR_REQUIREMENT =
  "This client is not approved yet. A Manager or the Owner must approve it before it can get requirements.";

/** Most locations one client holds (T-2051, D-2130). */
export const CLIENT_MAX_LOCATIONS = 50;

/**
 * Extra candidate fields a client may require before a candidate is put forward to it (T-2316, D-22316, FLOW-029). A fixed
 * allow-list: a client picks from it, never adds its own field. Keys are the stored values on `clients.requiredSubmissionFields`.
 */
export const CLIENT_SUBMISSION_FIELD_LABEL = {
  currentCtc: "current CTC",
  expectedCtc: "expected CTC",
  noticePeriod: "notice period",
  currentLocation: "current location",
  dateOfBirth: "date of birth",
  skills: "skills",
  resume: "resume",
} as const;
export type ClientSubmissionField = keyof typeof CLIENT_SUBMISSION_FIELD_LABEL;
export const CLIENT_SUBMISSION_FIELDS = Object.keys(CLIENT_SUBMISSION_FIELD_LABEL) as ClientSubmissionField[];

/** Who may set a client's required submission fields (T-2316): the Owner and Managers (a Manager only on their own clients). */
export const CLIENT_SUBMISSION_FIELD_ROLES = ["BOSS", "MANAGER"] as const;

export function canSetSubmissionFields(role: string): boolean {
  return (CLIENT_SUBMISSION_FIELD_ROLES as readonly string[]).includes(role);
}

/** The candidate columns the required-field check reads (the API's Candidate model names). */
export interface SubmissionFieldCandidate {
  currentCtcPaise: number | null;
  expectedCtcPaise: number | null;
  noticePeriodDays: number | null;
  currentLocation: string | null;
  dateOfBirth: Date | string | null;
  skills: string | null;
  resumeKey: string | null;
}

function filled(candidate: SubmissionFieldCandidate, field: ClientSubmissionField): boolean {
  switch (field) {
    case "currentCtc":
      return candidate.currentCtcPaise !== null;
    case "expectedCtc":
      return candidate.expectedCtcPaise !== null;
    case "noticePeriod":
      return candidate.noticePeriodDays !== null;
    case "currentLocation":
      return (candidate.currentLocation ?? "").trim() !== "";
    case "dateOfBirth":
      return candidate.dateOfBirth !== null;
    case "skills":
      return (candidate.skills ?? "").trim() !== "";
    case "resume":
      return candidate.resumeKey !== null;
  }
}

/** The required fields the candidate has not filled, in allow-list order. Unknown stored values are ignored. */
export function missingSubmissionFields(
  candidate: SubmissionFieldCandidate,
  required: readonly string[],
): ClientSubmissionField[] {
  return CLIENT_SUBMISSION_FIELDS.filter((f) => required.includes(f) && !filled(candidate, f));
}

/** One sentence naming the first missing field, or null when nothing is missing (T-2316). */
export function missingSubmissionFieldSentence(missing: readonly ClientSubmissionField[]): string | null {
  const first = missing[0];
  if (!first) return null;
  return `This client needs the candidate's ${CLIENT_SUBMISSION_FIELD_LABEL[first]} before they can be put forward. Add it on the candidate first.`;
}
