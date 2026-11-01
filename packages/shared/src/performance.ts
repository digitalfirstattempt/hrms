import { MANAGEMENT_ROLES, SCHEDULING_ROLES, type Role } from "./roles.js";
import { STAGES } from "./stages.js";

/**
 * Performance (T-405, D-055): monthly targets, the leaderboard and manual rewards. The API counts every number
 * from submissions and the stage log; the web app only shows what it returns.
 */

/** Who sets a recruiter's monthly target and opens the leaderboard: Owner, Manager and Team Lead (inside their scope). */
export const TARGET_WRITE_ROLES = SCHEDULING_ROLES;

export function canSetTargets(role: Role): boolean {
  return TARGET_WRITE_ROLES.some((r) => r === role);
}

/** Who gives a reward: Owner and Manager (inside their scope). Everyone but Accounts reads their own. */
export const REWARD_WRITE_ROLES = MANAGEMENT_ROLES;

export function canGrantRewards(role: Role): boolean {
  return REWARD_WRITE_ROLES.some((r) => r === role);
}

/** Who can be given a reward: Team Leads and Recruiters. Only recruiters are ranked and get targets. */
export const REWARD_RECIPIENT_ROLES = ["TL", "RECRUITER"] as const satisfies readonly Role[];

/** The largest monthly target of either kind. 0 means "no target" for that measure. */
export const MAX_MONTHLY_TARGET = 10_000;

/** The largest daily target of either kind (T-817). 0 means "no target" for that measure. */
export const MAX_DAILY_TARGET = 500;

/** The largest team target of either kind (T-817): a team adds up its recruiters' months. */
export const MAX_TEAM_TARGET = 100_000;

export const MAX_REWARD_TITLE = 80;
export const MAX_REWARD_NOTE = 500;
/** The most characters an optional gift text may have (T-815). */
export const MAX_REWARD_GIFT = 200;

/**
 * Where a reward's gift is (T-815, D-141): Given, then the recipient marks it Claimed, then the person who gave it marks it
 * Handed over; only in this order. The API's Prisma enum `RewardStatus` uses this list. A reward with no gift stays Given.
 */
export const REWARD_STATUSES = ["GIVEN", "CLAIMED", "HANDED_OVER"] as const;
export type RewardStatus = (typeof REWARD_STATUSES)[number];

export const REWARD_STATUS_LABEL: Record<RewardStatus, string> = {
  GIVEN: "Given",
  CLAIMED: "Claimed",
  HANDED_OVER: "Handed over",
};

/** Who opens "My performance" (T-782, F-068): the people who work the pipeline themselves, each on their own numbers. */
export const MY_PERFORMANCE_ROLES = ["MANAGER", "TL", "RECRUITER"] as const satisfies readonly Role[];

/**
 * The funnel's steps, in order: every stage but Dropped. Dropped is a way out of the funnel, counted on its own.
 * `STAGES` stays the one list; this only leaves one out.
 */
export const FUNNEL_STAGES = STAGES.filter((s) => s !== "DROPPED");
export type FunnelStage = (typeof FUNNEL_STAGES)[number];

/**
 * The one rule behind "strengths" and "weak areas" (T-782, D-118). For each step of the funnel a person's stage
 * conversion (of their submissions that reached the step before, the share that reached this one) is set against the
 * team's pooled conversion for the same step:
 * - at least `MARGIN_POINTS` percentage points above the team: a strength;
 * - at least `MARGIN_POINTS` below: a weak area;
 * - in between: on par;
 * - fewer than `MIN_SAMPLE` submissions on either side of the comparison, or fewer than `MIN_PEERS` colleagues: not enough data.
 * The team is the people of the same role who report to the same person, the caller left out.
 */
export const MY_PERFORMANCE_RULE = { MARGIN_POINTS: 10, MIN_SAMPLE: 5, MIN_PEERS: 2 } as const;

export const CONVERSION_VERDICTS = ["STRENGTH", "WEAK", "ON_PAR", "NOT_ENOUGH_DATA"] as const;
export type ConversionVerdict = (typeof CONVERSION_VERDICTS)[number];

/**
 * A step's verdict from the two conversions. `ownFrom` / `teamFrom` are how many submissions had reached the step
 * before (the denominators), `ownRate` / `teamRate` are in percent. Pure so the API and its tests share it.
 */
export function conversionVerdict(input: { ownFrom: number; ownTo: number; teamFrom: number; teamTo: number; peers: number }): ConversionVerdict {
  const { MARGIN_POINTS, MIN_SAMPLE, MIN_PEERS } = MY_PERFORMANCE_RULE;
  if (input.peers < MIN_PEERS || input.ownFrom < MIN_SAMPLE || input.teamFrom < MIN_SAMPLE) return "NOT_ENOUGH_DATA";
  // The gap in points is 100 * diff / scale; compared in whole numbers so a gap of exactly the margin never flips on rounding.
  const diff = input.ownTo * input.teamFrom - input.teamTo * input.ownFrom;
  const scale = input.ownFrom * input.teamFrom;
  if (diff * 100 >= MARGIN_POINTS * scale) return "STRENGTH";
  if (diff * 100 <= -MARGIN_POINTS * scale) return "WEAK";
  return "ON_PAR";
}
