import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import {
  DASHBOARD_KEY,
  REPORTS_KEY,
  invalidateAttendance,
  invalidateClients,
  invalidateEarnings,
  invalidateEmployees,
  invalidateFinance,
  invalidatePayroll,
  invalidateStaffOptions,
  invalidateStageDependents,
  invalidateTimesheets,
} from "./query-keys";

describe("invalidateStaffOptions", () => {
  it("invalidates the prefix of every option list built from the employee list", async () => {
    const invalidateQueries = vi.fn((_filters: unknown) => Promise.resolve());
    await invalidateStaffOptions({ invalidateQueries } as Pick<QueryClient, "invalidateQueries">);
    expect(invalidateQueries.mock.calls.map(([filters]) => filters)).toEqual([
      { queryKey: ["requirements", "staff"] },
      { queryKey: ["clients", "managers"] },
      { queryKey: ["vendors", "managers"] },
      { queryKey: ["candidates", "owners"] },
      { queryKey: ["tasks", "assignees"] },
      { queryKey: ["performance", "recipients"] },
      { queryKey: ["onboarding-owner"] },
      { queryKey: ["clients", "onboarding-owners"] },
    ]);
  });
});

describe("invalidateStageDependents", () => {
  it("marks every module that shows a submission stale, by its whole slug", async () => {
    const invalidateQueries = vi.fn((_filters: unknown) => Promise.resolve());
    await invalidateStageDependents({ invalidateQueries } as Pick<QueryClient, "invalidateQueries">);
    const keys = invalidateQueries.mock.calls.map(([filters]) => (filters as { queryKey: string[] }).queryKey);
    expect(keys.every((key) => key.length === 1)).toBe(true);
    expect(keys.map(([slug]) => slug)).toEqual(
      expect.arrayContaining(["candidates", "requirements", "interviews", "lineups", "joinings", "job-applications", "submission-picker", "follow-ups", "leads", "vendors", "clients", "invoices", "payments", "incentives", "performance", "reports"]),
    );
  });

  it("makes the requirement list, the client tracker and the candidate list stale in a real client", async () => {
    const client = new QueryClient();
    const seen = [["requirements", "list", {}], ["requirements", "detail", "r1"], ["requirements", "client-tracker", {}], ["candidates", "list", {}], ["candidates", "partner-applications", "nav-badge"], ["lineups", {}]];
    for (const key of seen) client.setQueryData(key, 1);
    client.setQueryData(["tasks", "list"], 1);
    await invalidateStageDependents(client);
    expect(seen.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual(seen.map(() => true));
    expect(client.getQueryState(["tasks", "list"])?.isInvalidated).toBe(false);
  });
});

describe("invalidateFinance", () => {
  it("invalidates every module that shows what an invoice owes or whether a joining is billed", async () => {
    const invalidateQueries = vi.fn((_filters: unknown) => Promise.resolve());
    await invalidateFinance({ invalidateQueries } as Pick<QueryClient, "invalidateQueries">);
    expect(invalidateQueries.mock.calls.map(([filters]) => filters)).toEqual([
      { queryKey: ["invoices"] },
      { queryKey: ["payments"] },
      { queryKey: ["joinings"] },
      { queryKey: ["lineups"] },
      { queryKey: ["incentives"] },
      { queryKey: ["clients"] },
      { queryKey: ["payroll-profitability"] },
      { queryKey: ["payroll-funding"] },
      { queryKey: ["reports"] },
      { queryKey: ["dashboard"] },
    ]);
  });
});

describe("REPORTS_KEY", () => {
  it("is the prefix of every report query (T-2507)", () => {
    expect(REPORTS_KEY).toEqual(["reports"]);
  });
});

describe("DASHBOARD_KEY", () => {
  it("is the dashboard slug", () => {
    expect(DASHBOARD_KEY).toEqual(["dashboard"]);
  });
});

describe("invalidateClients (T-2507)", () => {
  it("refreshes every page with a name, a fee or a due day of the client (T-2508)", async () => {
    const invalidateQueries = vi.fn((_filters: unknown) => Promise.resolve());
    await invalidateClients({ invalidateQueries } as Pick<QueryClient, "invalidateQueries">);
    expect(invalidateQueries.mock.calls.map(([filters]) => (filters as { queryKey: string[] }).queryKey.join("."))).toEqual([
      "clients",
      "client-picker",
      "requirements",
      "requirement-picker",
      "invoices",
      "joinings",
      "lineups",
      "payroll-profitability",
      "payroll-funding",
    ]);
  });
});

describe("the invalidation helper of each people module (T-2507)", () => {
  const STAFF = ["requirements.staff", "clients.managers", "vendors.managers", "candidates.owners", "tasks.assignees", "performance.recipients", "onboarding-owner", "clients.onboarding-owners"];
  const COST = ["cost-sheet", "payroll-profitability", "payroll-funding"];
  const TIMESHEETS = ["timesheets", "invoices.staffing-sites", "invoices.staffing-bulk", "clients.commercial", ...COST];

  it.each([
    ["payroll", invalidatePayroll, ["payroll", "my-payslips", "incentives", "employees.deployment-detail", ...COST]],
    ["payout or incentive", invalidateEarnings, ["incentives", "payments", "vendors", "joinings", "lineups", "payroll", "my-payslips"]],
    ["attendance", invalidateAttendance, ["attendance", "employees"]],
    ["timesheets", invalidateTimesheets, TIMESHEETS],
    ["employees", invalidateEmployees, ["employees", "attendance", "payroll", "incentives", ...TIMESHEETS, ...STAFF]],
  ])("a %s write marks every page that shows it stale", async (_, invalidate, keys) => {
    const invalidateQueries = vi.fn((_filters: { queryKey: readonly string[] }) => Promise.resolve());
    await invalidate({ invalidateQueries } as unknown as Pick<QueryClient, "invalidateQueries">);
    expect(invalidateQueries.mock.calls.map(([filters]) => filters.queryKey.join("."))).toEqual(keys);
  });
});
