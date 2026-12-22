// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Lineup, LineupCountsData } from "@/lib/interviews";
import { installDomPolyfills } from "@/lib/testing/dom";
import { LineupRangeKpis, rangeCompareLabel } from "./lineup-range-kpis";

beforeEach(installDomPolyfills);
afterEach(cleanup);

const hrefFor = (kind: Lineup) => `/interviews?when=LINEUP${kind === "RESCHEDULED" ? "&lineup=RESCHEDULED" : ""}`;
const strip = () => screen.getByRole("group", { name: "Line-up numbers" });

const COUNTS: LineupCountsData = {
  fresh: 6,
  rescheduled: 2,
  total: 8,
  selected: 3,
  noShow: 1,
  previous: { from: "2026-11-30", to: "2026-12-06", fresh: 3, rescheduled: 2, total: 5, selected: 0, noShow: 4 },
};

function show(counts: LineupCountsData | undefined, failed = false, from = "2026-12-07", to = "2026-12-13") {
  return render(<LineupRangeKpis counts={counts} failed={failed} from={from} to={to} hrefFor={hrefFor} />);
}

describe("rangeCompareLabel", () => {
  it("names one day and a longer range", () => {
    expect(rangeCompareLabel(1)).toBe("vs previous day");
    expect(rangeCompareLabel(7)).toBe("vs previous 7 days");
  });
});

describe("LineupRangeKpis (T-2462)", () => {
  it("shows Total, Fresh, Rescheduled, Result: selected and Not attended with the change against the range before", () => {
    show(COUNTS);
    const s = within(strip());
    for (const [label, value] of [
      ["Total line-ups", "8"],
      ["Fresh", "6"],
      ["Rescheduled", "2"],
      ["Result: selected", "3"],
      ["Not attended", "1"],
    ]) {
      expect(s.getByText(label!)).toBeTruthy();
      expect(s.getByText(value!)).toBeTruthy();
    }
    expect(s.getByText("up 60% vs previous 7 days")).toBeTruthy();
    expect(s.getByText("up 100% vs previous 7 days")).toBeTruthy();
    expect(s.getByText("no change vs previous 7 days")).toBeTruthy();
    expect(s.getByText("up vs previous 7 days")).toBeTruthy();
    expect(s.getByText("down 75% vs previous 7 days")).toBeTruthy();
  });

  it("links only Fresh and Rescheduled, to their tab of the sheet", () => {
    show(COUNTS);
    const links = within(strip()).getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/interviews?when=LINEUP", "/interviews?when=LINEUP&lineup=RESCHEDULED"]);
    expect(within(links[0]!).getByText("Fresh")).toBeTruthy();
    expect(within(links[1]!).getByText("Rescheduled")).toBeTruthy();
  });

  it("names a one-day range as the previous day", () => {
    show(COUNTS, false, "2026-12-13", "2026-12-13");
    expect(within(strip()).getByText("up 60% vs previous day")).toBeTruthy();
  });

  it("draws no change line without a range before", () => {
    show({ ...COUNTS, previous: null });
    expect(strip().querySelector("[data-direction]")).toBeNull();
    expect(within(strip()).getByText("8")).toBeTruthy();
  });

  it("shows zeros as 0, not as loading", () => {
    show({ fresh: 0, rescheduled: 0, total: 0, selected: 0, noShow: 0, previous: null });
    expect(within(strip()).getAllByText("0")).toHaveLength(5);
    expect(strip().querySelector('[data-slot="skeleton"]')).toBeNull();
  });

  it("shows skeletons while loading and the note when the read failed", () => {
    const { unmount } = show(undefined);
    expect(strip().querySelectorAll('[data-slot="skeleton"]')).toHaveLength(5);
    unmount();
    show(undefined, true);
    expect(within(strip()).getAllByText(/load this number/)).toHaveLength(5);
  });
});
