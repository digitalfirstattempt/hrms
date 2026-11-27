import { INTERVIEW_RESULT_FILTERS, INTERVIEW_RESULT_FILTER_LABEL, INTERVIEW_STATUSES, INTERVIEW_STATUS_LABEL } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { splitTabs } from "@/components/patterns/status-tabs";
import {
  COUNTED_STATUSES,
  KPI_STATUSES,
  LINEUP_STATUSES,
  MAX_VISIBLE_TABS,
  legacyResultChanges,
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

  it("counts exactly the statuses in the row, and every KPI card is one of them", () => {
    expect(COUNTED_STATUSES).toEqual(["SCHEDULED", "PENDING", "COMPLETED", "NO_SHOW", "SELECTED", "REJECTED"]);
    for (const status of KPI_STATUSES) expect(COUNTED_STATUSES).toContain(status);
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
  it("reads All for the time tab first, then each counted status on every date", () => {
    expect(lineupTotalFilters("TODAY")).toEqual([
      { when: "TODAY" },
      { status: "SCHEDULED" },
      { result: "PENDING" },
      { status: "COMPLETED" },
      { status: "NO_SHOW" },
      { result: "SELECTED" },
      { result: "REJECTED" },
    ]);
  });

  it("narrows every count by the search and the dashboard outcome", () => {
    const filters = lineupTotalFilters("PAST", { q: "deepa", outcome: "SELECTED" });
    expect(filters).toHaveLength(COUNTED_STATUSES.length + 1);
    expect(filters[0]).toEqual({ q: "deepa", outcome: "SELECTED", when: "PAST" });
    for (const filter of filters) expect(filter).toMatchObject({ q: "deepa", outcome: "SELECTED" });
    expect(filters.slice(1).every((f) => f.when === undefined)).toBe(true);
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
