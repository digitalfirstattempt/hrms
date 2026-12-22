import type { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { DASHBOARD_KEY, REPORTS_KEY, invalidateClients, invalidateFinance, invalidateStaffOptions, invalidateStageDependents } from "./query-keys";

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
      { queryKey: ["vendors"] },
      { queryKey: ["mapped-vendors"] },
      { queryKey: ["payments", "vendor-payouts"] },
      { queryKey: ["performance", "leaderboard"] },
      { queryKey: ["leads", "channels"] },
      { queryKey: ["requirements", "pipeline"] },
      { queryKey: ["requirements", "inventory"] },
    ]);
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
      { queryKey: ["clients"] },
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
  it("refreshes the clients, the requirements that show them and the billable fees", async () => {
    const invalidateQueries = vi.fn((_filters: unknown) => Promise.resolve());
    await invalidateClients({ invalidateQueries } as Pick<QueryClient, "invalidateQueries">);
    expect(invalidateQueries.mock.calls.map(([filters]) => filters)).toEqual([{ queryKey: ["clients"] }, { queryKey: ["requirements"] }, { queryKey: ["invoices", "billable"] }]);
  });
});
