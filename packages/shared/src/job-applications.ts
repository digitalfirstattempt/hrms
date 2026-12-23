import { CONTACT_OUTCOME_LABEL, type ContactOutcome } from "./reengagement.js";
import type { Role } from "./roles.js";

/**
 * Public job posting and applications (T-1645, FLOW-018 to FLOW-022, D-1190). A requirement can have an apply link
 * (`/apply/<token>`, no sign-in); each form sent through it is a job application, kept apart from candidates until staff act.
 */
export const JOB_APPLICATION_MANAGE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];
/**
 * Who reads applications: the managers and the people assigned to the requirement (data scope in the API). The same roles find
 * every other application of the agency as a limited row: name, job, call status, picker and aligned client (T-2517).
 */
export const JOB_APPLICATION_READ_ROLES = [...JOB_APPLICATION_MANAGE_ROLES, "TL", "RECRUITER"] as const satisfies readonly Role[];

export function canManageJobApplications(role: Role): boolean {
  return JOB_APPLICATION_MANAGE_ROLES.some((r) => r === role);
}

export const JOB_APPLICATION_NAME_MAX = 120;
export const JOB_APPLICATION_SKILLS_MAX = 500;
export const JOB_APPLICATION_NOTE_MAX = 1000;
export const JOB_APPLICATION_SOURCE_MAX = 40;
/** Longest staff remark on an application (T-1737, FLOW-021). */
export const JOB_APPLICATION_REMARK_MAX = 500;
/** Years of experience an applicant may state, 0 for a fresher (T-1738, FLOW-022; the form text and range await Owner sign-off, D-1741). */
export const JOB_APPLICATION_EXPERIENCE_MAX_YEARS = 60;
/**
 * Longest optional profile answers on the public form (T-2481, Book1 Application sheet). Each equals the candidate field
 * it is copied to on conversion (currentLocation 80, education 120, sector 80, currentCompany 120), so a carried value
 * always fits the candidate.
 */
export const JOB_APPLICATION_LOCATION_MAX = 80;
export const JOB_APPLICATION_QUALIFICATION_MAX = 120;
export const JOB_APPLICATION_INDUSTRY_MAX = 80;
export const JOB_APPLICATION_COMPANY_MAX = 120;
/** The source of an application that came with no `source` or `utm_source`. */
export const JOB_APPLICATION_DIRECT_SOURCE = "direct";

/** Where applications are expected to come from (FLOW-019, T-1716): the tag stored and the label staff read. */
export const APPLICATION_SOURCES = ["website", "whatsapp", "facebook", "instagram", "shared-link"] as const;
export type ApplicationSource = (typeof APPLICATION_SOURCES)[number];
export const APPLICATION_SOURCE_LABEL: Record<ApplicationSource, string> = {
  website: "Website",
  whatsapp: "WhatsApp",
  facebook: "Facebook",
  instagram: "Instagram",
  "shared-link": "Shared Link",
};
/** Spellings that mean one of the expected sources (`?source=fb`, `utm_source=wa`). */
const SOURCE_ALIASES: Record<string, ApplicationSource> = {
  web: "website",
  site: "website",
  career: "website",
  careers: "website",
  wa: "whatsapp",
  "whats-app": "whatsapp",
  fb: "facebook",
  ig: "instagram",
  insta: "instagram",
  share: "shared-link",
  shared: "shared-link",
  link: "shared-link",
  "shared_link": "shared-link",
};

/** The label of a stored source: the expected five by name, any other tag as it is. */
export function applicationSourceLabel(source: string): string {
  return (APPLICATION_SOURCE_LABEL as Record<string, string>)[source] ?? source;
}

/**
 * A source tag from the link, stored lower-case. The expected five (and their short spellings) map to one tag each;
 * any other tag (`linkedin`) is kept. Odd characters become a dash instead of losing the tag; only nothing at all
 * (or nothing usable) counts as direct.
 */
export function cleanApplicationSource(value: string | null | undefined): string {
  const raw = (value ?? "").trim().toLowerCase().replace(/\s+/g, "-");
  const v = raw
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, JOB_APPLICATION_SOURCE_MAX)
    .replace(/-+$/g, "");
  if (!v) return JOB_APPLICATION_DIRECT_SOURCE;
  return SOURCE_ALIASES[v] ?? v;
}

/** The path a candidate opens: the origin is the web app's, the token the requirement's. */
export function applyLinkPath(token: string, source?: string): string {
  return source ? `/apply/${token}?source=${encodeURIComponent(source)}` : `/apply/${token}`;
}

/**
 * Call status of an application (T-2472, Book1 Application sheet, D-22472): the four outcomes the team logs after calling
 * an applicant, a subset of the contact outcomes (`CONTACTED` reads Connected), so one Postgres enum and one label map
 * serve both. Each change is a row with who, when, from and to.
 */
export const APPLICATION_CALL_STATUSES = ["NOT_CONNECTED", "CONTACTED", "INTERESTED", "NOT_INTERESTED"] as const satisfies readonly ContactOutcome[];
export type ApplicationCallStatus = (typeof APPLICATION_CALL_STATUSES)[number];
export const APPLICATION_CALL_STATUS_LABEL: Record<ApplicationCallStatus, string> = {
  NOT_CONNECTED: CONTACT_OUTCOME_LABEL.NOT_CONNECTED,
  CONTACTED: CONTACT_OUTCOME_LABEL.CONTACTED,
  INTERESTED: CONTACT_OUTCOME_LABEL.INTERESTED,
  NOT_INTERESTED: CONTACT_OUTCOME_LABEL.NOT_INTERESTED,
};
export function isApplicationCallStatus(value: unknown): value is ApplicationCallStatus {
  return APPLICATION_CALL_STATUSES.some((s) => s === value);
}
/** The list filter: one of the statuses, or `none` for applications nobody has called yet. */
export const APPLICATION_CALL_STATUS_NONE = "none";
export const APPLICATION_CALL_STATUS_FILTERS = [...APPLICATION_CALL_STATUSES, APPLICATION_CALL_STATUS_NONE] as const;
export type ApplicationCallStatusFilter = (typeof APPLICATION_CALL_STATUS_FILTERS)[number];
/** Longest note on one call status change (same as the remark). */
export const JOB_APPLICATION_CALL_NOTE_MAX = JOB_APPLICATION_REMARK_MAX;
