import type { QueryClient } from "@tanstack/react-query";

type Invalidator = Pick<QueryClient, "invalidateQueries">;

/** The dashboard's query key. `QueryProvider` marks it stale after every successful write (T-718), so a screen that counts things never shows a number from before the write. */
export const DASHBOARD_KEY = ["dashboard"] as const;

/**
 * Pages that count every module's records: the dashboard and Reports (T-2507). `QueryProvider` marks them stale after
 * every successful write, so neither shows a number from before it.
 */
export const COUNTED_EVERYWHERE_KEYS = [DASHBOARD_KEY, ["reports"]] as const;

/**
 * Option lists of people, each a key prefix owned by another module's hook (T-718):
 * - `useRecruitingStaff` (requirements/_components/queries.ts): ["requirements", "staff", "TL" | "RECRUITER"]
 * - `useManagerOptions` (clients): ["clients", "managers"]
 * - `useManagerOptions` (vendors): ["vendors", "managers"]
 * - `useOwnerOptions` (candidates): ["candidates", "owners"]
 * - `useAssignees` (tasks): ["tasks", "assignees", q, pageSize]
 * - `useRecipients` (performance): ["performance", "recipients", q]
 * These are literals, not imports: a module's `_components` is private. Keep them in step with the hooks;
 * a renamed key there stops refreshing here and no test notices.
 */
export const STAFF_OPTION_KEYS = [
  ["requirements", "staff"],
  ["clients", "managers"],
  ["vendors", "managers"],
  ["candidates", "owners"],
  ["tasks", "assignees"],
  ["performance", "recipients"],
] as const;

/** Marks every staff option list stale (prefix match). Call it after a person is created or edited. */
export function invalidateStaffOptions(queryClient: Invalidator) {
  return Promise.all(STAFF_OPTION_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}

/**
 * Lists outside the pipeline that show or count a submission's stage (T-718); same rule on the literals:
 * - `useBillableJoinings` (invoices): ["invoices", "billable", params]
 * - `useJoinings`: ["joinings", ...] and `useInterviews` (lib/interviews.ts): ["interviews", ...]
 * - `SubmissionPicker` (components/patterns): ["submission-picker", { stage, q }]
 * - `useVendorPerformance`: ["vendors", "performance", params] (shortlisted and placed come from stages)
 * - `useLeaderboard` (performance): ["performance", "leaderboard", params]
 * - `useLeadChannels` (leads): ["leads", "channels", params] (submissions and joinings per channel)
 * - `useRequirementPipeline` (requirements): ["requirements", "pipeline", id, ...] (a requirement's candidates by stage, T-794)
 * - `useVacancyInventory` (requirements): ["requirements", "inventory", page] (filled vacancies follow Joined, T-838)
 */
export const STAGE_DEPENDENT_KEYS = [
  ["invoices", "billable"],
  ["joinings"],
  ["interviews"],
  ["submission-picker"],
  ["vendors", "performance"],
  ["performance", "leaderboard"],
  ["leads", "channels"],
  ["requirements", "pipeline"],
  ["requirements", "inventory"],
] as const;

/** Marks every list that shows or counts a submission's stage stale. Fire and forget: the caller does not wait for refetches. */
export function invalidateStageDependents(queryClient: Invalidator) {
  for (const queryKey of STAGE_DEPENDENT_KEYS) void queryClient.invalidateQueries({ queryKey });
}
