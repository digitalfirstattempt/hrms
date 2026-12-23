import { describe, expect, it } from "vitest";
import {
  DEFAULT_TRACKER_SORT,
  TRACKER_PANEL_KEYS,
  nextTrackerSort,
  parseTrackerSort,
  trackerFiltered,
  trackerFilters,
  trackerPanelCount,
} from "./client-tracker-filters";

const read = (query: string) => trackerFilters(new URLSearchParams(query));

describe("parseTrackerSort (T-2503)", () => {
  it("reads a known column both ways", () => {
    expect(parseTrackerSort("name")).toBe("name");
    expect(parseTrackerSort("-dateOfBirth")).toBe("-dateOfBirth");
  });

  it.each([null, "", "-", "latestInterview", "--name", "toString"])("falls back to newest put forward for %j", (value) => {
    expect(parseTrackerSort(value)).toBe(DEFAULT_TRACKER_SORT);
  });
});

describe("nextTrackerSort (T-2503)", () => {
  it("flips the same column", () => {
    expect(nextTrackerSort("name", "name")).toBe("-name");
    expect(nextTrackerSort("-name", "name")).toBe("name");
  });

  it("starts a new column A to Z, a time newest first", () => {
    expect(nextTrackerSort("-createdAt", "email")).toBe("email");
    expect(nextTrackerSort("name", "clientFormFilledAt")).toBe("-clientFormFilledAt");
    expect(nextTrackerSort("name", "createdAt")).toBe("-createdAt");
    expect(nextTrackerSort("name", "interview")).toBe("-interview");
  });
});

describe("trackerFilters (T-2503)", () => {
  it("is empty with nothing in the URL", () => {
    const f = read("");
    expect(Object.values(f).every((v) => v === undefined)).toBe(true);
    expect(trackerFiltered(f)).toBe(false);
    expect(trackerPanelCount(f)).toBe(0);
  });

  it("reads every filter, a position without a client included", () => {
    const f = read(
      "requirement=r1&q=deepa&qualification=B.Com&experience=FRESHER&owner=u1&interviewFrom=2026-12-01&interviewTo=2026-12-31&form=NOT_FILLED&vendor=v1&filledFrom=2026-12-02&filledTo=2026-12-03&dobFrom=1999-01-01&dobTo=2004-12-31",
    );
    expect(f).toEqual({
      clientId: undefined,
      requirementId: "r1",
      q: "deepa",
      qualification: "B.Com",
      experience: "FRESHER",
      ownerId: "u1",
      interviewFrom: "2026-12-01",
      interviewTo: "2026-12-31",
      form: "NOT_FILLED",
      vendorId: "v1",
      filledFrom: "2026-12-02",
      filledTo: "2026-12-03",
      dobFrom: "1999-01-01",
      dobTo: "2004-12-31",
    });
    expect(trackerPanelCount(f)).toBe(8);
  });

  it("drops unknown choices and impossible days instead of sending them", () => {
    const f = read("experience=SENIOR&form=yes&interviewFrom=2026-02-31&interviewTo=31-12-2026&filledFrom=2026-13-01&filledTo=x&dobFrom=2001-02-29&dobTo=1");
    expect(trackerFiltered(f)).toBe(false);
  });

  it.each(["filledFrom", "filledTo", "dobFrom", "dobTo"])("counts a range once from %s alone (T-2512)", (key) => {
    expect(trackerPanelCount(read(`${key}=2001-12-01`))).toBe(1);
  });

  it("counts the interview range once, whichever end is set", () => {
    expect(trackerPanelCount(read("interviewFrom=2026-12-01"))).toBe(1);
    expect(trackerPanelCount(read("interviewTo=2026-12-01"))).toBe(1);
  });

  it("counts client, position and search as filters but not in the panel", () => {
    const f = read("client=c1&q=x");
    expect(trackerFiltered(f)).toBe(true);
    expect(trackerPanelCount(f)).toBe(0);
  });
});

describe("TRACKER_PANEL_KEYS", () => {
  it("clears the panel's filters, never client, position, search or sort", () => {
    expect([...TRACKER_PANEL_KEYS]).toEqual(["qualification", "experience", "owner", "vendor", "interviewFrom", "interviewTo", "form", "filledFrom", "filledTo", "dobFrom", "dobTo"]);
  });
});
