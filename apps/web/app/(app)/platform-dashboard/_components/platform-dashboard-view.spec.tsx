// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SUBSCRIPTION_STATUS_TONE } from "@/lib/subscription-status";
import { PlatformDashboardView } from "./platform-dashboard-view";

const data = {
  agencies: { total: 21, fullAccess: 11, grace: 12, readOnly: 13, suspended: 14, newLast30Days: 15, waitingApproval: 0 },
  health: {
    byStatus: [
      { status: "TRIALING", count: 31 },
      { status: "ACTIVE", count: 32 },
      { status: "CANCELLED", count: 33 },
      { status: "EXPIRED", count: 34 },
    ],
    trialsEndingSoon: 0,
    cancelling: 0,
    withoutSubscription: 0,
  },
  revenue: { mrrPaise: 0, arrPaise: 0, arpaPaise: null, trialPipelinePaise: 0, byPlan: [] },
  expiry: { windowDays: 14, expired: 0, items: [] },
};
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({
  useCurrentUser: () => ({ id: "u1", role: "BOSS", agencyId: "00000000-0000-4000-8000-000000000001", platformAdmin: true }),
}));
vi.mock("./queries", () => ({ usePlatformDashboard: () => ({ data, error: null, refetch: vi.fn() }) }));
afterEach(cleanup);

/** The tile a label sits in, as text. */
const tile = (label: string) => screen.getAllByText(label)[0]?.closest(".rounded-xl")?.textContent;

describe("PlatformDashboardView (T-2508)", () => {
  it.each([
    ["Full access", 11],
    ["Grace period", 12],
    ["Read only", 13],
    ["Suspended", 14],
    ["Trial", 31],
    ["Active", 32],
    ["Cancelled", 33],
    ["Expired", 34],
  ])("names the tile %s as the Subscription page does", (label, value) => {
    render(<PlatformDashboardView />);
    expect(tile(label)).toContain(String(value));
  });

  it("a trial is not a warning", () => {
    expect(SUBSCRIPTION_STATUS_TONE.TRIALING).toBe("info");
  });
});
