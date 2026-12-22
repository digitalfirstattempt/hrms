import type { QueryClient } from "@tanstack/react-query";

type Invalidator = Pick<QueryClient, "invalidateQueries">;

/** The dashboard's query key. `QueryProvider` marks it stale after every successful write (T-718), so a screen that counts things never shows a number from before the write. */
export const DASHBOARD_KEY = ["dashboard"] as const;

/** Every query of the Reports page, which counts every module's records. `QueryProvider` marks it stale after every successful write (T-2507). */
export const REPORTS_KEY = ["reports"] as const;

/**
 * Modules that show what an invoice owes, what was paid or whether a joining is billed (T-2507); literals, same rule as below:
 * - ["invoices"]: list, sheet, billable, billing due, collections, aging, notes, disputes, write-offs, deposits, drafts
 * - ["payments"]: tiles, outstanding, receipts; ["joinings"]: Billed badge; ["clients"]: billing figures; ["reports"]
 */
export const FINANCE_KEYS = [["invoices"], ["payments"], ["joinings"], ["clients"], ["reports"], DASHBOARD_KEY] as const;

/** Marks every screen with client money stale. Every write that raises, settles or voids an invoice calls it. */
export function invalidateFinance(queryClient: Invalidator) {
  return Promise.all(FINANCE_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}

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
 * - the vendors list, sheet and performance: ["vendors", ...] (a move to or out of Joined raises or cancels the payout, T-2507)
 * - `useMappedVendors`: ["mapped-vendors", "list", page, pageSize] and the Payments vendor payouts: ["payments", "vendor-payouts", params]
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
  ["vendors"],
  ["mapped-vendors"],
  ["payments", "vendor-payouts"],
  ["performance", "leaderboard"],
  ["leads", "channels"],
  ["requirements", "pipeline"],
  ["requirements", "inventory"],
] as const;

/** Marks every list that shows or counts a submission's stage stale. Fire and forget: the caller does not wait for refetches. */
export function invalidateStageDependents(queryClient: Invalidator) {
  for (const queryKey of STAGE_DEPENDENT_KEYS) void queryClient.invalidateQueries({ queryKey });
}

/**
 * Every list that shows a client's own values (T-2507), same rule on the literals: the clients module, the requirements
 * (`usePickerClients` and the job's client name, fee and payment terms) and `useBillableJoinings` (its expected fee follows
 * the client's terms). The dashboard refreshes after every write already.
 */
export const CLIENT_DEPENDENT_KEYS = [["clients"], ["requirements"], ["invoices", "billable"]] as const;

/** Marks every list that shows a client stale. Every write to a client, its terms, agreements or contacts calls it. */
export function invalidateClients(queryClient: Invalidator) {
  return Promise.all(CLIENT_DEPENDENT_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}
