import { describe, expect, it } from "vitest";
import { recipientsText, scheduleReportName, scheduleWhen } from "./schedule-format";

describe("scheduleReportName", () => {
  it("adds the status filter's label when there is one", () => {
    expect(scheduleReportName({ kind: "CLIENT", statusFilter: "ACTIVE" })).toBe("Client performance, Active");
  });

  it("is the report's name without a filter, or when the report has none", () => {
    expect(scheduleReportName({ kind: "CLIENT", statusFilter: null })).toBe("Client performance");
    expect(scheduleReportName({ kind: "RECRUITER", statusFilter: null })).toBe("Recruiter performance");
  });
});

describe("scheduleWhen", () => {
  it("names the weekday of a weekly schedule", () => {
    expect(scheduleWhen({ frequency: "WEEKLY", weekday: 1, dayOfMonth: null, time: "09:00" })).toBe("Every Monday at 09:00");
    expect(scheduleWhen({ frequency: "WEEKLY", weekday: 7, dayOfMonth: null, time: "18:30" })).toBe("Every Sunday at 18:30");
  });

  it("names the day of a monthly schedule", () => {
    expect(scheduleWhen({ frequency: "MONTHLY", weekday: null, dayOfMonth: 5, time: "08:00" })).toBe("Day 5 of every month at 08:00");
  });
});

describe("recipientsText", () => {
  it("lists one or two people and counts the rest", () => {
    expect(recipientsText([])).toBe("No one");
    expect(recipientsText([{ name: "Deepa" }])).toBe("Deepa");
    expect(recipientsText([{ name: "Deepa" }, { name: "Deepa Rao" }])).toBe("Deepa, Deepa Rao");
    expect(recipientsText([{ name: "A" }, { name: "B" }, { name: "C" }, { name: "D" }])).toBe("A, B and 2 more");
  });
});

describe("scheduleReportName for a saved report (T-2300)", () => {
  it("shows the saved report's name", () => {
    expect(scheduleReportName({ kind: null, statusFilter: null, builderReport: { name: "Open submissions" } })).toBe("Open submissions (saved report)");
  });

  it("copes with a saved report that is missing", () => {
    expect(scheduleReportName({ kind: null, statusFilter: null, builderReport: null })).toBe("Saved report");
  });
});
