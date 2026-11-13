// @vitest-environment jsdom
import { PLATFORM_AGENCY_ID } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PlatformUsageView } from "./platform-usage-view";

const h = vi.hoisted(() => ({
  user: {} as Record<string, unknown>,
  params: new URLSearchParams(),
  setParams: vi.fn(),
  list: {} as Record<string, unknown>,
  drill: {} as Record<string, unknown>,
  listQuery: undefined as unknown,
  noNav: false,
  clamp: undefined as undefined | ((p: number) => void),
}));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => h.user }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ get: (k: string) => h.params.get(k) ?? "", page: 1, setParams: h.setParams }) }));
vi.mock("@/lib/pagination", () => ({
  useClampPage: (_data: unknown, onPage: (p: number) => void) => {
    h.clamp = onPage;
  },
}));
vi.mock("@/components/patterns/usage-analytics-panel", () => ({ UsageAnalyticsPanel: ({ data }: { data: { plan: string } }) => <div data-testid="panel">{data.plan}</div> }));
vi.mock("./queries", () => ({
  usePlatformUsage: (query: unknown) => {
    h.listQuery = query;
    return h.list;
  },
  usePlatformAgencyUsage: () => h.drill,
}));
vi.mock("@fa/shared", async (orig) => {
  const real = await orig<typeof import("@fa/shared")>();
  return { ...real, findNavItem: (...args: Parameters<typeof real.findNavItem>) => (h.noNav ? undefined : real.findNavItem(...args)) };
});

const platformOwner = { id: "u1", role: "BOSS", agencyId: PLATFORM_AGENCY_ID, platformAdmin: true };
const row = (over: Record<string, unknown> = {}) => ({
  agencyId: "a1",
  agencyName: "Deepa Staffing",
  agencyCode: "AGY-0001",
  planCode: "PRO",
  activeInWindow: 1200,
  usage: { seats: 1500, storageBytes: 3 * 1024 * 1024 * 1024, aiCalls: 20000, apiCalls: 300000 },
  limits: { seats: 2000, storageBytes: 10 * 1024 * 1024 * 1024, aiCalls: null, apiCalls: null },
  ...over,
});
const listOf = (items: unknown[], total = items.length) => ({ data: { items, page: 1, pageSize: 20, total }, error: null, refetch: vi.fn() });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  h.user = platformOwner;
  h.params = new URLSearchParams();
  h.noNav = false;
  h.list = listOf([row()]);
  h.drill = { data: { agencyName: "Deepa Staffing", agencyCode: "AGY-0001", plan: "Pro" }, error: null, refetch: vi.fn() };
});
afterEach(cleanup);

describe("PlatformUsageView access", () => {
  it("renders nothing without a nav entry", () => {
    h.noNav = true;
    const { container } = render(<PlatformUsageView />);
    expect(container.textContent).toBe("");
  });

  it("tells an ordinary Owner that only the platform owner can open it", () => {
    h.user = { id: "u9", role: "BOSS", agencyId: "other", platformAdmin: false };
    render(<PlatformUsageView />);
    expect(screen.getByText("No access")).toBeTruthy();
  });
});

describe("PlatformUsageView list", () => {
  it("shows each agency's usage against its limits, with Indian digit grouping", () => {
    render(<PlatformUsageView />);
    expect(screen.getByText("Deepa Staffing")).toBeTruthy();
    expect(screen.getByText("AGY-0001")).toBeTruthy();
    expect(screen.getByText("PRO")).toBeTruthy();
    expect(screen.getByText("1,500 / 2,000")).toBeTruthy();
    expect(screen.getByText("1,200")).toBeTruthy();
    expect(screen.getByText("3 GB / 10 GB")).toBeTruthy();
    expect(screen.getByText("20,000 / no limit")).toBeTruthy();
    expect(screen.getByText("3,00,000 / no limit")).toBeTruthy();
  });

  it("says No plan for an agency without one and no limit for a null seat limit", () => {
    h.list = listOf([row({ planCode: "", limits: { seats: null, storageBytes: null, aiCalls: null, apiCalls: null } })]);
    render(<PlatformUsageView />);
    expect(screen.getByText("No plan")).toBeTruthy();
    expect(screen.getByText("1,500 / no limit")).toBeTruthy();
  });

  it("sends the search and page to the API", () => {
    h.params = new URLSearchParams("q=deepa");
    render(<PlatformUsageView />);
    expect(h.listQuery).toEqual({ page: 1, q: "deepa" });
  });

  it("sends no q when the search is empty", () => {
    render(<PlatformUsageView />);
    expect(h.listQuery).toEqual({ page: 1, q: undefined });
  });

  it("searches through the URL, clearing the key when empty", async () => {
    const user = userEvent.setup();
    h.params = new URLSearchParams("q=deepa");
    render(<PlatformUsageView />);
    const box = screen.getByRole("textbox", { name: "Search agencies" });
    await user.clear(box);
    await user.type(box, "{Enter}");
    expect(h.setParams).toHaveBeenCalledWith({ q: null, page: null });
    await user.type(box, "asha{Enter}");
    expect(h.setParams).toHaveBeenCalledWith({ q: "asha", page: null });
  });

  it("opens an agency's details", async () => {
    const user = userEvent.setup();
    render(<PlatformUsageView />);
    await user.click(screen.getByRole("button", { name: "Details" }));
    expect(h.setParams).toHaveBeenCalledWith({ agency: "a1" });
  });

  it("pages through the URL", async () => {
    const user = userEvent.setup();
    h.list = listOf([row()], 45);
    render(<PlatformUsageView />);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(h.setParams).toHaveBeenCalledWith({ page: "2" });
  });

  it("goes back to the first page by clearing the key, and clamps a stale page", async () => {
    const user = userEvent.setup();
    h.list = { data: { items: [row()], page: 2, pageSize: 20, total: 45 }, error: null, refetch: vi.fn() };
    render(<PlatformUsageView />);
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    expect(h.setParams).toHaveBeenCalledWith({ page: null });
    h.clamp?.(3);
    expect(h.setParams).toHaveBeenCalledWith({ page: "3" });
    h.clamp?.(1);
    expect(h.setParams).toHaveBeenLastCalledWith({ page: null });
  });

  it("shows skeleton, error with retry and the empty state", async () => {
    const user = userEvent.setup();
    h.list = { data: undefined, error: null, refetch: vi.fn() };
    const first = render(<PlatformUsageView />);
    expect(screen.queryByRole("table")).toBeNull();
    first.unmount();
    const refetch = vi.fn();
    h.list = { data: undefined, error: new ApiError(500, ["Usage is down."]), refetch };
    const second = render(<PlatformUsageView />);
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
    second.unmount();
    h.list = listOf([]);
    render(<PlatformUsageView />);
    expect(screen.getByText("No agencies found")).toBeTruthy();
  });
});

describe("PlatformUsageView drill-down", () => {
  beforeEach(() => {
    h.params = new URLSearchParams("agency=a1");
  });

  it("shows the agency's name, code and analytics, and goes back to all agencies", async () => {
    const user = userEvent.setup();
    render(<PlatformUsageView />);
    expect(screen.getByRole("heading", { name: /Deepa Staffing/ })).toBeTruthy();
    expect(screen.getByTestId("panel").textContent).toBe("Pro");
    await user.click(screen.getByRole("button", { name: /All agencies/ }));
    expect(h.setParams).toHaveBeenCalledWith({ agency: null });
  });

  it("shows a skeleton while loading and the error with retry", async () => {
    const user = userEvent.setup();
    h.drill = { data: undefined, error: null, refetch: vi.fn() };
    const first = render(<PlatformUsageView />);
    expect(screen.queryByTestId("panel")).toBeNull();
    first.unmount();
    const refetch = vi.fn();
    h.drill = { data: undefined, error: new ApiError(404, ["Agency not found."]), refetch };
    render(<PlatformUsageView />);
    expect(screen.getByText(/Agency not found/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });
});
