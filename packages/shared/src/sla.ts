import { RECRUITING_ROLES, type Role } from "./roles.js";

/**
 * Recruitment SLA clocks (T-889, F-156, D-198). Each clock starts on an event and runs until the next
 * step happens; the API works out where each one stands from existing records and stores no clock:
 * - `FEEDBACK`: an interview's start time until its outcome is recorded (it leaves SCHEDULED);
 * - `SHORTLIST`: a submission entering CV submitted until it moves on (the client's shortlist decision);
 * - `JOINING`: a submission entering Selected until it joins.
 * The targets are Owner settings `sla.feedbackHours`, `sla.shortlistHours` and `sla.joiningDays`.
 */
export const SLA_CLOCKS = ["FEEDBACK", "SHORTLIST", "JOINING"] as const;
export type SlaClock = (typeof SLA_CLOCKS)[number];

export const SLA_CLOCK_LABEL: Record<SlaClock, string> = {
  FEEDBACK: "Interview feedback",
  SHORTLIST: "Shortlist",
  JOINING: "Joining",
};

/** What a running clock is waiting for, as a short phrase for rows and notices. */
export const SLA_CLOCK_WAITING_FOR: Record<SlaClock, string> = {
  FEEDBACK: "interview feedback",
  SHORTLIST: "the client's shortlist decision",
  JOINING: "the candidate to join",
};

/** `BREACHED` once the clock is past its target; `ON_TRACK` while it is inside it. */
export const SLA_STATES = ["ON_TRACK", "BREACHED"] as const;
export type SlaState = (typeof SLA_STATES)[number];

export const SLA_STATE_LABEL: Record<SlaState, string> = {
  ON_TRACK: "On track",
  BREACHED: "Breached",
};

/**
 * Escalation (D-199): the first notice goes to the recruiter and their Team Lead when a clock passes its
 * target; when it passes this many times its target, the client's Manager and the Owner are told.
 */
export const SLA_ESCALATION_MULTIPLE = 2;

/** The clock a notice's `slaKey` (`level:clock:subject:start`) is about, or null for no key or one that names no clock. */
export function slaClockOfKey(slaKey: string | null): SlaClock | null {
  const clock = slaKey?.split(":")[1];
  return SLA_CLOCKS.find((c) => c === clock) ?? null;
}

/** Who opens the SLA tracker: the roles that work submissions. The API narrows rows by `submissionScope`. */
export const SLA_READ_ROLES = RECRUITING_ROLES;

export function canReadSla(role: Role): boolean {
  return SLA_READ_ROLES.some((r) => r === role);
}

/**
 * What a vendor sees of the SLA (T-1906, D-1736): only the clocks of its own submissions, as elapsed time against the
 * agency's target. Never the people (recruiter, Team Lead, Manager), the client, the job, the escalation level, how far past
 * the target a clock is, or any agency-wide count.
 */
export const VENDOR_SLA_STATE_LABEL: Record<SlaState, string> = {
  ON_TRACK: "Within target",
  BREACHED: "Past target",
};
