// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PayoutTiles, type PayoutTotals } from "./payout-tiles";

afterEach(cleanup);

const totals = (nextDueOn: string | null): PayoutTotals => ({ dueCount: 1, duePaise: 500_000, paidCount: 0, paidPaise: 0, nextDueOn });

describe("PayoutTiles (T-2412)", () => {
  it("says Next due on for a day ahead or today", () => {
    render(<PayoutTiles totals={totals("2026-12-20")} today="2026-12-13" />);
    expect(screen.getByText("Next due on")).toBeTruthy();
    expect(screen.getByText("20 Dec 2026")).toBeTruthy();
    cleanup();
    render(<PayoutTiles totals={totals("2026-12-13")} today="2026-12-13" />);
    expect(screen.getByText("Next due on")).toBeTruthy();
  });

  it("says Due since once the earliest due day has passed", () => {
    render(<PayoutTiles totals={totals("2026-12-03")} today="2026-12-13" />);
    expect(screen.getByText("Due since")).toBeTruthy();
    expect(screen.queryByText("Next due on")).toBeNull();
    expect(screen.getByText("3 Dec 2026")).toBeTruthy();
  });

  it("keeps Next due on without a day to compare (staff pages) or with nothing due", () => {
    render(<PayoutTiles totals={totals("2026-12-03")} />);
    expect(screen.getByText("Next due on")).toBeTruthy();
    cleanup();
    render(<PayoutTiles totals={totals(null)} today="2026-12-13" />);
    expect(screen.getByText("Next due on")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
  });
});
