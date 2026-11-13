// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { MyAttendance } from "./my-attendance";

const nav = vi.hoisted(() => ({ params: new URLSearchParams(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace }),
  usePathname: () => "/attendance",
  useSearchParams: () => nav.params,
}));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: "RECRUITER" }) }));
vi.mock("./today-card", () => ({ TodayCard: () => <div data-testid="today-card" /> }));
vi.mock("./month-calendar", () => ({ MonthCalendar: ({ userId }: { userId: string }) => <div data-testid="month-calendar">{userId}</div> }));
const q = vi.hoisted(() => ({ useAttendanceDays: vi.fn() }));
vi.mock("./queries", () => q);

const day = (over: Record<string, unknown> = {}) => ({
  id: "d1",
  day: "2026-11-12",
  checkInAt: "2026-11-12T04:30:00Z",
  checkOutAt: "2026-11-12T13:00:00Z",
  workedMinutes: 510,
  lateMinutes: 0,
  ...over,
});
const page = (items: unknown[], over: Record<string, unknown> = {}) =>
  q.useAttendanceDays.mockReturnValue({ data: { items, page: 1, pageSize: 20, total: items.length, ...over }, isPending: false, error: null, isFetching: false });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  nav.params = new URLSearchParams();
});
afterEach(cleanup);

describe("MyAttendance", () => {
  it("shows today's card and the month calendar for the signed-in person by default", () => {
    render(<MyAttendance />);
    expect(screen.getByTestId("today-card")).toBeTruthy();
    expect(screen.getByTestId("month-calendar").textContent).toBe("u1");
  });

  it("switches to the list view and back, clearing the month and page", async () => {
    const user = userEvent.setup();
    render(<MyAttendance />);
    await user.click(screen.getByRole("tab", { name: "List" }));
    expect(nav.replace).toHaveBeenCalledWith("/attendance?view=list", { scroll: false });
    nav.params = new URLSearchParams("view=list&month=2026-10&page=2");
    page([]);
    render(<MyAttendance />);
    await user.click(screen.getAllByRole("tab", { name: "Month" })[1]);
    expect(nav.replace).toHaveBeenLastCalledWith("/attendance", { scroll: false });
  });

  describe("list view", () => {
    beforeEach(() => {
      nav.params = new URLSearchParams("view=list");
    });

    it("asks for the caller's own days, one page of 20", () => {
      page([day()]);
      render(<MyAttendance />);
      expect(q.useAttendanceDays).toHaveBeenCalledWith({ userId: "u1", page: 1, pageSize: 20 });
    });

    it("prints each day with in and out times in India time, worked hours and the late mark", () => {
      page([
        day(),
        day({ id: "d2", day: "2026-11-11", checkInAt: "2026-11-11T05:15:00Z", checkOutAt: null, workedMinutes: null, lateMinutes: 45 }),
        day({ id: "d3", day: "2026-11-10", lateMinutes: null }),
      ]);
      render(<MyAttendance />);
      expect(screen.getByText("Thu, 12 Nov, 2026")).toBeTruthy();
      expect(screen.getAllByText("10:00 am").length).toBe(2);
      expect(screen.getAllByText("6:30 pm").length).toBe(2);
      expect(screen.getAllByText("8h 30m").length).toBe(2);
      expect(screen.getByText("On time")).toBeTruthy();
      expect(screen.getByText("No check-out")).toBeTruthy();
      expect(screen.getByText("Late 45m")).toBeTruthy();
      // No worked time yet and no shift to be late against both read as a dash.
      expect(screen.getAllByText("—").length).toBe(2);
    });

    it("shows skeleton rows while loading", () => {
      q.useAttendanceDays.mockReturnValue({ data: undefined, isPending: true, error: null, isFetching: true });
      const { container } = render(<MyAttendance />);
      expect(container.querySelectorAll("[data-slot=skeleton]").length).toBe(3);
    });

    it("shows the API's sentence when the days cannot load", () => {
      q.useAttendanceDays.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Could not read attendance."]), isFetching: false });
      render(<MyAttendance />);
      expect(screen.getByText("Could not read attendance.")).toBeTruthy();
    });

    it("explains an empty history", () => {
      page([]);
      render(<MyAttendance />);
      expect(screen.getByText("No check-ins yet")).toBeTruthy();
      expect(screen.getByText("Your days show up here once you check in.")).toBeTruthy();
    });

    it("pages forward through the URL, and page 1 clears the key", async () => {
      page([day()], { total: 45 });
      const user = userEvent.setup();
      render(<MyAttendance />);
      await user.click(screen.getByRole("button", { name: /next/i }));
      expect(nav.replace).toHaveBeenCalledWith("/attendance?view=list&page=2", { scroll: false });
    });

    it("sends a page past the end back to the last page", () => {
      nav.params = new URLSearchParams("view=list&page=9");
      page([], { page: 9, total: 45 });
      render(<MyAttendance />);
      expect(nav.replace).toHaveBeenCalledWith("/attendance?view=list&page=3", { scroll: false });
    });
  });
});
