// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { TodayCard } from "./today-card";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean };
const q = vi.hoisted(() => ({ useTodayAttendance: vi.fn(), useCheck: vi.fn(), useBreak: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/api/client", () => ({ api: {} }));

let check: Mutation;
let rest: Mutation;

const base = {
  day: "2026-11-13",
  status: "NOT_CHECKED_IN",
  shiftStart: "09:30",
  shiftEnd: "18:30",
  idleMinutes: 10,
  leaveHalf: false,
  breakStartedAt: null,
  breakAuto: false,
  record: null,
};
// 04:00Z is 09:30 in India; 12:30Z is 18:00.
const rec = (over: Record<string, unknown> = {}) => ({
  checkInAt: "2026-11-13T04:00:00Z",
  checkOutAt: null,
  breakMinutes: 0,
  workedMinutes: null,
  lateMinutes: 0,
  ...over,
});
const today = (over: Record<string, unknown> = {}) => q.useTodayAttendance.mockReturnValue({ data: { ...base, ...over }, isPending: false, error: null });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  check = { mutate: vi.fn(), isPending: false };
  rest = { mutate: vi.fn(), isPending: false };
  q.useCheck.mockReturnValue(check);
  q.useBreak.mockReturnValue(rest);
});
afterEach(cleanup);

describe("TodayCard", () => {
  it("shows a skeleton while loading and the API's sentence on a failure", () => {
    q.useTodayAttendance.mockReturnValue({ data: undefined, isPending: true, error: null });
    const { container, rerender } = render(<TodayCard />);
    expect(container.querySelector("[data-slot=skeleton]")).toBeTruthy();
    q.useTodayAttendance.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Attendance is down."]) });
    rerender(<TodayCard />);
    expect(screen.getByText("Attendance is down.")).toBeTruthy();
  });

  it("offers Check in before the day starts, shows the shift and checks in with a toast in India time", async () => {
    today();
    const user = userEvent.setup();
    render(<TodayCard />);
    expect(screen.getByText("Shift 09:30–18:30")).toBeTruthy();
    expect(screen.getByText(/After 10 minutes with no keyboard/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Check out/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: /Check in/ }));
    const [action, opts] = check.mutate.mock.calls[0];
    expect(action).toBe("in");
    opts.onSuccess({ record: { checkInAt: "2026-11-13T04:00:00Z" } });
    expect(toast.success).toHaveBeenCalledWith("Checked in at 9:30 am.");
  });

  it("falls back to the current time in the toast when the answer has no record, and toasts a 409", async () => {
    today({ idleMinutes: 1, shiftStart: null, shiftEnd: null });
    const user = userEvent.setup();
    render(<TodayCard />);
    expect(screen.getByText("Shift No shift")).toBeTruthy();
    expect(screen.getByText(/After 1 minute with no keyboard/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Check in/ }));
    const [, opts] = check.mutate.mock.calls[0];
    opts.onSuccess({ record: null });
    expect(toast.success).toHaveBeenCalledTimes(1);
    opts.onError(new ApiError(409, ["You already checked in today."]));
    expect(toast.error).toHaveBeenCalledWith("You already checked in today.");
  });

  it("checks out and says goodbye", async () => {
    today({ status: "CHECKED_IN", record: rec() });
    const user = userEvent.setup();
    render(<TodayCard />);
    await user.click(screen.getByRole("button", { name: /Check out/ }));
    const [action, opts] = check.mutate.mock.calls[0];
    expect(action).toBe("out");
    opts.onSuccess({ record: rec() });
    expect(toast.success).toHaveBeenCalledWith("Checked out. See you tomorrow.");
  });

  it("starts a break, and toasts the start and the API's error", async () => {
    today({ status: "CHECKED_IN", record: rec() });
    const user = userEvent.setup();
    render(<TodayCard />);
    await user.click(screen.getByRole("button", { name: /Start break/ }));
    const [action, opts] = rest.mutate.mock.calls[0];
    expect(action).toBe("start");
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Break started.");
    opts.onError(new ApiError(403, ["Not allowed."]));
    expect(toast.error).toHaveBeenCalledWith("Not allowed.");
  });

  it("shows the running break, offers End break and welcomes the person back", async () => {
    today({ status: "CHECKED_IN", record: rec(), breakStartedAt: "2026-11-13T07:30:00Z", breakAuto: true, leaveHalf: true });
    const user = userEvent.setup();
    render(<TodayCard />);
    expect(screen.getByText("Automatic break since 1:00 pm")).toBeTruthy();
    expect(screen.getByText("Half-day leave")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Start break/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: /End break/ }));
    const [action, opts] = rest.mutate.mock.calls[0];
    expect(action).toBe("end");
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Welcome back. Break ended.");
  });

  it("labels a break the person started themselves as On break", () => {
    today({ status: "CHECKED_IN", record: rec(), breakStartedAt: "2026-11-13T07:30:00Z" });
    render(<TodayCard />);
    expect(screen.getByText("On break since 1:00 pm")).toBeTruthy();
  });

  it("disables the buttons while a request is running", () => {
    today({ status: "CHECKED_IN", record: rec() });
    check.isPending = true;
    render(<TodayCard />);
    expect((screen.getByRole("button", { name: /Check out/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /Start break/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("prints the day's times, breaks, worked hours and late mark once checked out", () => {
    today({ status: "CHECKED_OUT", record: rec({ checkOutAt: "2026-11-13T12:30:00Z", breakMinutes: 45, workedMinutes: 495, lateMinutes: 45 }) });
    render(<TodayCard />);
    expect(screen.getByText("9:30 am")).toBeTruthy();
    expect(screen.getByText("6:00 pm")).toBeTruthy();
    expect(screen.getByText("45m")).toBeTruthy();
    expect(screen.getByText("8h 15m")).toBeTruthy();
    expect(screen.getByText("Late 45m")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Check/ })).toBeNull();
  });

  it("shows dashes for a day still open with no shift to be late against", () => {
    today({ status: "CHECKED_IN", record: rec({ lateMinutes: null }) });
    render(<TodayCard />);
    expect(screen.getAllByText("—").length).toBe(3);
  });

  it("says On time when nobody was late", () => {
    today({ status: "CHECKED_IN", record: rec() });
    render(<TodayCard />);
    expect(screen.getByText("On time")).toBeTruthy();
  });
});
