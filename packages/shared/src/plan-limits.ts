/**
 * Feature and usage limits (T-824, F-091, D-730 to D-734). Each plan of the catalogue caps five things; `null` on the
 * plan means no cap. Seats, branches and storage are counted live from the agency's own rows; AI and API calls are
 * counted per calendar month (UTC). The API's `LimitsService` is the one place that checks them.
 */

export const LIMIT_KINDS = ["SEATS", "BRANCHES", "STORAGE_BYTES", "AI_CALLS", "API_CALLS"] as const;
export type LimitKind = (typeof LIMIT_KINDS)[number];

/** The kinds that are counted per month and kept in `agency_usage` (Prisma enum `UsageKind`). */
export const METERED_KINDS = ["AI_CALLS", "API_CALLS"] as const satisfies readonly LimitKind[];
export type MeteredKind = (typeof METERED_KINDS)[number];

export const LIMIT_KIND_LABEL: Record<LimitKind, string> = {
  SEATS: "Seats",
  BRANCHES: "Branches",
  STORAGE_BYTES: "Storage",
  AI_CALLS: "AI requests this month",
  API_CALLS: "API calls this month",
};

/** The error `code` both apps match on when a write would pass the plan's cap (HTTP 402). */
export const PLAN_LIMIT_REACHED = "PLAN_LIMIT_REACHED";

/** Plan storage is set in whole mebibytes. */
export const BYTES_PER_MB = 1024 * 1024;

/** The sentence that tells the Owner what was refused and what to do. `limit` is bytes for storage. */
export function planLimitMessage(kind: LimitKind, limit: number): string {
  switch (kind) {
    case "SEATS":
      return `Your plan allows ${limit} ${limit === 1 ? "seat" : "seats"} and all are in use. Archive someone or upgrade your plan.`;
    case "BRANCHES":
      return `Your plan allows ${limit} ${limit === 1 ? "branch" : "branches"} and all are in use. Reuse an existing branch or upgrade your plan.`;
    case "STORAGE_BYTES":
      return `Your plan allows ${Math.round(limit / BYTES_PER_MB)} MB of files and this upload would pass it. Remove a file or upgrade your plan.`;
    case "AI_CALLS":
      return `Your plan allows ${limit} AI requests a month and they are used up. They reset next month, or upgrade your plan.`;
    case "API_CALLS":
      return `Your plan allows ${limit} API calls a month and they are used up. They reset next month, or upgrade your plan.`;
  }
}

/** The two levels of a limit the Owner is told about (T-1574, D-814): 80 percent used, and the cap itself. */
export const LIMIT_NOTICE_LEVELS = [80, 100] as const;
export type LimitNoticeLevel = (typeof LIMIT_NOTICE_LEVELS)[number];

/** The notice level `used` has reached against `limit` (null = no cap): 100 at or past the cap, 80 from four fifths, else null. */
export function limitNoticeLevel(used: number, limit: number | null): LimitNoticeLevel | null {
  if (limit === null) return null;
  if (used >= limit) return 100;
  return used * 5 >= limit * 4 ? 80 : null;
}

/** The sentence of the bell notice and the Subscription page banner. `limit` and `used` are bytes for storage. */
export function limitNoticeMessage(kind: LimitKind, level: LimitNoticeLevel, used: number, limit: number): string {
  const fmt = (n: number) => (kind === "STORAGE_BYTES" ? `${Math.round((n / BYTES_PER_MB) * 10) / 10} MB` : String(n));
  const label = LIMIT_KIND_LABEL[kind];
  return level === 100
    ? `${label}: your plan's limit of ${fmt(limit)} is reached. Upgrade your plan to add more.`
    : `${label}: ${fmt(used)} of ${fmt(limit)} used (80 percent or more). Upgrade your plan before it runs out.`;
}
