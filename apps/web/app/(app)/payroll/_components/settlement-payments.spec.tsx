// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { SettlementPayments } from "./settlement-payments";

const row = (id: string, name: string, netPaise: number, state: string) => ({
  settlementId: id, employee: { id, name }, lastWorkingDay: "2026-12-10", netPaise, state, failedCount: 0, reversedCount: 0, payments: [],
});
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./settlement-payment-queries", () => ({
  usePaySettlement: vi.fn(),
  useReverseSettlementPayment: vi.fn(),
  useSettlementPayments: () => ({
    data: {
      items: [row("s1", "Deepa One", 0, "NOTHING_DUE"), row("s2", "Deepa Two", 1_700_000, "UNPAID")],
      total: 2, page: 1, pageSize: 20,
      totals: { approvedPaise: 1_700_000, paidPaise: 0, unpaidPaise: 1_700_000, unpaidCount: 1 },
    },
    error: null,
    isPending: false,
  }),
}));

beforeEach(installDomPolyfills);
afterEach(cleanup);

describe("SettlementPayments (T-2508)", () => {
  it("names the month in words (PE-11)", () => {
    render(<SettlementPayments month="2026-12" q="" />);
    expect(screen.getByText(/Approved for December 2026: .* still to pay ₹17,000\ \(1\)\./)).toBeTruthy();
  });

  it("offers no payment for a settlement with nothing to pay (PE-9)", () => {
    render(<SettlementPayments month="2026-12" q="" />);
    expect(screen.getByText("Nothing to pay")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Deepa One/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Record a settlement payment for Deepa Two" })).toBeTruthy();
  });
});
