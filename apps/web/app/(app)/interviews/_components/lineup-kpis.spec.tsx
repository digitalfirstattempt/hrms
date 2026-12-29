// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { InterviewCounts } from "@/lib/interviews";
import { installDomPolyfills } from "@/lib/testing/dom";
import { LineupKpis } from "./lineup-kpis";
import { interviewKpiHref, type InterviewKpi } from "./status-tabs";

beforeEach(installDomPolyfills);
afterEach(cleanup);

const hrefFor = (kpi: InterviewKpi) => interviewKpiHref(kpi, "2026-12-09");
const strip = () => screen.getByRole("group", { name: "Interview numbers" });

const TABS: InterviewCounts["tabs"] = { all: 0, SCHEDULED: 0, RESCHEDULED: 0, NO_SHOW: 0, CANCELLED: 0, COMPLETED: 0, SELECTED: 0, REJECTED: 0, NOT_INTERESTED: 0, HOLD: 0, PENDING: 0 };

const COUNTS: InterviewCounts = {
  today: 4,
  thisWeek: 12,
  upcoming: 9,
  pending: 3,
  selected: 5,
  noShow: 1,
  previous: { today: 2, thisWeek: 12, selected: 0, noShow: 2 },
  tabs: TABS,
};

function show(counts: InterviewCounts | undefined, failed = false) {
  return render(<LineupKpis counts={counts} failed={failed} hrefFor={hrefFor} />);
}

describe("LineupKpis (T-2462)", () => {
  it("shows six cards in order, each a link to the view it counts", () => {
    show(COUNTS);
    const links = within(strip()).getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "/interviews?when=TODAY",
      "/interviews?when=WEEK",
      "/interviews",
      "/interviews?when=PAST&status=PENDING",
      "/interviews?when=PAST&status=SELECTED&from=2026-12-07&to=2026-12-13",
      "/interviews?when=PAST&status=NO_SHOW&from=2026-12-07&to=2026-12-13",
    ]);
    const cards: [string, string][] = [
      ["Today", "4"],
      ["This week", "12"],
      ["Upcoming", "9"],
      ["Pending outcome", "3"],
      ["Result: selected", "5"],
      ["Not attended", "1"],
    ];
    cards.forEach(([label, value], i) => {
      expect(within(links[i]!).getByText(label)).toBeTruthy();
      expect(within(links[i]!).getByText(value)).toBeTruthy();
    });
  });

  it("draws the change against yesterday and last week, and none for Upcoming and Pending", () => {
    show(COUNTS);
    const links = within(strip()).getAllByRole("link");
    expect(within(links[0]!).getByText("up 100% vs yesterday")).toBeTruthy();
    expect(within(links[1]!).getByText("no change vs last week")).toBeTruthy();
    expect(links[2]!.querySelector("[data-direction]")).toBeNull();
    expect(links[3]!.querySelector("[data-direction]")).toBeNull();
    // A previous 0 gives the direction without a percentage.
    expect(within(links[4]!).getByText("up vs last week")).toBeTruthy();
    expect(within(links[5]!).getByText("down 50% vs last week")).toBeTruthy();
  });

  it("shows zeros as 0 with a flat change, not as loading", () => {
    show({ today: 0, thisWeek: 0, upcoming: 0, pending: 0, selected: 0, noShow: 0, previous: { today: 0, thisWeek: 0, selected: 0, noShow: 0 }, tabs: TABS });
    expect(within(strip()).getAllByText("0")).toHaveLength(6);
    expect(strip().querySelector('[data-slot="skeleton"]')).toBeNull();
    expect(within(strip()).getAllByText(/^no change/)).toHaveLength(4);
  });

  it("shows a skeleton on every card and no change line while the counts load", () => {
    show(undefined);
    expect(strip().querySelectorAll('[data-slot="skeleton"]')).toHaveLength(6);
    expect(strip().querySelector("[data-direction]")).toBeNull();
    expect(within(strip()).queryByText("Time passed, no result yet")).toBeNull();
  });

  it("says so on every card when the counts could not be read", () => {
    show(undefined, true);
    expect(within(strip()).getAllByText(/load this number/)).toHaveLength(6);
    expect(strip().querySelector('[data-slot="skeleton"]')).toBeNull();
  });

  it("explains Pending and tints it only while something waits", () => {
    const { unmount } = show(COUNTS);
    expect(within(strip()).getByText("Time passed, no result yet")).toBeTruthy();
    expect(strip().querySelectorAll(".border-warning\\/50")).toHaveLength(1);
    unmount();
    show({ ...COUNTS, pending: 0 });
    expect(strip().querySelectorAll(".border-warning\\/50")).toHaveLength(0);
  });
});
