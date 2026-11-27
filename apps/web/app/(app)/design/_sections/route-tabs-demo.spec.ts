import { navHref, navTabs } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { DEMO_ROUTE_NAV } from "./route-tabs-demo";

const NO_QUERY = { get: () => null };

describe("DEMO_ROUTE_NAV", () => {
  it("gives the design page a tab row with the first tab open", () => {
    const row = navTabs(DEMO_ROUTE_NAV, "/design", NO_QUERY);
    expect(row?.current.slug).toBe("design");
    expect(row?.tabs.map((t) => t.title)).toEqual(["All invoices", "Drafts", "Billing due", "Receivables aging", "Write-offs"]);
  });

  it("keeps every sample link on the design page", () => {
    const row = navTabs(DEMO_ROUTE_NAV, "/design", NO_QUERY)!;
    for (const item of row.tabs) expect(navHref(item).split("?")[0]).toBe("/design");
    expect(new Set(row.tabs.map(navHref)).size).toBe(row.tabs.length);
  });

  it("draws no row on any other page", () => {
    expect(navTabs(DEMO_ROUTE_NAV, "/clients", NO_QUERY)).toBeUndefined();
  });
});
