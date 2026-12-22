import type { QueryClient } from "@tanstack/react-query";

type Invalidator = Pick<QueryClient, "invalidateQueries">;

/** The dashboard's query key. `QueryProvider` marks it stale after every successful write (T-718), so a screen that counts things never shows a number from before the write. */
export const DASHBOARD_KEY = ["dashboard"] as const;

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

/** Marks every staff option list stale (prefix match). Part of `invalidateEmployees`. */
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
 * - `useReport` (reports): ["reports", kind, params]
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
  ["reports"],
  ["leads", "channels"],
  ["requirements", "pipeline"],
  ["requirements", "inventory"],
] as const;

/** Marks every list that shows or counts a submission's stage stale. Fire and forget: the caller does not wait for refetches. */
export function invalidateStageDependents(queryClient: Invalidator) {
  for (const queryKey of STAGE_DEPENDENT_KEYS) void queryClient.invalidateQueries({ queryKey });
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

/** After a check-in, break, import or leave decision: the directory and the profile show today's status. */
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
