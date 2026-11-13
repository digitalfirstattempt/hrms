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
/** The source of an application that came with no `source` or `utm_source`. */
export const JOB_APPLICATION_DIRECT_SOURCE = "direct";

/** A source tag from the link: lower-case letters, digits, dot, dash, underscore. Anything else counts as direct. */
export function cleanApplicationSource(value: string | null | undefined): string {
  const v = (value ?? "").trim().toLowerCase();
  return /^[a-z0-9._-]+$/.test(v) && v.length <= JOB_APPLICATION_SOURCE_MAX ? v : JOB_APPLICATION_DIRECT_SOURCE;
}

/** The path a candidate opens: the origin is the web app's, the token the requirement's. */
export function applyLinkPath(token: string, source?: string): string {
  return source ? `/apply/${token}?source=${encodeURIComponent(source)}` : `/apply/${token}`;
}
