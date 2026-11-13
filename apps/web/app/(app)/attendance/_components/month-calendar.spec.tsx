// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { MonthCalendar } from "./month-calendar";

const nav = vi.hoisted(() => ({ params: new URLSearchParams(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace }),
  usePathname: () => "/attendance",
  useSearchParams: () => nav.params,
}));
vi.mock("@/lib/api/client", () => ({ api: {} }));
const q = vi.hoisted(() => ({ useAttendanceMonth: vi.fn() }));
vi.mock("./queries", () => q);

type Day = Record<string, unknown>;
const d = (day: string, over: Day = {}): Day => ({
  day,
  status: "NOT_CHECKED_IN",
  future: false,
  late: false,
  lateMinutes: null,
  workedMinutes: null,
  onLeave: false,
  leaveHalf: false,
  holiday: null,
  weeklyOff: false,
  checkInAt: null,
  checkOutAt: null,
  ...over,
});
const summary = { daysPresent: 5, daysLate: 2, daysOnLeave: 1, workedMinutes: 2400, openDays: 0 };
const month = (days: Day[], over: Record<string, unknown> = {}) =>
  q.useAttendanceMonth.mockReturnValue({ data: { days, summary: { ...summary, ...over } }, isPending: false, error: null });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  // 19:00 UTC on the 13th is the 14th in India.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-13T19:00:00Z"));
  nav.params = new URLSearchParams();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const standard = () =>
  month([
    d("2026-11-02", { status: "CHECKED_OUT", checkInAt: "2026-11-02T04:00:00Z", checkOutAt: "2026-11-02T12:30:00Z", workedMinutes: 510, late: true, lateMinutes: 30 }),
    d("2026-11-03", { status: "CHECKED_IN", checkInAt: "2026-11-03T04:00:00Z" }),
    d("2026-11-04", { status: "ON_LEAVE", onLeave: true }),
    d("2026-11-05", { status: "CHECKED_OUT", onLeave: true, leaveHalf: true, workedMinutes: 240, checkInAt: "2026-11-05T04:00:00Z" }),
    d("2026-11-06"),
    d("2026-11-07", { weeklyOff: true }),
    d("2026-11-08", { holiday: "Diwali" }),
    d("2026-11-14"),
    d("2026-11-15", { future: true }),
  ]);

describe("MonthCalendar", () => {
  it("asks for this month in India for the given person and titles it", () => {
    standard();
    render(<MonthCalendar userId="u1" />);
    expect(q.useAttendanceMonth).toHaveBeenCalledWith({ month: "2026-11", userId: "u1" });
    expect(screen.getByRole("heading", { name: "November 2026" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "This month" })).toHaveProperty("disabled", true);
  });

  it("prints the summary totals, with a warning on late days and a note for open days", () => {
    month([d("2026-11-14")], { openDays: 2 });
    render(<MonthCalendar userId="u1" />);
    expect(screen.getByText("Days present").nextElementSibling?.textContent).toBe("5");
    expect(screen.getByText("Days late").nextElementSibling?.className).toContain("text-warning");
    expect(screen.getByText("Days on leave").nextElementSibling?.textContent).toBe("1");
    expect(screen.getByText("Hours worked").nextElementSibling?.textContent).toBe("40h 0m");
    expect(screen.getByText("2 without a check-out")).toBeTruthy();
  });

  it("does not warn about late days when there are none", () => {
    month([d("2026-11-14")], { daysLate: 0 });
    render(<MonthCalendar userId="u1" />);
    expect(screen.getByText("Days late").nextElementSibling?.className).not.toContain("text-warning");
    expect(screen.queryByText(/without a check-out/)).toBeNull();
  });

  it("describes every day for a screen reader", () => {
    standard();
    render(<MonthCalendar userId="u1" />);
    expect(screen.getByRole("button", { name: "Mon, 2 Nov, 2026, Present, Late 30m, worked 8h 30m" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tue, 3 Nov, 2026, Checked in" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Wed, 4 Nov, 2026, On leave" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Thu, 5 Nov, 2026, Present, worked 4h 0m, half-day leave" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Fri, 6 Nov, 2026, No check-in" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sat, 7 Nov, 2026, No check-in, weekly off" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sun, 8 Nov, 2026, No check-in, holiday, Diwali" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sun, 15 Nov, 2026, Upcoming" })).toBeTruthy();
  });

  it("marks today (the India date) and details it by default", () => {
    standard();
    render(<MonthCalendar userId="u1" />);
    const today = screen.getByRole("button", { name: "Sat, 14 Nov, 2026, No check-in" });
    expect(today.getAttribute("aria-current")).toBe("date");
    expect(today.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("No check-in this day.")).toBeTruthy();
  });

  it("offsets the first of the month to its Monday-first weekday", () => {
    standard();
    const { container } = render(<MonthCalendar userId="u1" />);
    // 1 Nov 2026 is a Sunday, so six blank cells come first.
    expect(container.querySelectorAll("li[aria-hidden=true]").length).toBe(6);
  });

  it("shows the picked day in full: times, worked time and its leave badge", async () => {
    standard();
    const user = userEvent.setup({ advanceTimers: () => undefined });
    render(<MonthCalendar userId="u1" />);
    await user.click(screen.getByRole("button", { name: /^Mon, 2 Nov, 2026/ }));
    const detail = screen.getByRole("heading", { name: "Mon, 2 Nov, 2026" }).parentElement?.parentElement as HTMLElement;
    expect(within(detail).getByText("9:30 am")).toBeTruthy();
    expect(within(detail).getByText("6:00 pm")).toBeTruthy();
    expect(within(detail).getByText("8h 30m")).toBeTruthy();
    expect(within(detail).getByText("Late 30m")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /^Thu, 5 Nov, 2026/ }));
    expect(screen.getAllByText("Half-day leave").length).toBeGreaterThan(0);
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: /^Wed, 4 Nov, 2026/ }));
    expect(screen.getByText("Approved leave.")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /^Sun, 8 Nov, 2026/ }));
    expect(screen.getByText("Holiday: Diwali")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /^Sat, 7 Nov, 2026/ }));
    expect(screen.getByText("Weekly off")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /^Sun, 15 Nov, 2026/ }));
    expect(screen.getByText("Nothing to show yet.")).toBeTruthy();
  });

  it("whole-day leave on a checked-in day reads On leave", async () => {
    month([d("2026-11-14", { status: "CHECKED_IN", onLeave: true, checkInAt: "2026-11-14T04:00:00Z" })]);
    render(<MonthCalendar userId="u1" />);
    expect(screen.getAllByText("On leave").length).toBeGreaterThan(0);
  });

  it("steps to the previous and next month through the URL", async () => {
    standard();
    const user = userEvent.setup({ advanceTimers: () => undefined });
    render(<MonthCalendar userId="u1" />);
    await user.click(screen.getByRole("button", { name: "Previous month" }));
    expect(nav.replace).toHaveBeenCalledWith("/attendance?month=2026-10", { scroll: false });
    await user.click(screen.getByRole("button", { name: "Next month" }));
    expect(nav.replace).toHaveBeenLastCalledWith("/attendance?month=2026-12", { scroll: false });
  });

  it("goes back to this month and clears the key", async () => {
    nav.params = new URLSearchParams("month=2026-09");
    standard();
    const user = userEvent.setup({ advanceTimers: () => undefined });
    render(<MonthCalendar userId="u1" />);
    expect(q.useAttendanceMonth).toHaveBeenCalledWith({ month: "2026-09", userId: "u1" });
    await user.click(screen.getByRole("button", { name: "This month" }));
    expect(nav.replace).toHaveBeenCalledWith("/attendance", { scroll: false });
  });

  it("falls back to this month for a malformed ?month", () => {
    nav.params = new URLSearchParams("month=banana");
    standard();
    render(<MonthCalendar userId="u1" />);
    expect(q.useAttendanceMonth).toHaveBeenCalledWith({ month: "2026-11", userId: "u1" });
  });

  it("shows a skeleton while loading and the API's sentence on failure, never a fake grid", () => {
    q.useAttendanceMonth.mockReturnValue({ data: undefined, isPending: true, error: null });
    const { container, unmount } = render(<MonthCalendar userId="u1" />);
    expect(container.querySelector("[data-slot=skeleton]")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Legend" })).toBeNull();
    unmount();
    q.useAttendanceMonth.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Month failed."]) });
    render(<MonthCalendar userId="u1" />);
    expect(screen.getByText("Month failed.")).toBeTruthy();
  });

  it("shows no detail card when the month has no days", () => {
    month([]);
    render(<MonthCalendar userId="u1" />);
    expect(screen.getByRole("list", { name: "Legend" })).toBeTruthy();
    expect(screen.queryByText("No check-in this day.")).toBeNull();
  });
});
