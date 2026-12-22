import type { QueryClient } from "@tanstack/react-query";

type Invalidator = Pick<QueryClient, "invalidateQueries">;

/** The dashboard's query key. `QueryProvider` marks it stale after every successful write (T-718), so a screen that counts things never shows a number from before the write. */
export const DASHBOARD_KEY = ["dashboard"] as const;

/** The "Focus today" card (`GET /assistant/suggestions`). */
export const SUGGESTIONS_KEY = ["ai", "suggestions"] as const;

/** Every query of the Reports page, which counts every module's records. `QueryProvider` marks it stale after every successful write (T-2507). */
export const REPORTS_KEY = ["reports"] as const;

/**
 * Modules that show what an invoice owes, what was paid or whether a joining is billed (T-2507); literals, same rule as below:
 * - ["invoices"]: list, sheet, billable, billing due, collections, aging, notes, disputes, write-offs, deposits, drafts
 * - ["payments"]: tiles, outstanding, receipts; ["joinings"], ["lineups"]: Billed badge; ["clients"]: billing figures
 * - ["incentives"]: one waits for the client's payment; Profitability and the funding forecast count invoices and receipts
 * - ["reports"]
 */
export const FINANCE_KEYS = [
  ["invoices"],
  ["payments"],
  ["joinings"],
  ["lineups"],
  ["incentives"],
  ["clients"],
  ["payroll-profitability"],
  ["payroll-funding"],
  ["reports"],
  DASHBOARD_KEY,
] as const;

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
 * - `useDefaultOnboardingOwnerOptions` (settings): ["onboarding-owner", "options"]; `useOnboardingOwnerOptions` (clients)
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
  ["onboarding-owner"],
  ["clients", "onboarding-owners"],
] as const;

/** Marks every staff option list stale (prefix match). Part of `invalidateEmployees`. */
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
 * Every list that shows a client's own values (T-2507, T-2508), same rule on the literals: the clients module and pickers,
 * the requirements (client name, fee and payment terms), and the screens with a fee, a billing day or a due day worked out
 * from the client's terms: invoices (billable, billing due, staffing), joinings, Lineups, Profitability and the funding
 * forecast. The dashboard refreshes after every write already.
 */
export const CLIENT_DEPENDENT_KEYS = [
  ["clients"],
  ["client-picker"],
  ["requirements"],
  ["requirement-picker"],
  ["invoices"],
  ["joinings"],
  ["lineups"],
  ["payroll-profitability"],
  ["payroll-funding"],
] as const;

/** Marks every list that shows a client stale. Every write to a client, its terms, sites, extras, agreements or contacts calls it. */
export function invalidateClients(queryClient: Invalidator) {
  return Promise.all(CLIENT_DEPENDENT_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}

/**
 * One write often changes a page of another module, and a read stays fresh for 30 seconds, so every module has one
 * invalidation helper that names all of them (T-2507). Same rule on the literals: a key here is a prefix owned by a hook of
 * that module.
 */
const refresh = (queryClient: Invalidator, keys: readonly (readonly string[])[]) =>
  Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));

/** The pages worked out from payslips, settlements and timesheets: Cost Sheet, Profitability and the payroll funding forecast. */
const COST_KEYS = [["cost-sheet"], ["payroll-profitability"], ["payroll-funding"]] as const;

/** After a payroll run, a void or a payment: a run also pays incentives, and the person reads it all on My payslips. */
export const PAYROLL_DEPENDENT_KEYS = [["payroll"], ["my-payslips"], ["incentives"], ["employees", "deployment-detail"], ...COST_KEYS] as const;
export function invalidatePayroll(queryClient: Invalidator) {
  return refresh(queryClient, PAYROLL_DEPENDENT_KEYS);
}

/**
 * After a vendor payout, a vendor agreement or an incentive changes (T-2508): Joinings and Lineups show both amounts and
 * their status per placement, the vendor's page its payouts, and an incentive paid on a payslip shows there.
 */
export const EARNING_DEPENDENT_KEYS = [["incentives"], ["payments"], ["vendors"], ["joinings"], ["lineups"], ["payroll"], ["my-payslips"]] as const;
export function invalidateEarnings(queryClient: Invalidator) {
  return refresh(queryClient, EARNING_DEPENDENT_KEYS);
}

/** After a check-in, break, import or leave decision, or a change of the leave policy, a holiday, the weekly offs, a shift or an attendance rule: the directory and the profile show today's status. */
export const ATTENDANCE_DEPENDENT_KEYS = [["attendance"], ["employees"]] as const;
export function invalidateAttendance(queryClient: Invalidator) {
  return refresh(queryClient, ATTENDANCE_DEPENDENT_KEYS);
}

/** After a timesheet changes: its approved days are what the client is billed for. */
export const TIMESHEET_DEPENDENT_KEYS = [["timesheets"], ["invoices", "staffing-sites"], ["invoices", "staffing-bulk"], ["clients", "commercial"], ...COST_KEYS] as const;
export function invalidateTimesheets(queryClient: Invalidator) {
  return refresh(queryClient, TIMESHEET_DEPENDENT_KEYS);
}

/** After a person, a salary, a deployment or a settlement changes: every list that names, places or pays them. */
export const EMPLOYEE_DEPENDENT_KEYS = [["employees"], ["attendance"], ["payroll"], ["incentives"], ...TIMESHEET_DEPENDENT_KEYS, ...STAFF_OPTION_KEYS] as const;
export function invalidateEmployees(queryClient: Invalidator) {
  return refresh(queryClient, EMPLOYEE_DEPENDENT_KEYS);
}
