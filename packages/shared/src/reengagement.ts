import { RECRUITING_ROLES, type Role } from "./roles.js";

/**
 * Candidate re-engagement (T-843, F-110, D-183 to D-185): rediscover past candidates who are not in a live pipeline and
 * record each attempt to contact them. Everyone who can see a candidate may work the list, on candidates in their data
 * scope. Accounts never sees a candidate. Nothing is sent from the app: the person calls or messages, then logs it.
 */
export const REENGAGE_ROLES = RECRUITING_ROLES;

export function canReengage(role: Role): boolean {
  return REENGAGE_ROLES.some((r) => r === role);
}

/** How the person reached the candidate. */
export const CONTACT_CHANNELS = ["CALL", "WHATSAPP", "EMAIL", "SMS"] as const;
export type ContactChannel = (typeof CONTACT_CHANNELS)[number];

export const CONTACT_CHANNEL_LABEL: Record<ContactChannel, string> = {
  CALL: "Call",
  WHATSAPP: "WhatsApp",
  EMAIL: "Email",
  SMS: "SMS",
};

/** What came of it. `DO_NOT_CONTACT` takes the candidate off the list for good. */
export const CONTACT_OUTCOMES = ["INTERESTED", "CALL_BACK_LATER", "NO_RESPONSE", "NOT_INTERESTED", "DO_NOT_CONTACT", "NOT_CONNECTED", "CONTACTED"] as const;
export type ContactOutcome = (typeof CONTACT_OUTCOMES)[number];

export const CONTACT_OUTCOME_LABEL: Record<ContactOutcome, string> = {
  INTERESTED: "Interested",
  CALL_BACK_LATER: "Call back later",
  NO_RESPONSE: "No response",
  NOT_INTERESTED: "Not interested",
  DO_NOT_CONTACT: "Do not contact",
  NOT_CONNECTED: "Not connected",
  // The value stays CONTACTED (the call went through); the team calls it Connected (T-2355).
  CONTACTED: "Connected",
};

/**
 * Outcomes that need a reason in the note: every outcome except Interested (T-1647, T-2355, FLOW-028, D-22355). The API
 * and the form read this one list.
 */
export const CONTACT_REASON_OUTCOMES = [
  "CALL_BACK_LATER",
  "NO_RESPONSE",
  "NOT_INTERESTED",
  "DO_NOT_CONTACT",
  "NOT_CONNECTED",
  "CONTACTED",
] as const satisfies readonly ContactOutcome[];

export function contactNeedsReason(outcome: ContactOutcome): boolean {
  return CONTACT_REASON_OUTCOMES.some((o) => o === outcome);
}

/**
 * Outcomes that invite another try before the cool-down ends. Connected (`CONTACTED`, T-1713, FLOW-028) means the call connected but
 * the candidate gave no answer yet, so it is followed up like Call back later.
 */
export const CONTACT_RETRY_OUTCOMES = ["CALL_BACK_LATER", "NO_RESPONSE", "NOT_CONNECTED", "CONTACTED"] as const satisfies readonly ContactOutcome[];

/**
 * Days after a contact whose outcome is not in `CONTACT_RETRY_OUTCOMES` (interested, not interested) before the candidate
 * may be contacted again or shows as ready (D-185). An interested candidate is meant to be added to a requirement.
 */
export const REENGAGE_COOLDOWN_DAYS = 90;

/** Most retry-outcome contacts (no response, call back later) inside one cool-down window; the next is refused (D-185). */
export const REENGAGE_MAX_RETRIES = 3;

/** A candidate counts as past once nothing happened to them for this many days; the list's default and its largest value. */
export const REENGAGE_DEFAULT_IDLE_DAYS = 30;
export const REENGAGE_MAX_IDLE_DAYS = 730;

/** The list's contact filter: `ready` (may be contacted now, the default), `never` contacted, or `recent` (inside the cool-down). */
export const REENGAGE_CONTACT_FILTERS = ["ready", "never", "recent"] as const;
export type ReengageContactFilter = (typeof REENGAGE_CONTACT_FILTERS)[number];

export const REENGAGE_CONTACT_FILTER_LABEL: Record<ReengageContactFilter, string> = {
  ready: "Ready to contact",
  never: "Never contacted",
  recent: "Contacted recently",
};

/** Longest contact note. The API and the form read this one number. */
export const CONTACT_NOTE_MAX = 500;

/**
 * Outcomes one bulk log may record for many candidates at once (T-2458, D-22458a). Interested is left out (each one goes on
 * to its own requirement) and so is Do not contact (only the Owner can undo it, so it is confirmed one candidate at a time).
 */
export const CONTACT_BULK_OUTCOMES = ["NO_RESPONSE", "NOT_CONNECTED", "CALL_BACK_LATER", "NOT_INTERESTED", "CONTACTED"] as const satisfies readonly ContactOutcome[];
export type ContactBulkOutcome = (typeof CONTACT_BULK_OUTCOMES)[number];

/** Most candidates one bulk contact log takes (T-2458); the API refuses more with a 400. */
export const CONTACT_BULK_MAX = 100;

/**
 * Outcomes the add-candidate wizard can log as the first contact (T-2458, D-22458): every outcome a first call can have,
 * Connected included (T-2467, the sheet's CONNECTED status). Do not contact is left to the contact log, where it is confirmed.
 */
export const CONTACT_WIZARD_OUTCOMES = ["INTERESTED", "NOT_INTERESTED", "CALL_BACK_LATER", "NO_RESPONSE", "NOT_CONNECTED", "CONTACTED"] as const satisfies readonly ContactOutcome[];
export type ContactWizardOutcome = (typeof CONTACT_WIZARD_OUTCOMES)[number];

/**
 * Adding a candidate to a job by hand needs their latest contact to be Interested (T-2057, FLOW-029). Vendor-portal
 * submissions, imports, data migration and lead assignment are not held to it: no contact is logged on those paths.
 */
export const PIPELINE_GATE_OUTCOME = "INTERESTED" as const satisfies ContactOutcome;

/** The refusal sentence when the latest contact is not Interested; `last` null = no contact logged. The API and the form read it. */
export function notInterestedMessage(last: ContactOutcome | null): string {
  const lead = "Log a contact with the outcome Interested before adding this candidate to a job.";
  return last === null ? `${lead} No contact is logged yet.` : `${lead} The last contact was ${CONTACT_OUTCOME_LABEL[last]}.`;
}
