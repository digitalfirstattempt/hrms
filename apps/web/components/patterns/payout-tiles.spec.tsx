// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { formatBusinessDate } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { PayoutTiles } from "./payout-tiles";

afterEach(cleanup);

describe("PayoutTiles", () => {
  it("prints what is due, what is paid and the next due day as the API sent them", () => {
    render(<PayoutTiles totals={{ dueCount: 2, duePaise: 250000, paidCount: 1, paidPaise: 100000, nextDueOn: "2026-10-20" }} />);
    expect(screen.getByText("Due (2)")).toBeTruthy();
    expect(screen.getByText(formatPaise(250000))).toBeTruthy();
    expect(screen.getByText("Paid (1)")).toBeTruthy();
    expect(screen.getByText(formatPaise(100000))).toBeTruthy();
    expect(screen.getByText(formatBusinessDate("2026-10-20"))).toBeTruthy();
  });

  it("shows a dash when nothing is due", () => {
    render(<PayoutTiles totals={{ dueCount: 0, duePaise: 0, paidCount: 0, paidPaise: 0, nextDueOn: null }} />);
    expect(screen.getByText("—")).toBeTruthy();
  });

  it("shows plain labels while loading", () => {
    render(<PayoutTiles />);
    expect(screen.getByText("Due")).toBeTruthy();
    expect(screen.getByText("Paid")).toBeTruthy();
    expect(screen.getByText("Next due on")).toBeTruthy();
  });

  it("shows the can't-load note on every tile for an error", () => {
    render(<PayoutTiles error />);
    expect(screen.getAllByText(/load this number/).length).toBe(3);
  });
});
