import type { Role } from "./roles.js";

/**
 * Public job posting and applications (T-1645, FLOW-018 to FLOW-022, D-1190). A requirement can have an apply link
 * (`/apply/<token>`, no sign-in); each form sent through it is a job application, kept apart from candidates until staff act.
 */
export const JOB_APPLICATION_MANAGE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];
/** Who reads applications: the managers and the people assigned to the requirement (data scope in the API). */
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
