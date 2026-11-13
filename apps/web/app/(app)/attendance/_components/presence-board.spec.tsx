// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PresenceBoard } from "./presence-board";

const nav = vi.hoisted(() => ({ params: new URLSearchParams(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace }),
  usePathname: () => "/attendance",
  useSearchParams: () => nav.params,
}));
vi.mock("@/lib/api/client", () => ({ api: {} }));
const q = vi.hoisted(() => ({ usePresence: vi.fn() }));
vi.mock("./queries", () => q);

const row = (over: Record<string, unknown> = {}) => ({
  person: { id: "p1", name: "Deepa", role: "RECRUITER" },
  status: "ONLINE",
  breakStartedAt: null,
  lastActiveAt: "2026-11-13T04:00:00Z",
  ...over,
});
const data = (items: unknown[], over: Record<string, unknown> = {}) =>
  q.usePresence.mockReturnValue({ data: { items, page: 1, pageSize: 20, total: items.length, idleMinutes: 10, ...over }, isPending: false, error: null, isFetching: false });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  nav.params = new URLSearchParams("tab=live");
});
afterEach(cleanup);

describe("PresenceBoard", () => {
  it("lists people with their role, status, break start and last activity in India time", () => {
    data([row(), row({ person: { id: "p2", name: "Deepa Rao", role: "TL" }, status: "ON_BREAK", breakStartedAt: "2026-11-13T07:30:00Z", lastActiveAt: null })]);
    render(<PresenceBoard />);
    expect(q.usePresence).toHaveBeenCalledWith({ q: undefined, page: 1, pageSize: 20 });
    expect(screen.getByText("Recruiter")).toBeTruthy();
    expect(screen.getByText("Team Lead")).toBeTruthy();
    expect(screen.getByText("9:30 am")).toBeTruthy();
    expect(screen.getByText("since 1:00 pm")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.getByText(/Idle means no activity for 10 minutes while checked in/)).toBeTruthy();
  });

  it("uses the singular for a one-minute idle threshold", () => {
    data([row()], { idleMinutes: 1 });
    render(<PresenceBoard />);
    expect(screen.getByText(/no activity for 1 minute while/)).toBeTruthy();
  });

  it("searches by name and resets the page", async () => {
    data([row()]);
    const user = userEvent.setup();
    render(<PresenceBoard />);
    await user.type(screen.getByRole("textbox", { name: "Search people" }), "Deepa{Enter}");
    expect(nav.replace).toHaveBeenCalledWith("/attendance?tab=live&q=Deepa", { scroll: false });
  });

  it("passes the search from the URL to the query and says nobody matches", () => {
    nav.params = new URLSearchParams("tab=live&q=zzz");
    data([]);
    render(<PresenceBoard />);
    expect(q.usePresence).toHaveBeenCalledWith({ q: "zzz", page: 1, pageSize: 20 });
    expect(screen.getByText("Nobody matches your search")).toBeTruthy();
  });

  it("explains an empty board with no search", () => {
    data([]);
    render(<PresenceBoard />);
    expect(screen.getByText("Nobody to show")).toBeTruthy();
    expect(screen.getByText("People who report to you show up here.")).toBeTruthy();
  });

  it("shows skeletons while loading and hides the idle note", () => {
    q.usePresence.mockReturnValue({ data: undefined, isPending: true, error: null, isFetching: true });
    const { container } = render(<PresenceBoard />);
    expect(container.querySelectorAll("[data-slot=skeleton]").length).toBe(4);
    expect(screen.queryByText(/Idle means/)).toBeNull();
  });

  it("shows the API's sentence on a 403", () => {
    q.usePresence.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(403, ["Leads only."]), isFetching: false });
    render(<PresenceBoard />);
    expect(screen.getByText(/No access|Leads only\./)).toBeTruthy();
  });

  it("pages and clamps a page past the end", async () => {
    data([row()], { total: 45 });
    const user = userEvent.setup();
    const { unmount } = render(<PresenceBoard />);
    await user.click(screen.getByRole("button", { name: /next/i }));
    expect(nav.replace).toHaveBeenCalledWith("/attendance?tab=live&page=2", { scroll: false });
    unmount();
    nav.params = new URLSearchParams("tab=live&page=8");
    data([], { page: 8, total: 45 });
    render(<PresenceBoard />);
    expect(nav.replace).toHaveBeenCalledWith("/attendance?tab=live&page=3", { scroll: false });
  });
});
