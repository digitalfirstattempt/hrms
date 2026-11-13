// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { UsageAnalyticsView } from "./usage-analytics-view";

const h = vi.hoisted(() => ({ user: { id: "u1", role: "BOSS" } as { id: string; role: string }, result: {} as Record<string, unknown>, noNav: false, noAccess: false }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => h.user }));
vi.mock("@/components/patterns/usage-analytics-panel", () => ({ UsageAnalyticsPanel: ({ data }: { data: { plan: string } }) => <div data-testid="panel">{data.plan}</div> }));
vi.mock("./queries", () => ({ useUsageAnalytics: () => h.result }));
vi.mock("@fa/shared", async (orig) => {
  const real = await orig<typeof import("@fa/shared")>();
  return {
    ...real,
    findNavItem: (...args: Parameters<typeof real.findNavItem>) => (h.noNav ? undefined : real.findNavItem(...args)),
    canAccess: (...args: Parameters<typeof real.canAccess>) => (h.noAccess ? false : real.canAccess(...args)),
  };
});

beforeEach(() => {
  h.user = { id: "u1", role: "BOSS" };
  h.noNav = false;
  h.noAccess = false;
  h.result = { data: { plan: "Pro" }, error: null, refetch: vi.fn() };
});
afterEach(cleanup);

describe("UsageAnalyticsView", () => {
  it("shows the panel for the Owner", () => {
    render(<UsageAnalyticsView />);
    expect(screen.getByTestId("panel").textContent).toBe("Pro");
  });

  it("tells a missing nav entry or a role without access that only the owner can open it", () => {
    h.noNav = true;
    const first = render(<UsageAnalyticsView />);
    expect(screen.getByText("No access")).toBeTruthy();
    first.unmount();
    h.noNav = false;
    h.noAccess = true;
    h.user = { id: "u2", role: "MANAGER" };
    render(<UsageAnalyticsView />);
    expect(screen.getByText(/Manager can't open usage analytics\. Only the owner can\./)).toBeTruthy();
  });

  it("shows a skeleton while loading", () => {
    h.result = { data: undefined, error: null, refetch: vi.fn() };
    render(<UsageAnalyticsView />);
    expect(screen.queryByTestId("panel")).toBeNull();
  });

  it("shows the API's error and retries", async () => {
    const user = userEvent.setup();
    const refetch = vi.fn();
    h.result = { data: undefined, error: new ApiError(500, ["Usage is down."]), refetch };
    render(<UsageAnalyticsView />);
    expect(screen.getByText(/Usage is down/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });
});
