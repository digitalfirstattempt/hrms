// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { JoiningKpis } from "./joining-kpis";
import type { JoiningCounts } from "./queries";
import type { JoiningKpi } from "./views";

beforeEach(installDomPolyfills);
afterEach(cleanup);

const hrefFor = (kpi: JoiningKpi) => `/joinings?kpi=${kpi}`;
const strip = () => screen.getByRole("group", { name: "Joining numbers" });
const cards = () => within(strip()).getAllByRole("link");

const ZERO: JoiningCounts = {
  today: 0,
  thisWeek: 0,
  pending: 0,
  joinedThisMonth: 0,
  notJoinedThisMonth: 0,
  droppedThisMonth: 0,
  joiningRatio: null,
  dropped: 0,
  previous: { thisWeek: 0, joinedThisMonth: 0, notJoinedThisMonth: 0, droppedThisMonth: 0 },
};

const counts = (over: Partial<JoiningCounts> = {}): JoiningCounts => ({
  today: 2,
  thisWeek: 9,
  pending: 7,
  joinedThisMonth: 11,
  notJoinedThisMonth: 3,
  droppedThisMonth: 1,
  joiningRatio: 73,
  dropped: 40,
  previous: { thisWeek: 6, joinedThisMonth: 10, notJoinedThisMonth: 4, droppedThisMonth: 1 },
  ...over,
});

function show(value: JoiningCounts | undefined, failed = false) {
  return render(<JoiningKpis counts={value} failed={failed} hrefFor={hrefFor} />);
}

describe("JoiningKpis (T-2434, T-2463)", () => {
  it("shows the six cards in order, each a link to the view it counts", () => {
    show(counts());
    const links = cards();
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "/joinings?kpi=today",
      "/joinings?kpi=thisWeek",
      "/joinings?kpi=pending",
      "/joinings?kpi=joinedThisMonth",
      "/joinings?kpi=notJoinedOrDropped",
      "/joinings?kpi=joiningRatio",
    ]);
    const expected: [string, string][] = [
      ["Joining today", "2"],
      ["This week", "9"],
      ["Pending", "7"],
      ["Joined (month)", "11"],
      ["Not joined / Dropped (month)", "4"],
      ["Joining ratio", "73%"],
    ];
    expected.forEach(([label, value], i) => {
      expect(within(links[i]!).getByText(label)).toBeTruthy();
      expect(within(links[i]!).getByText(value)).toBeTruthy();
    });
    // The all-time dropped number is not on the strip.
    expect(within(strip()).queryByText("40")).toBeNull();
  });

  it("draws the change line against last week and last month, and none on Today, Pending and the ratio", () => {
    show(counts());
    const links = cards();
    expect(within(links[1]!).getByText("up 50% vs last week")).toBeTruthy();
    expect(within(links[3]!).getByText("up 10% vs last month")).toBeTruthy();
    // 3 + 1 = 4 now, 4 + 1 = 5 before.
    expect(within(links[4]!).getByText("down 20% vs last month")).toBeTruthy();
    for (const i of [0, 2, 5]) {
      expect(within(links[i]!).queryByText(/vs last/)).toBeNull();
    }
  });

  it("shows zeros as 0, a dash for a ratio with nothing to divide by, and no change lines as no change", () => {
    show(ZERO);
    expect(within(strip()).getAllByText("0")).toHaveLength(5);
    expect(within(cards()[5]!).getByText("—")).toBeTruthy();
    expect(within(strip()).getAllByText(/no change vs last/)).toHaveLength(3);
    expect(strip().querySelector('[data-slot="skeleton"]')).toBeNull();
  });

  it("says up without a percent when the period before was 0", () => {
    show(counts({ thisWeek: 3, previous: { ...ZERO.previous, thisWeek: 0 } }));
    expect(within(cards()[1]!).getByText("up vs last week")).toBeTruthy();
  });

  it("shows a ratio of 0% as 0%, not as a dash", () => {
    show(counts({ joiningRatio: 0 }));
    expect(within(cards()[5]!).getByText("0%")).toBeTruthy();
  });

  it("shows a skeleton on every card and no number while the counts load", () => {
    show(undefined);
    expect(strip().querySelectorAll('[data-slot="skeleton"]')).toHaveLength(6);
    expect(within(strip()).queryByText("0")).toBeNull();
    expect(within(strip()).queryByText(/vs last/)).toBeNull();
  });

  it("says it can't load the numbers on every card when the read failed", () => {
    show(undefined, true);
    expect(within(strip()).getAllByText(/load this number/)).toHaveLength(6);
    expect(strip().querySelector('[data-slot="skeleton"]')).toBeNull();
  });

  it("explains Pending and tints it only while something waits", () => {
    const { unmount } = show(counts({ pending: 2 }));
    expect(within(strip()).getByText("Waiting for confirmation")).toBeTruthy();
    expect(strip().querySelectorAll(".border-warning\\/50")).toHaveLength(1);
    unmount();
    show(counts({ pending: 0 }));
    expect(strip().querySelectorAll(".border-warning\\/50")).toHaveLength(0);
  });
});
