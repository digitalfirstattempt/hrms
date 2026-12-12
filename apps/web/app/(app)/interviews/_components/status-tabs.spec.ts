import { INTERVIEW_RESULT_FILTERS, INTERVIEW_RESULT_FILTER_LABEL, INTERVIEW_STATUSES, INTERVIEW_STATUS_LABEL } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { splitTabs } from "@/components/patterns/status-tabs";
import {
  COUNTED_STATUSES,
  INTERVIEW_KPIS,
  interviewKpiHref,
  readListRange,
  LINEUP_STATUSES,
  MAX_VISIBLE_TABS,
  legacyResultChanges,
  lineupAllCount,
  lineupCounts,
  lineupStatusHref,
  lineupStatusLabel,
  lineupStatusQuery,
  lineupStatusTabs,
  lineupTotalFilters,
  readLineupStatus,
} from "./status-tabs";

const search = (query: string) => new URLSearchParams(query);

describe("LINEUP_STATUSES", () => {
  it("holds every interview status and every tracker result once", () => {
    expect([...LINEUP_STATUSES].sort()).toEqual([...INTERVIEW_STATUSES, ...INTERVIEW_RESULT_FILTERS].sort());
    expect(new Set(LINEUP_STATUSES).size).toBe(LINEUP_STATUSES.length);
  });

  it("is in pipeline order: booked, waiting, held, results, called off", () => {
    expect(LINEUP_STATUSES).toEqual(["SCHEDULED", "PENDING", "COMPLETED", "NO_SHOW", "SELECTED", "REJECTED", "HOLD", "NOT_INTERESTED", "CANCELLED"]);
  });

  it("shows All plus six in the row and folds three into More", () => {
    const { visible, overflow } = splitTabs(["ALL", ...LINEUP_STATUSES], MAX_VISIBLE_TABS);
    expect(visible).toHaveLength(7);
    expect(visible).toEqual(["ALL", "SCHEDULED", "PENDING", "COMPLETED", "NO_SHOW", "SELECTED", "REJECTED"]);
    expect(overflow).toEqual(["HOLD", "NOT_INTERESTED", "CANCELLED"]);
  });

  it("counts exactly the statuses in the row", () => {
    expect(COUNTED_STATUSES).toEqual(["SCHEDULED", "PENDING", "COMPLETED", "NO_SHOW", "SELECTED", "REJECTED"]);
  });
});

describe("lineupStatusLabel", () => {
  it("reads the shared labels of both lists", () => {
    expect(lineupStatusLabel("NO_SHOW")).toBe(INTERVIEW_STATUS_LABEL.NO_SHOW);
    expect(lineupStatusLabel("NOT_INTERESTED")).toBe(INTERVIEW_RESULT_FILTER_LABEL.NOT_INTERESTED);
    expect(lineupStatusLabel("PENDING")).toBe("Pending");
  });
});

describe("readLineupStatus", () => {
  it("is All for no key, an empty key and an unknown value", () => {
    expect(readLineupStatus(search(""))).toBeUndefined();
    expect(readLineupStatus(search("status="))).toBeUndefined();
    expect(readLineupStatus(search("status=DONE"))).toBeUndefined();
    expect(readLineupStatus(search("status=scheduled"))).toBeUndefined();
  });

  it("reads an interview status and a result from ?status=", () => {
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

describe("lineupStatusQuery", () => {
  it("adds nothing for All", () => {
    expect(lineupStatusQuery(undefined)).toEqual({});
  });

  it.each(INTERVIEW_STATUSES)("sends the interview status %s as status", (status) => {
    expect(lineupStatusQuery(status)).toEqual({ status });
  });

  it.each(INTERVIEW_RESULT_FILTERS)("sends the result %s as result", (result) => {
    expect(lineupStatusQuery(result)).toEqual({ result });
  });
});

describe("lineupTotalFilters", () => {
  it("reads All first, then each counted status, all inside the time choice", () => {
    expect(lineupTotalFilters("TODAY")).toEqual([
      { when: "TODAY" },
      { when: "TODAY", status: "SCHEDULED" },
      { when: "TODAY", result: "PENDING" },
      { when: "TODAY", status: "COMPLETED" },
      { when: "TODAY", status: "NO_SHOW" },
      { when: "TODAY", result: "SELECTED" },
      { when: "TODAY", result: "REJECTED" },
    ]);
  });

  it.each(["TODAY", "UPCOMING", "PAST"] as const)("gives every count the table's time choice %s, so no count ignores it (T-2395)", (when) => {
    for (const filter of lineupTotalFilters(when)) expect(filter.when).toBe(when);
  });

  it("narrows every count by the search and the dashboard outcome", () => {
    const filters = lineupTotalFilters("PAST", { q: "deepa", outcome: "SELECTED" });
    expect(filters).toHaveLength(COUNTED_STATUSES.length + 1);
    expect(filters[0]).toEqual({ q: "deepa", outcome: "SELECTED", when: "PAST" });
    for (const filter of filters) expect(filter).toMatchObject({ q: "deepa", outcome: "SELECTED" });
    expect(filters.every((f) => f.when === "PAST")).toBe(true);
  });
});

describe("lineupTotalFilters with a day range (T-2462)", () => {
  it("narrows every count by the range too", () => {
    const filters = lineupTotalFilters("PAST", { from: "2026-12-07", to: "2026-12-13" });
    for (const filter of filters) expect(filter).toMatchObject({ when: "PAST", from: "2026-12-07", to: "2026-12-13" });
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

describe("readListRange (T-2462)", () => {
  it("reads a valid range", () => {
    expect(readListRange(search("from=2026-12-07&to=2026-12-13"))).toEqual({ from: "2026-12-07", to: "2026-12-13" });
    expect(readListRange(search("from=2026-12-07&to=2026-12-07"))).toEqual({ from: "2026-12-07", to: "2026-12-07" });
  });

  it.each(["", "from=2026-12-07", "to=2026-12-07", "from=2026-12-08&to=2026-12-07", "from=junk&to=2026-12-07", "from=2026-12-07&to=2026-13-40"])(
    "has no range for %s",
    (query) => {
      expect(readListRange(search(query))).toBeUndefined();
    },
  );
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

describe("lineupCounts", () => {
  it("maps the totals back to All and each counted status", () => {
    expect(lineupCounts([40, 9, 3, 12, 0, 5, 2])).toEqual({
      all: 40,
      byStatus: { SCHEDULED: 9, PENDING: 3, COMPLETED: 12, NO_SHOW: 0, SELECTED: 5, REJECTED: 2 },
    });
  });

  it("leaves out a count that is still loading or failed, and keeps a zero", () => {
    const counts = lineupCounts([undefined, 0, undefined, 4]);
    expect(counts.all).toBeUndefined();
    expect(counts.byStatus).toEqual({ SCHEDULED: 0, COMPLETED: 4 });
    expect("PENDING" in counts.byStatus).toBe(false);
  });

  it("is empty for no totals", () => {
    expect(lineupCounts([])).toEqual({ all: undefined, byStatus: {} });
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
    const tabs = lineupStatusTabs({});
    expect(tabs.map((t) => t.value)).toEqual([...LINEUP_STATUSES]);
    expect(tabs.map((t) => t.label)).toEqual(LINEUP_STATUSES.map(lineupStatusLabel));
  });

  it("shows a count only where one was read, zero included", () => {
    const tabs = lineupStatusTabs({ SCHEDULED: 7, NO_SHOW: 0 });
    const count = (value: string) => tabs.find((t) => t.value === value)?.count;
    expect(count("SCHEDULED")).toBe(7);
    expect(count("NO_SHOW")).toBe(0);
    expect(count("PENDING")).toBeUndefined();
    expect(count("CANCELLED")).toBeUndefined();
  });

  it("gives the open tab the list's total when it has no count of its own", () => {
    const tabs = lineupStatusTabs({ SCHEDULED: 7 }, { status: "CANCELLED", total: 4 });
    expect(tabs.find((t) => t.value === "CANCELLED")?.count).toBe(4);
    expect(tabs.find((t) => t.value === "HOLD")?.count).toBeUndefined();
  });

  it("keeps the read count over the list's total, and shows none while the list loads", () => {
    expect(lineupStatusTabs({ SCHEDULED: 7 }, { status: "SCHEDULED", total: 99 }).find((t) => t.value === "SCHEDULED")?.count).toBe(7);
    expect(lineupStatusTabs({}, { status: "HOLD", total: undefined }).find((t) => t.value === "HOLD")?.count).toBeUndefined();
    expect(lineupStatusTabs({}, { status: undefined, total: 12 }).every((t) => t.count === undefined)).toBe(true);
  });
});
