import type { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import {
  DASHBOARD_KEY,
  invalidateAttendance,
  invalidateEmployees,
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
    ]);
  });
});

describe("invalidateStageDependents", () => {
  it("invalidates every list that shows or counts a submission's stage", () => {
    const invalidateQueries = vi.fn((_filters: unknown) => Promise.resolve());
    invalidateStageDependents({ invalidateQueries } as Pick<QueryClient, "invalidateQueries">);
    expect(invalidateQueries.mock.calls.map(([filters]) => filters)).toEqual([
      { queryKey: ["invoices", "billable"] },
      { queryKey: ["joinings"] },
      { queryKey: ["interviews"] },
      { queryKey: ["submission-picker"] },
      { queryKey: ["vendors", "performance"] },
      { queryKey: ["performance", "leaderboard"] },
      { queryKey: ["reports"] },
      { queryKey: ["leads", "channels"] },
      { queryKey: ["requirements", "pipeline"] },
      { queryKey: ["requirements", "inventory"] },
    ]);
  });
});

describe("DASHBOARD_KEY", () => {
  it("is the dashboard slug", () => {
    expect(DASHBOARD_KEY).toEqual(["dashboard"]);
  });
});

describe("the invalidation helper of each people module (T-2507)", () => {
  const STAFF = ["requirements.staff", "clients.managers", "vendors.managers", "candidates.owners", "tasks.assignees", "performance.recipients"];
  const COST = ["cost-sheet", "payroll-profitability", "payroll-funding"];
  const TIMESHEETS = ["timesheets", "invoices.staffing-sites", "invoices.staffing-bulk", "clients.commercial", ...COST];

  it.each([
    ["payroll", invalidatePayroll, ["payroll", "my-payslips", "incentives", "employees.deployment-detail", ...COST]],
    ["attendance", invalidateAttendance, ["attendance", "employees"]],
    ["timesheets", invalidateTimesheets, TIMESHEETS],
    ["employees", invalidateEmployees, ["employees", "attendance", "payroll", "incentives", ...TIMESHEETS, ...STAFF]],
  ])("a %s write marks every page that shows it stale", async (_, invalidate, keys) => {
    const invalidateQueries = vi.fn((_filters: { queryKey: readonly string[] }) => Promise.resolve());
    await invalidate({ invalidateQueries } as unknown as Pick<QueryClient, "invalidateQueries">);
    expect(invalidateQueries.mock.calls.map(([filters]) => filters.queryKey.join("."))).toEqual(keys);
  });
});
