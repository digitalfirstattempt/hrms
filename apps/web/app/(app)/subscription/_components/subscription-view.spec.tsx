// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { SubscriptionView } from "./subscription-view";

const mocks = vi.hoisted(() => ({ subscription: {} as Record<string, unknown> }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: "BOSS", platformAdmin: false }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("./usage-card", () => ({ UsageCard: () => null }));
vi.mock("./platform-agencies", () => ({ PlatformAgencies: () => null }));
vi.mock("./platform-plans", () => ({ PlatformPlans: () => null }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./queries", () => {
  const step = () => ({ mutate: vi.fn(), isPending: false });
  return {
    useSubscription: () => ({ data: mocks.subscription, error: null, refetch: vi.fn() }),
    useSubscriptionPlans: () => ({ data: { items: [] } }),
    useSubscriptionChanges: () => ({ data: { items: [], page: 1, pageSize: 20, total: 0 }, error: null, refetch: vi.fn() }),
    useCancelSubscription: step,
    useChangePlan: step,
    useRenewSubscription: step,
    useResumeSubscription: step,
    useSubscribe: step,
  };
});

const renewButton = () => screen.queryByRole("button", { name: "Renew now" });
const windowNote = () => screen.queryByText(/You can renew early in the last 30 days/);

beforeEach(() => {
  installDomPolyfills();
  mocks.subscription = {
    id: "s1",
    status: "ACTIVE",
    plan: { code: "GROWTH", name: "Growth", sortOrder: 2 },
    interval: "MONTHLY",
    currentPeriodEnd: "2027-01-28T00:00:00.000Z",
    cancelAtPeriodEnd: false,
    pendingChange: null,
    nextRenewalPaise: 100,
    canRenew: true,
  };
});
afterEach(cleanup);

describe("SubscriptionView renew (T-2507c)", () => {
  it("offers Renew now when the API accepts it", () => {
    render(<SubscriptionView />);
    expect(renewButton()).toBeTruthy();
    expect(windowNote()).toBeNull();
  });

  it("says when renewal opens instead of offering a button the API refuses", () => {
    mocks.subscription.canRenew = false;
    render(<SubscriptionView />);
    expect(renewButton()).toBeNull();
    expect(windowNote()).toBeTruthy();
  });

  it("shows neither once the cancellation is scheduled", () => {
    Object.assign(mocks.subscription, { canRenew: false, cancelAtPeriodEnd: true });
    render(<SubscriptionView />);
    expect(renewButton()).toBeNull();
    expect(windowNote()).toBeNull();
    expect(screen.getByRole("button", { name: "Keep my subscription" })).toBeTruthy();
  });
});
