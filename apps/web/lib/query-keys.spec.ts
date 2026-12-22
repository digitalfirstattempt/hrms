import { QueryClient } from "@tanstack/react-query";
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
