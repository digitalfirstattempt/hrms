// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { TeamBoard } from "./team-board";

const nav = vi.hoisted(() => ({ params: new URLSearchParams(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace }),
  usePathname: () => "/attendance",
  useSearchParams: () => nav.params,
}));
vi.mock("@/lib/api/client", () => ({ api: {} }));
const q = vi.hoisted(() => ({ useTeamAttendance: vi.fn() }));
vi.mock("./queries", () => q);

const row = (over: Record<string, unknown> = {}) => ({
  person: { id: "p1", name: "Deepa", role: "RECRUITER" },
  status: "CHECKED_OUT",
  leaveHalf: false,
  shiftStart: "09:30",
  shiftEnd: "18:30",
  record: { checkInAt: "2026-11-13T04:30:00Z", checkOutAt: "2026-11-13T13:00:00Z", lateMinutes: 30 },
  ...over,
});
const data = (items: unknown[]) =>
  q.useTeamAttendance.mockReturnValue({ data: { items, page: 1, pageSize: 20, total: items.length }, isPending: false, error: null, isFetching: false });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  // 19:00 UTC is already the next morning in India.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-13T19:00:00Z"));
  nav.params = new URLSearchParams("tab=team");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("TeamBoard", () => {
  it("defaults to today in India, not today in UTC", () => {
    data([row()]);
    render(<TeamBoard />);
    expect(q.useTeamAttendance).toHaveBeenCalledWith({ date: "2026-11-14", q: undefined, page: 1, pageSize: 20 });
  });

  it("reads a valid date from the URL and ignores a malformed one", () => {
    nav.params = new URLSearchParams("tab=team&date=2026-11-01");
    data([]);
    const { unmount } = render(<TeamBoard />);
    expect(q.useTeamAttendance).toHaveBeenCalledWith(expect.objectContaining({ date: "2026-11-01" }));
    unmount();
    nav.params = new URLSearchParams("tab=team&date=yesterday");
    render(<TeamBoard />);
    expect(q.useTeamAttendance).toHaveBeenLastCalledWith(expect.objectContaining({ date: "2026-11-14" }));
  });

  it("shows each person's status, times, late mark and shift", () => {
    data([
      row(),
      row({ person: { id: "p2", name: "Deepa Rao", role: "TL" }, status: "NOT_CHECKED_IN", record: null, shiftStart: null, shiftEnd: null }),
      row({ person: { id: "p3", name: "Deepa Nair", role: "MANAGER" }, status: "CHECKED_IN", leaveHalf: true, record: { checkInAt: "2026-11-13T04:00:00Z", checkOutAt: null, lateMinutes: 0 } }),
      row({ person: { id: "p4", name: "Deepa Das", role: "RECRUITER" }, record: { checkInAt: "2026-11-13T04:00:00Z", checkOutAt: null, lateMinutes: null } }),
    ]);
    render(<TeamBoard />);
    expect(screen.getByText("Late 30m")).toBeTruthy();
    expect(screen.getByText("10:00 am")).toBeTruthy();
    expect(screen.getByText("6:30 pm")).toBeTruthy();
    expect(screen.getAllByText("09:30–18:30").length).toBe(3);
    expect(screen.getByText("No shift")).toBeTruthy();
    expect(screen.getByText("Half-day leave")).toBeTruthy();
    expect(screen.getByText("On time")).toBeTruthy();
  });

  it("sets ?date to a picked day and clears it when today is picked again", () => {
    data([row()]);
    const { unmount } = render(<TeamBoard />);
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2026-11-10" } });
    expect(nav.replace).toHaveBeenCalledWith("/attendance?tab=team&date=2026-11-10", { scroll: false });
    unmount();
    nav.params = new URLSearchParams("tab=team&date=2026-11-10");
    render(<TeamBoard />);
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2026-11-14" } });
    expect(nav.replace).toHaveBeenLastCalledWith("/attendance?tab=team", { scroll: false });
  });

  it("searches by name", async () => {
    data([row()]);
    const user = userEvent.setup({ advanceTimers: () => undefined });
    render(<TeamBoard />);
    await user.type(screen.getByRole("textbox", { name: "Search people" }), "Deepa{Enter}");
    expect(nav.replace).toHaveBeenCalledWith("/attendance?tab=team&q=Deepa", { scroll: false });
  });

  it("explains empty results with and without a search", () => {
    nav.params = new URLSearchParams("tab=team&q=zzz");
    data([]);
    const { unmount } = render(<TeamBoard />);
    expect(screen.getByText("Nobody matches your search")).toBeTruthy();
    unmount();
    nav.params = new URLSearchParams("tab=team");
    render(<TeamBoard />);
    expect(screen.getByText("Nobody to show")).toBeTruthy();
  });

  it("shows skeletons while loading and the API's sentence on failure", () => {
    q.useTeamAttendance.mockReturnValue({ data: undefined, isPending: true, error: null, isFetching: true });
    const { container, unmount } = render(<TeamBoard />);
    expect(container.querySelectorAll("[data-slot=skeleton]").length).toBe(4);
    unmount();
    q.useTeamAttendance.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Board failed."]), isFetching: false });
    render(<TeamBoard />);
    expect(screen.getByText("Board failed.")).toBeTruthy();
  });

  it("pages and clamps", async () => {
    q.useTeamAttendance.mockReturnValue({ data: { items: [row()], page: 1, pageSize: 20, total: 45 }, isPending: false, error: null, isFetching: false });
    const user = userEvent.setup({ advanceTimers: () => undefined });
    const { unmount } = render(<TeamBoard />);
    await user.click(screen.getByRole("button", { name: /next/i }));
    expect(nav.replace).toHaveBeenCalledWith("/attendance?tab=team&page=2", { scroll: false });
    unmount();
    q.useTeamAttendance.mockReturnValue({ data: { items: [], page: 8, pageSize: 20, total: 45 }, isPending: false, error: null, isFetching: false });
    render(<TeamBoard />);
    expect(nav.replace).toHaveBeenCalledWith("/attendance?tab=team&page=3", { scroll: false });
  });
});
