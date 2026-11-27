// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { LineupKpis } from "./lineup-kpis";
import type { LineupStatus } from "./status-tabs";

beforeEach(installDomPolyfills);
afterEach(cleanup);

const hrefFor = (status: LineupStatus) => `/interviews?status=${status}`;
const strip = () => screen.getByRole("group", { name: "Interview numbers: Upcoming" });

function show(counts: Partial<Record<LineupStatus, number>>, failed: LineupStatus[] = []) {
  return render(<LineupKpis scope="Upcoming" counts={counts} failed={new Set(failed)} hrefFor={hrefFor} />);
}

describe("LineupKpis", () => {
  it("shows one card per KPI status, each a link to the tab it counts", () => {
    show({ SCHEDULED: 9, PENDING: 3, NO_SHOW: 1, SELECTED: 5 });
    const links = within(strip()).getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "/interviews?status=SCHEDULED",
      "/interviews?status=PENDING",
      "/interviews?status=NO_SHOW",
      "/interviews?status=SELECTED",
    ]);
    expect(within(links[0]!).getByText("Scheduled")).toBeTruthy();
    expect(within(links[0]!).getByText("9")).toBeTruthy();
    expect(within(links[1]!).getByText("Pending")).toBeTruthy();
    expect(within(links[1]!).getByText("3")).toBeTruthy();
    expect(within(links[2]!).getByText("No show")).toBeTruthy();
    expect(within(links[3]!).getByText("Selected")).toBeTruthy();
    expect(within(links[3]!).getByText("5")).toBeTruthy();
  });

  it("names the time choice its numbers are for (T-2395)", () => {
    render(<LineupKpis scope="Past" counts={{}} failed={new Set()} hrefFor={hrefFor} />);
    expect(screen.getByRole("group", { name: "Interview numbers: Past" })).toBeTruthy();
    expect(screen.queryByRole("group", { name: /every date/ })).toBeNull();
  });

  it("shows a zero as 0, not as loading", () => {
    show({ SCHEDULED: 0, PENDING: 0, NO_SHOW: 0, SELECTED: 0 });
    expect(within(strip()).getAllByText("0")).toHaveLength(4);
    expect(strip().querySelector('[data-slot="skeleton"]')).toBeNull();
  });

  it("shows a skeleton and no number while a count loads", () => {
    show({ SCHEDULED: 9 });
    expect(within(strip()).getByText("9")).toBeTruthy();
    expect(strip().querySelectorAll('[data-slot="skeleton"]')).toHaveLength(3);
    expect(within(strip()).queryByText("Time passed, no result yet")).toBeNull();
  });

  it("says so on the card whose count failed, and only there", () => {
    show({ SCHEDULED: 9, NO_SHOW: 1, SELECTED: 5 }, ["PENDING"]);
    expect(within(strip()).getAllByText(/load this number/)).toHaveLength(1);
    expect(strip().querySelector('[data-slot="skeleton"]')).toBeNull();
  });

  it("explains Pending and tints it only while something waits", () => {
    const { unmount } = show({ SCHEDULED: 9, PENDING: 2, NO_SHOW: 1, SELECTED: 5 });
    expect(within(strip()).getByText("Time passed, no result yet")).toBeTruthy();
    expect(strip().querySelectorAll(".border-warning\\/50")).toHaveLength(1);
    unmount();
    show({ SCHEDULED: 9, PENDING: 0, NO_SHOW: 1, SELECTED: 5 });
    expect(strip().querySelectorAll(".border-warning\\/50")).toHaveLength(0);
  });
});
