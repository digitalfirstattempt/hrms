// @vitest-environment jsdom
import { PLATFORM_AGENCY_ID } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PlatformDashboardView } from "./platform-dashboard-view";

const h = vi.hoisted(() => ({ user: {} as Record<string, unknown>, result: {} as Record<string, unknown>, noNav: false, enabled: [] as boolean[] }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => h.user }));
vi.mock("./queries", () => ({
  usePlatformDashboard: (enabled: boolean) => {
    h.enabled.push(enabled);
    return h.result;
  },
}));
vi.mock("@fa/shared", async (orig) => {
  const real = await orig<typeof import("@fa/shared")>();
  return { ...real, findNavItem: (...args: Parameters<typeof real.findNavItem>) => (h.noNav ? undefined : real.findNavItem(...args)) };
});

const dashboard = (over: Record<string, unknown> = {}) => ({
  agencies: { total: 12, active: 9, suspended: 1, newLast30Days: 3, waitingApproval: 2 },
  health: {
    byStatus: [
      { status: "TRIALING", count: 4 },
      { status: "ACTIVE", count: 6 },
    ],
    trialsEndingSoon: 2,
    cancelling: 1,
    withoutSubscription: 5,
  },
  revenue: {
    mrrPaise: 1250000,
    arrPaise: 15000000,
    arpaPaise: 250000,
    trialPipelinePaise: 500000,
    collectedPaise: null,
    byPlan: [{ code: "PRO", name: "Pro", trialing: 2, active: 3, mrrPaise: 750000 }],
  },
  expiry: {
    windowDays: 14,
    total: 3,
    expired: 1,
    items: [
      {
        agencyId: "a1",
        agencyName: "Deepa Staffing",
        agencyCode: "AGY-0001",
        planName: "Pro",
        interval: "MONTHLY",
        status: "TRIALING",
        cancelAtPeriodEnd: true,
        currentPeriodEnd: "2026-11-16T10:00:00.000Z",
      },
    ],
  },
  ...over,
});
const platformOwner = { id: "u1", role: "BOSS", agencyId: PLATFORM_AGENCY_ID, platformAdmin: true };

beforeEach(() => {
  installDomPolyfills();
  h.user = platformOwner;
  h.noNav = false;
  h.enabled = [];
  h.result = { data: dashboard(), error: null };
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-13T10:00:00.000Z"));
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("PlatformDashboardView access", () => {
  it("renders nothing without a nav entry", () => {
    h.noNav = true;
    const { container } = render(<PlatformDashboardView />);
    expect(container.textContent).toBe("");
  });

  it("tells an ordinary Owner that only the platform owner can open it", () => {
    h.user = { id: "u2", role: "BOSS", agencyId: "other", platformAdmin: false };
    render(<PlatformDashboardView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(screen.getByText(/Only the platform owner can/)).toBeTruthy();
  });
});

describe("PlatformDashboardView figures", () => {
  it("shows agency counts and a link to requests waiting for approval", () => {
    render(<PlatformDashboardView />);
    const link = screen.getByRole("link", { name: "2 requests waiting for approval" });
    expect(link.getAttribute("href")).toBe("/agency-registrations?status=PENDING_APPROVAL");
    expect(screen.getByText("12")).toBeTruthy();
  });

  it("uses the singular for one waiting request and hides the link at zero", () => {
    h.result = { data: dashboard({ agencies: { total: 1, active: 1, suspended: 0, newLast30Days: 0, waitingApproval: 1 } }), error: null };
    const first = render(<PlatformDashboardView />);
    expect(screen.getByRole("link", { name: "1 request waiting for approval" })).toBeTruthy();
    first.unmount();
    h.result = { data: dashboard({ agencies: { total: 1, active: 1, suspended: 0, newLast30Days: 0, waitingApproval: 0 } }), error: null };
    render(<PlatformDashboardView />);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("counts subscriptions by status, with zero for a missing one", () => {
    render(<PlatformDashboardView />);
    expect(screen.getAllByText("On trial")[0].parentElement?.textContent).toContain("4");
    expect(screen.getAllByText("Paying")[0].parentElement?.textContent).toContain("6");
    expect(screen.getAllByText("Cancelled")[0].parentElement?.textContent).toContain("0");
    expect(screen.getAllByText("Expired")[0].parentElement?.textContent).toContain("0");
  });

  it("prints revenue as rupees from paise and the per-plan table", () => {
    render(<PlatformDashboardView />);
    expect(screen.getByText("₹12,500")).toBeTruthy();
    expect(screen.getByText("₹1,50,000")).toBeTruthy();
    expect(screen.getByText("₹2,500")).toBeTruthy();
    expect(screen.getByRole("cell", { name: "Pro" })).toBeTruthy();
    expect(screen.getByText("₹7,500")).toBeTruthy();
    expect(screen.getByText("Money collected is not tracked yet. Platform billing will add it.")).toBeTruthy();
  });

  it("shows None yet for no paying agency and the collected amount when tracked", () => {
    const base = dashboard();
    h.result = { data: { ...base, revenue: { ...base.revenue, arpaPaise: null, collectedPaise: 4200000 } }, error: null };
    render(<PlatformDashboardView />);
    expect(screen.getByText("None yet")).toBeTruthy();
    expect(screen.getByText("Collected: ₹42,000.")).toBeTruthy();
  });

  it("lists plans about to expire with days left, status and a no-renew note", () => {
    render(<PlatformDashboardView />);
    expect(screen.getByText("Deepa Staffing")).toBeTruthy();
    expect(screen.getByText("AGY-0001")).toBeTruthy();
    const row = screen.getByRole("row", { name: /Deepa Staffing/ });
    expect(row.textContent).toContain("Monthly");
    expect(screen.getByText("Will not renew")).toBeTruthy();
    expect(screen.getByText("in 3 days")).toBeTruthy();
    expect(screen.getByText(/Showing 1 of 3 ending in the next 14 days\. 1 already expired\./)).toBeTruthy();
  });

  it.each([
    ["2026-11-13T09:00:00.000Z", "in today"],
    ["2026-11-14T09:00:00.000Z", "in 1 day"],
  ])("words a plan ending %s as %s", (end, text) => {
    const base = dashboard();
    const item = { ...base.expiry.items[0], cancelAtPeriodEnd: false, currentPeriodEnd: end };
    h.result = { data: { ...base, expiry: { ...base.expiry, items: [item] } }, error: null };
    render(<PlatformDashboardView />);
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByText("Will not renew")).toBeNull();
  });

  it("explains an empty expiry list with and without expired plans", () => {
    const base = dashboard();
    h.result = { data: { ...base, expiry: { ...base.expiry, items: [], expired: 2 } }, error: null };
    const first = render(<PlatformDashboardView />);
    expect(screen.getByText("Nothing ends in the next 14 days")).toBeTruthy();
    expect(screen.getByText("2 already expired.")).toBeTruthy();
    first.unmount();
    h.result = { data: { ...base, expiry: { ...base.expiry, items: [], expired: 0 } }, error: null };
    render(<PlatformDashboardView />);
    expect(screen.getByText("No trial or plan is about to end.")).toBeTruthy();
  });

  it("shows placeholders while loading", () => {
    h.result = { data: undefined, error: null };
    render(<PlatformDashboardView />);
    expect(screen.getByText("Plans about to expire")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText("Money collected is not tracked yet. Platform billing will add it.")).toBeTruthy();
  });

  it("shows the API's error instead of the sections", () => {
    h.result = { data: undefined, error: new ApiError(500, ["Overview is down."]) };
    render(<PlatformDashboardView />);
    expect(screen.getByText(/Overview is down/)).toBeTruthy();
    expect(screen.queryByText("Revenue")).toBeNull();
  });
});
