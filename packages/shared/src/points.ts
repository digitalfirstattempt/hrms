import type { AppSettingKey } from "./app-settings.js";

/**
 * Points and activity badges (T-813, D-141): a person's monthly score is counted from live pipeline data, never
 * stored. The API counts; the web app only shows what it returns.
 */

/** What earns points, in the order they are shown. */
export const POINT_KINDS = ["submission", "interview", "selection", "joining"] as const;
export type PointKind = (typeof POINT_KINDS)[number];

/** The words for each kind in a table header or a sentence. */
export const POINT_LABEL: Record<PointKind, { one: string; many: string }> = {
  submission: { one: "submission", many: "submissions" },
  interview: { one: "interview", many: "interviews" },
  selection: { one: "selection", many: "selections" },
  joining: { one: "joining", many: "joinings" },
};

/** The Owner setting (`APP_SETTINGS`) that holds the points for each kind. */
export const POINT_SETTING_KEY = {
  submission: "performance.pointsPerSubmission",
  interview: "performance.pointsPerInterview",
  selection: "performance.pointsPerSelection",
  joining: "performance.pointsPerJoining",
} as const satisfies Record<PointKind, AppSettingKey>;

/** Points per counted item, for each kind. */
export type PointValues = Record<PointKind, number>;

/** How many of each kind a person has in a month. */
export type PointCounts = Record<PointKind, number>;

/** The score: each count times its points. */
export function monthlyScore(counts: PointCounts, points: PointValues): number {
  return POINT_KINDS.reduce((sum, kind) => sum + counts[kind] * points[kind], 0);
}

/** How many joinings in one month earn the "5 joinings in a month" badge. */
export const JOININGS_IN_MONTH_BADGE = 5;

/** The activity badges. Derived from a month's data each time they are asked for; nothing is stored. */
export const ACTIVITY_BADGES = {
  FIRST_JOINING: {
    label: "First joining",
    description: "Their first ever joining is dated in this month.",
  },
  FIVE_JOININGS: {
    label: `${JOININGS_IN_MONTH_BADGE} joinings in a month`,
    description: `${JOININGS_IN_MONTH_BADGE} or more joinings dated in this month.`,
  },
  TOP_OF_MONTH: {
    label: "Top of the month",
    description: "The highest score of the group in this month, with at least 1 point. A tie shares it.",
  },
} as const;

export const ACTIVITY_BADGE_CODES = Object.keys(ACTIVITY_BADGES) as ActivityBadgeCode[];
export type ActivityBadgeCode = keyof typeof ACTIVITY_BADGES;

/**
 * The badges one person holds for a month, from the facts each rule reads:
 * - `joinings`: their joinings dated in the month;
 * - `joinedBefore`: their joinings dated before the month;
 * - `score` and `topScore`: their score and the highest score in their group.
 * Pure, so the API and its tests share the one rule. Returned in `ACTIVITY_BADGE_CODES` order.
 */
export function activityBadges(input: { joinings: number; joinedBefore: number; score: number; topScore: number }): ActivityBadgeCode[] {
  const held: ActivityBadgeCode[] = [];
  if (input.joinings >= 1 && input.joinedBefore === 0) held.push("FIRST_JOINING");
  if (input.joinings >= JOININGS_IN_MONTH_BADGE) held.push("FIVE_JOININGS");
  if (input.score >= 1 && input.score === input.topScore) held.push("TOP_OF_MONTH");
  return held;
}
