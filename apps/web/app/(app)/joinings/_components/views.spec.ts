import { afterEach, describe, expect, it, vi } from "vitest";
import { joiningView, joiningsFilter, replacementDaysLabel } from "./views";

afterEach(() => {
  vi.useRealTimers();
});

describe("joiningView", () => {
  it("reads today and tomorrow, and falls back to the month view", () => {
    expect(joiningView("today")).toBe("today");
    expect(joiningView("tomorrow")).toBe("tomorrow");
    expect(joiningView("month")).toBe("month");
    expect(joiningView(null)).toBe("month");
    expect(joiningView("TODAY")).toBe("month");
  });
});

describe("joiningsFilter", () => {
  it("is every Pending joining for the pending view, with no date (T-2157)", () => {
    expect(joiningView("pending")).toBe("pending");
    expect(joiningsFilter("pending", "2026-03")).toEqual({ status: "SCHEDULED" });
  });

  it("is the dropped-after-joining list for the dropped view, with no date", () => {
    expect(joiningView("dropped")).toBe("dropped");
    expect(joiningsFilter("dropped", "2026-03")).toEqual({ droppedAfterJoining: true });
  });

  it("is one India day for Today and Tomorrow, moving at India midnight (18:30 UTC)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-09T18:29:59.000Z"));
    expect(joiningsFilter("today", "")).toEqual({ from: "2026-10-09", to: "2026-10-09" });
    expect(joiningsFilter("tomorrow", "")).toEqual({ from: "2026-10-10", to: "2026-10-10" });
    // 19:00 UTC on 9 Oct is 00:30 on 10 Oct in India: yesterday's Tomorrow is now Today.
    vi.setSystemTime(new Date("2026-10-09T19:00:00.000Z"));
    expect(joiningsFilter("today", "")).toEqual({ from: "2026-10-10", to: "2026-10-10" });
    expect(joiningsFilter("tomorrow", "")).toEqual({ from: "2026-10-11", to: "2026-10-11" });
  });

  it("crosses a month and a year end", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-31T06:00:00.000Z"));
    expect(joiningsFilter("tomorrow", "")).toEqual({ from: "2027-01-01", to: "2027-01-01" });
  });

  it("ignores the month in the URL for a day view", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-09T19:00:00.000Z"));
    expect(joiningsFilter("today", "2026-03")).toEqual({ from: "2026-10-10", to: "2026-10-10" });
  });

  it("is the month in the URL for the month view, or this India month", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-31T19:00:00.000Z"));
    expect(joiningsFilter("month", "2026-03")).toEqual({ month: "2026-03" });
    expect(joiningsFilter("month", "")).toEqual({ month: "2026-11" });
    expect(joiningsFilter("month", "2026-13")).toEqual({ month: "2026-11" });
  });
});

describe("replacementDaysLabel", () => {
  it("words days left, today and overdue", () => {
    expect(replacementDaysLabel(3)).toBe("3 days left");
    expect(replacementDaysLabel(1)).toBe("1 day left");
    expect(replacementDaysLabel(0)).toBe("Due today");
    expect(replacementDaysLabel(-1)).toBe("Overdue by 1 day");
    expect(replacementDaysLabel(-4)).toBe("Overdue by 4 days");
  });

  it("reads the replacements view", () => {
    expect(joiningView("replacements")).toBe("replacements");
  });
});
