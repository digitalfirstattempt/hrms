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

function show(counts: JoiningCounts | undefined, failed = false) {
  return render(<JoiningKpis counts={counts} failed={failed} hrefFor={hrefFor} />);
}

describe("JoiningKpis", () => {
  it("shows the four cards in order, each a link to the view it counts", () => {
    show({ today: 2, pending: 7, joinedThisMonth: 11, dropped: 3 });
    const links = within(strip()).getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "/joinings?kpi=today",
      "/joinings?kpi=pending",
      "/joinings?kpi=joinedThisMonth",
      "/joinings?kpi=dropped",
    ]);
    expect(within(links[0]!).getByText("Joining today")).toBeTruthy();
    expect(within(links[0]!).getByText("2")).toBeTruthy();
    expect(within(links[1]!).getByText("Pending")).toBeTruthy();
    expect(within(links[1]!).getByText("7")).toBeTruthy();
    expect(within(links[2]!).getByText("Joined this month")).toBeTruthy();
    expect(within(links[2]!).getByText("11")).toBeTruthy();
    expect(within(links[3]!).getByText("Dropped")).toBeTruthy();
    expect(within(links[3]!).getByText("3")).toBeTruthy();
  });

  it("shows a zero as 0, not as loading", () => {
    show({ today: 0, pending: 0, joinedThisMonth: 0, dropped: 0 });
    expect(within(strip()).getAllByText("0")).toHaveLength(4);
    expect(strip().querySelector('[data-slot="skeleton"]')).toBeNull();
  });

  it("shows a skeleton on every card and no number while the counts load", () => {
    show(undefined);
    expect(strip().querySelectorAll('[data-slot="skeleton"]')).toHaveLength(4);
    expect(within(strip()).queryByText("0")).toBeNull();
  });

  it("says it can't load the numbers on every card when the read failed", () => {
    show(undefined, true);
    expect(within(strip()).getAllByText(/load this number/)).toHaveLength(4);
    expect(strip().querySelector('[data-slot="skeleton"]')).toBeNull();
  });

  it("explains Pending and tints it only while something waits", () => {
    const { unmount } = show({ today: 0, pending: 2, joinedThisMonth: 0, dropped: 0 });
    expect(within(strip()).getByText("Waiting for confirmation")).toBeTruthy();
    expect(strip().querySelectorAll(".border-warning\\/50")).toHaveLength(1);
    unmount();
    show({ today: 5, pending: 0, joinedThisMonth: 4, dropped: 1 });
    expect(strip().querySelectorAll(".border-warning\\/50")).toHaveLength(0);
  });
});
