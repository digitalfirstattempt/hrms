import { INTERVIEW_RESULT_FILTER_LABEL, INTERVIEW_STATUS_LABEL } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { splitTabs } from "@/components/patterns/status-tabs";
import {
  INTERVIEW_KPIS,
  interviewKpiHref,
  isOffTabStatus,
  LINEUP_STATUSES,
  MAX_VISIBLE_TABS,
  legacyResultChanges,
  lineupAllCount,
  lineupCounts,
  lineupStatusHref,
  lineupStatusLabel,
  lineupStatusTabs,
  readLineupStatus,
} from "./status-tabs";

const search = (query: string) => new URLSearchParams(query);

describe("LINEUP_STATUSES (T-2470)", () => {
  it("is the Interviews tab: Scheduled, Rescheduled and Not attended, then Cancelled (T-2560)", () => {
    expect(LINEUP_STATUSES).toEqual(["SCHEDULED", "RESCHEDULED", "NO_SHOW", "CANCELLED"]);
  });

  it("shows All plus the four in the row, nothing under More", () => {
    const { visible, overflow } = splitTabs(["ALL", ...LINEUP_STATUSES], MAX_VISIBLE_TABS);
    expect(visible).toEqual(["ALL", "SCHEDULED", "RESCHEDULED", "NO_SHOW", "CANCELLED"]);
    expect(overflow).toEqual([]);
  });
});

describe("lineupStatusLabel", () => {
  it("reads the tab labels, Not attended for No show", () => {
    expect(LINEUP_STATUSES.map((status) => lineupStatusLabel(status, "TODAY"))).toEqual(["Scheduled", "Rescheduled", "Not attended", "Cancelled"]);
  });

  it("reads the shared labels of a status or result off the tabs", () => {
    expect(lineupStatusLabel("COMPLETED")).toBe(INTERVIEW_STATUS_LABEL.COMPLETED);
    expect(lineupStatusLabel("NOT_INTERESTED")).toBe(INTERVIEW_RESULT_FILTER_LABEL.NOT_INTERESTED);
    expect(lineupStatusLabel("PENDING")).toBe("Pending");
  });
});

describe("isOffTabStatus (T-2470)", () => {
  it("is false for All and each tab", () => {
    expect(isOffTabStatus(undefined)).toBe(false);
    for (const status of LINEUP_STATUSES) expect(isOffTabStatus(status)).toBe(false);
  });

  it.each(["COMPLETED", "SELECTED", "PENDING", "HOLD"] as const)("is true for %s, opened by a card or an older link", (status) => {
    expect(isOffTabStatus(status)).toBe(true);
  });
});

describe("readLineupStatus", () => {
  it("is All for no key, an empty key and an unknown value", () => {
    expect(readLineupStatus(search(""))).toBeUndefined();
    expect(readLineupStatus(search("status="))).toBeUndefined();
    expect(readLineupStatus(search("status=DONE"))).toBeUndefined();
    expect(readLineupStatus(search("status=scheduled"))).toBeUndefined();
  });

  it("reads a tab, an interview status and a result from ?status=", () => {
    expect(readLineupStatus(search("status=RESCHEDULED"))).toBe("RESCHEDULED");
    expect(readLineupStatus(search("status=CANCELLED"))).toBe("CANCELLED");
    expect(readLineupStatus(search("when=PAST&status=PENDING"))).toBe("PENDING");
  });

  it("falls back to the older ?result= key", () => {
    expect(readLineupStatus(search("result=HOLD"))).toBe("HOLD");
    expect(readLineupStatus(search("status=BAD&result=SELECTED"))).toBe("SELECTED");
  });

  it("does not take an interview status or junk from ?result=", () => {
    expect(readLineupStatus(search("result=SCHEDULED"))).toBeUndefined();
    expect(readLineupStatus(search("result=x"))).toBeUndefined();
  });

  it("prefers ?status= when both are set", () => {
    expect(readLineupStatus(search("status=NO_SHOW&result=SELECTED"))).toBe("NO_SHOW");
  });
});

describe("legacyResultChanges", () => {
  it("is null when the URL has no result key", () => {
    expect(legacyResultChanges(search("status=SELECTED&when=PAST"))).toBeNull();
  });

  it("moves a known result to ?status=", () => {
    expect(legacyResultChanges(search("result=REJECTED"))).toEqual({ result: null, status: "REJECTED" });
  });

  it("keeps a status already set and drops the result", () => {
    expect(legacyResultChanges(search("status=COMPLETED&result=REJECTED"))).toEqual({ result: null, status: "COMPLETED" });
  });

  it("only removes an unknown or empty result", () => {
    expect(legacyResultChanges(search("result=x"))).toEqual({ result: null, status: null });
    expect(legacyResultChanges(search("result="))).toEqual({ result: null, status: null });
  });
});

describe("interviewKpiHref (T-2462)", () => {
  it("opens the list each card counts, in the order of the strip", () => {
    // 9 Dec 2026 is a Wednesday: the week is 7 to 13 Dec.
    expect(INTERVIEW_KPIS.map((kpi) => interviewKpiHref(kpi, "2026-12-09"))).toEqual([
      "/interviews?when=TODAY",
      "/interviews?when=WEEK",
      "/interviews",
      "/interviews?when=PAST&status=PENDING",
      "/interviews?when=PAST&status=SELECTED&from=2026-12-07&to=2026-12-13",
      "/interviews?when=PAST&status=NO_SHOW&from=2026-12-07&to=2026-12-13",
    ]);
  });

  it("takes a Sunday into the week that started the Monday before", () => {
    expect(interviewKpiHref("selected", "2026-12-13")).toBe("/interviews?when=PAST&status=SELECTED&from=2026-12-07&to=2026-12-13");
  });

  it("crosses the month edge for a week spanning November and December", () => {
    expect(interviewKpiHref("noShow", "2026-12-02")).toBe("/interviews?when=PAST&status=NO_SHOW&from=2026-11-30&to=2026-12-06");
  });

  it("keeps another pathname", () => {
    expect(interviewKpiHref("today", "2026-12-09", "/x")).toBe("/x?when=TODAY");
  });
});

describe("lineupAllCount", () => {
  it("is the list's own total while All is open, whatever the count read says (T-2395)", () => {
    expect(lineupAllCount(undefined, 2, 1)).toBe(2);
    expect(lineupAllCount(undefined, 0, 7)).toBe(0);
    expect(lineupAllCount(undefined, 2, undefined)).toBe(2);
  });

  it("is the count read for All while the list loads", () => {
    expect(lineupAllCount(undefined, undefined, 5)).toBe(5);
    expect(lineupAllCount(undefined, undefined, undefined)).toBeUndefined();
  });

  it("is the count read for All on a status tab, never that tab's list total", () => {
    expect(lineupAllCount("SCHEDULED", 2, 9)).toBe(9);
    expect(lineupAllCount("PENDING", 2, undefined)).toBeUndefined();
  });
});

describe("lineupCounts (T-2377a)", () => {
  const TABS = { all: 12, SCHEDULED: 9, RESCHEDULED: 3, NO_SHOW: 0, CANCELLED: 5, COMPLETED: 8, SELECTED: 4, REJECTED: 2, NOT_INTERESTED: 1, HOLD: 1, PENDING: 6 };

  it("splits the API's tab counts into All and each status, a zero kept", () => {
    const { all, ...byStatus } = TABS;
    expect(lineupCounts(TABS)).toEqual({ all, byStatus });
  });

  it("is empty while the counts load or after a failed read", () => {
    expect(lineupCounts(undefined)).toEqual({ all: undefined, byStatus: {} });
  });

  it("fills the pill of every tab, Cancelled included", () => {
    expect(lineupStatusTabs(lineupCounts(TABS).byStatus, "PAST").map((t) => t.count)).toEqual([9, 3, 0, 5]);
  });
});

describe("lineupStatusHref", () => {
  it("sets the status and keeps the other keys", () => {
    expect(lineupStatusHref("/interviews", search("when=PAST&q=deepa"), "PENDING")).toBe("/interviews?when=PAST&q=deepa&status=PENDING");
  });

  it("goes back to page 1 and drops an older result key", () => {
    expect(lineupStatusHref("/interviews", search("page=3&result=HOLD&status=HOLD"), "SELECTED")).toBe("/interviews?status=SELECTED");
  });
});

describe("lineupStatusTabs", () => {
  it("lists every status in order with its shared label", () => {
    const tabs = lineupStatusTabs({}, "TODAY");
    expect(tabs.map((t) => t.value)).toEqual([...LINEUP_STATUSES]);
    expect(tabs.map((t) => t.label)).toEqual(LINEUP_STATUSES.map((status) => lineupStatusLabel(status, "TODAY")));
  });

  it("shows a count only where one was read, zero included", () => {
    const tabs = lineupStatusTabs({ SCHEDULED: 7, NO_SHOW: 0 }, "TODAY");
    const count = (value: string) => tabs.find((t) => t.value === value)?.count;
    expect(count("SCHEDULED")).toBe(7);
    expect(count("NO_SHOW")).toBe(0);
    expect(count("PENDING")).toBeUndefined();
    expect(count("CANCELLED")).toBeUndefined();
  });

  it("gives the open tab the list's total when it has no count of its own", () => {
    const tabs = lineupStatusTabs({ SCHEDULED: 7 }, "TODAY", { status: "NO_SHOW", total: 4 });
    expect(tabs.find((t) => t.value === "NO_SHOW")?.count).toBe(4);
    expect(tabs.find((t) => t.value === "RESCHEDULED")?.count).toBeUndefined();
  });

  it("keeps the read count over the list's total, and shows none while the list loads", () => {
    expect(lineupStatusTabs({ SCHEDULED: 7 }, "TODAY", { status: "SCHEDULED", total: 99 }).find((t) => t.value === "SCHEDULED")?.count).toBe(7);
    expect(lineupStatusTabs({}, "TODAY", { status: "HOLD", total: undefined }).find((t) => t.value === "HOLD")?.count).toBeUndefined();
    expect(lineupStatusTabs({}, "TODAY", { status: undefined, total: 12 }).every((t) => t.count === undefined)).toBe(true);
  });
});
