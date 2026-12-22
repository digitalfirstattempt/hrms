// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PayoutTiles, type PayoutTotals } from "./payout-tiles";

afterEach(cleanup);

const totals = (nextDueOn: string | null): PayoutTotals => ({ dueCount: 2, duePaise: 500_000, paidCount: 0, paidPaise: 0, nextDueOn });

describe("PayoutTiles (T-2507)", () => {
  it("calls the open payouts Unpaid, since some may still wait for the client or be on hold", () => {
    render(<PayoutTiles totals={totals("2026-12-20")} />);
    expect(screen.getByText("Unpaid (2)")).toBeTruthy();
        expect(screen.queryByText(/^Due/)).toBeNull();
  });

  it("shows a part payment as paid money, and counts only the payouts paid in full (T-2508)", () => {
    const { rerender } = render(<PayoutTiles totals={{ ...totals(null), paidPaise: 10_000 }} />);
    const card = () => screen.getByText("Paid so far").closest("[data-slot=card]")?.textContent ?? "";
    expect(card()).toContain("₹100");
    expect(card()).toContain("0 payouts paid in full");
    rerender(<PayoutTiles totals={{ ...totals(null), paidPaise: 10_000, paidCount: 1 }} />);
    expect(card()).toContain("1 payout paid in full");
  });

  it("gives the earliest due day by the terms, ahead or passed, without calling it late", () => {
    render(<PayoutTiles totals={totals("2026-12-03")} />);
    expect(screen.getByText("Earliest day by terms")).toBeTruthy();
    expect(screen.getByText("3 Dec 2026")).toBeTruthy();
  });

  it("shows a dash with nothing unpaid", () => {
    render(<PayoutTiles totals={totals(null)} />);
    expect(screen.getByText("\u2014")).toBeTruthy();
  });
});
