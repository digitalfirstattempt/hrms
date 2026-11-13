// @vitest-environment jsdom
import { ADOPTION_MODULE_LABEL } from "@fa/shared";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UsageAnalyticsPanel, type UsageAnalytics } from "./usage-analytics-panel";

vi.mock("@/lib/api/client", () => ({ api: {} }));

afterEach(cleanup);

const MODULES = Object.keys(ADOPTION_MODULE_LABEL).slice(0, 2);

function data(over: Partial<UsageAnalytics> = {}): UsageAnalytics {
  return {
    planCode: "GROWTH",
    usage: { seats: 12, branches: 2, storageBytes: 5 * 1024 * 1024, aiCalls: 40, apiCalls: 1500 },
    limits: { seats: 25, branches: null, storageBytes: 100 * 1024 * 1024, aiCalls: 100, apiCalls: null },
    people: { seats: 12, activeInWindow: 9 },
    adoption: {
      days: 30,
      modulesInUse: 1,
      modulesTotal: 2,
      modules: [
        { module: MODULES[0], count: 25 },
        { module: MODULES[1], count: 0 },
      ],
    },
    history: [
      { month: "2026-09", aiCalls: 10, apiCalls: 100 },
      { month: "2026-10", aiCalls: 40, apiCalls: 1500 },
    ],
    trends: [
      { month: "2026-09", seats: 10, modulesInUse: 1, modules: ["a", "b"] },
      { month: "2026-10", seats: 12, modulesInUse: 2, modules: ["a", "b"] },
    ],
    ...over,
  } as unknown as UsageAnalytics;
}

describe("UsageAnalyticsPanel", () => {
  it("prints seats and storage against the plan limits, and no limit for null", () => {
    render(<UsageAnalyticsPanel data={data()} />);
    expect(screen.getByText("GROWTH")).toBeTruthy();
    expect(screen.getByText("12 of 25")).toBeTruthy();
    expect(screen.getByText("2 of no limit")).toBeTruthy();
    expect(screen.getByText("Active in 30 days")).toBeTruthy();
    expect(screen.getByText("9 of 12")).toBeTruthy();
  });

  it("prints the AI and API calls this month with their limits, and each month's figure under its bar", () => {
    render(<UsageAnalyticsPanel data={data()} />);
    const ai = screen.getByRole("list", { name: "AI requests (40 of 100 this month)" });
    expect(within(ai).getByText("10")).toBeTruthy();
    expect(within(ai).getByText("Sep")).toBeTruthy();
    expect(screen.getByRole("list", { name: "API calls (1,500 of no limit this month)" })).toBeTruthy();
  });

  it("lists the seat trend newest first with how many modules were used", () => {
    render(<UsageAnalyticsPanel data={data()} />);
    const rows = screen.getAllByRole("row").map((r) => r.textContent);
    const octIndex = rows.findIndex((t) => t?.startsWith("Oct 2026"));
    const sepIndex = rows.findIndex((t) => t?.startsWith("Sep 2026"));
    expect(octIndex).toBeGreaterThan(-1);
    expect(octIndex).toBeLessThan(sepIndex);
    expect(rows[octIndex]).toContain("2 of 2");
    expect(rows[sepIndex]).toContain("1 of 2");
  });

  it("marks modules in use and not used in the adoption table", () => {
    render(<UsageAnalyticsPanel data={data()} />);
    expect(screen.getByText("1 of 2 modules used. A module counts as used when it created a record in the window.")).toBeTruthy();
    expect(screen.getByText("In use")).toBeTruthy();
    expect(screen.getByText("Not used")).toBeTruthy();
    expect(screen.getByText(ADOPTION_MODULE_LABEL[MODULES[0] as keyof typeof ADOPTION_MODULE_LABEL])).toBeTruthy();
  });

  it("leaves the plan code out when the agency has none, and copes with no history", () => {
    render(<UsageAnalyticsPanel data={data({ planCode: null, history: [], trends: [] } as unknown as Partial<UsageAnalytics>)} />);
    expect(screen.queryByText("GROWTH")).toBeNull();
    expect(screen.getByRole("list", { name: /AI requests/ }).children.length).toBe(0);
  });
});
