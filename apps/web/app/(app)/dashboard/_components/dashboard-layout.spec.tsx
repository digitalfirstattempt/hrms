// @vitest-environment jsdom
import type { Role } from "@fa/shared";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DashboardLayout } from "./dashboard-layout";

const mocks = vi.hoisted(() => ({
  role: "BOSS" as string,
  /** A stand-in widget that only names itself, so the test reads the order of the page. */
  widget: (name: string) => () => <div data-widget={name} />,
}));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: mocks.role }) }));
vi.mock("./dashboard-view", () => ({ DashboardView: mocks.widget("kpis") }));
vi.mock("./pipeline-strip", () => ({ PipelineStrip: mocks.widget("pipeline") }));
vi.mock("./ai-suggestions", () => ({ AiSuggestions: mocks.widget("ai") }));
vi.mock("./alerts", () => ({ DashboardAlerts: mocks.widget("alerts") }));
vi.mock("./contracts-ending", () => ({ ContractsEnding: mocks.widget("contracts") }));
vi.mock("./hiring-progress", () => ({ HiringProgress: mocks.widget("hiring") }));
vi.mock("./interview-status-chart", () => ({ InterviewStatusChart: mocks.widget("interview-status") }));
vi.mock("./live-activity", () => ({ LiveActivity: mocks.widget("activity") }));
vi.mock("./my-vendors", () => ({ MyVendors: mocks.widget("my-vendors") }));
vi.mock("./partner-applications", () => ({ PartnerApplications: mocks.widget("partner-applications") }));
vi.mock("./partner-summary", () => ({ PartnerSummary: mocks.widget("partner-summary") }));
vi.mock("./pending-payments", () => ({ PendingPayments: mocks.widget("pending-payments") }));
vi.mock("./quick-actions", () => ({ QuickActions: mocks.widget("quick-actions") }));
vi.mock("./receivable-payable", () => ({ ReceivablePayable: mocks.widget("receivable") }));
vi.mock("./recruiter-conversion", () => ({ RecruiterConversion: mocks.widget("conversion") }));
vi.mock("./recruiter-vendor-counts", () => ({ RecruiterVendorCounts: mocks.widget("vendor-counts") }));
vi.mock("./revenue-chart", () => ({ RevenueChart: mocks.widget("revenue") }));
vi.mock("./target-progress", () => ({ TargetProgress: mocks.widget("targets") }));
vi.mock("./team-performers", () => ({ TeamPerformers: mocks.widget("team-performers") }));
vi.mock("./timelines-completed", () => ({ TimelinesCompleted: mocks.widget("timelines") }));
vi.mock("./todays-interviews", () => ({ TodaysInterviews: mocks.widget("todays-interviews") }));
vi.mock("./todays-tasks", () => ({ TodaysTasks: mocks.widget("todays-tasks") }));
vi.mock("./top-performers", () => ({ TopPerformers: mocks.widget("top-performers") }));
vi.mock("./trend-chart", () => ({ TrendChart: mocks.widget("trend") }));
vi.mock("./vendor-funnel", () => ({ VendorFunnel: mocks.widget("funnel") }));

afterEach(cleanup);

/** The widgets in page order. */
function order(role: Role): string[] {
  mocks.role = role;
  render(<DashboardLayout />);
  return [...document.querySelectorAll("[data-widget]")].map((el) => el.getAttribute("data-widget")!);
}

describe("DashboardLayout", () => {
  it.each(["BOSS", "MANAGER", "TL", "RECRUITER", "ACCOUNTS"] satisfies Role[])("puts the pipeline strip right under the KPI tiles for %s, once", (role) => {
    const widgets = order(role);
    expect(widgets.slice(0, 2)).toEqual(["kpis", "pipeline"]);
    expect(widgets.filter((name) => name === "pipeline")).toHaveLength(1);
  });

  it("keeps the strip a direct child of the page stack, outside every row of cards", () => {
    order("BOSS");
    const strip = document.querySelector('[data-widget="pipeline"]')!;
    expect(strip.parentElement).toBe(document.querySelector('[data-widget="kpis"]')!.parentElement);
    expect(strip.parentElement!.className).toContain("space-y-4");
  });

  it("keeps each role's own cards after the strip", () => {
    expect(order("BOSS").slice(2, 5)).toEqual(["hiring", "top-performers", "alerts"]);
    cleanup();
    expect(order("TL").slice(2, 4)).toEqual(["trend", "alerts"]);
    cleanup();
    expect(order("RECRUITER").slice(2, 4)).toEqual(["targets", "todays-interviews"]);
    cleanup();
    expect(order("ACCOUNTS").slice(2, 4)).toEqual(["receivable", "pending-payments"]);
  });
});
