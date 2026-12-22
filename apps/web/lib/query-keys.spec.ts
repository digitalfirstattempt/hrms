import type { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { COUNTED_EVERYWHERE_KEYS, DASHBOARD_KEY, invalidateStaffOptions, invalidateStageDependents } from "./query-keys";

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
      { queryKey: ["leads", "channels"] },
      { queryKey: ["requirements", "pipeline"] },
      { queryKey: ["requirements", "inventory"] },
    ]);
  });
});

describe("COUNTED_EVERYWHERE_KEYS", () => {
  it("is the dashboard and the reports (T-2507)", () => {
    expect(COUNTED_EVERYWHERE_KEYS).toEqual([["dashboard"], ["reports"]]);
  });
});

describe("DASHBOARD_KEY", () => {
  it("is the dashboard slug", () => {
    expect(DASHBOARD_KEY).toEqual(["dashboard"]);
  });
});
