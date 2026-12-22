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
 * Every module that shows, counts or bills a submission, its candidate or its interviews and joinings (T-718, T-2507).
 * Whole module slugs, never single lists: a new page of a module is covered without a change here, and only queries on
 * screen refetch. The dashboard is not listed: `QueryProvider` refreshes it after every write.
 */
export const STAGE_DEPENDENT_KEYS = [
  ["candidates"],
  ["requirements"],
  ["interviews"],
  ["lineups"],
  ["joinings"],
  ["job-applications"],
  ["submission-picker"],
  ["requirement-picker"],
  ["follow-ups"],
  ["leads"],
  ["vendors"],
  ["mapped-vendors"],
  ["clients"],
  ["invoices"],
  ["payments"],
  ["incentives"],
  ["performance"],
  ["reports"],
  ["sla"],
] as const;

/**
 * The one refresh after a write that changes a submission, its candidate, interview, joining, offer or replacement
 * (T-2507). Return it from the mutation's callback so the caller waits until what is on screen is fresh.
 * `submission-writes.spec.ts` fails when a hook that writes one of these does not call it.
 */
export function invalidateStageDependents(queryClient: Invalidator) {
  return Promise.all(STAGE_DEPENDENT_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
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
