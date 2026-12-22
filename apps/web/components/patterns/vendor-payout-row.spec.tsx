// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import { VendorPayoutRow } from "./vendor-payout-row";

vi.mock("@/lib/api/client", () => ({ api: {} }));
afterEach(cleanup);

type Payout = ComponentProps<typeof VendorPayoutRow>["payout"];
const payout = (over: Partial<Payout>) =>
  ({
    id: "p-1",
    code: 1,
    status: "DUE",
    bucket: "DUE",
    dueOn: "2026-12-03",
    payableOn: "2026-12-10",
    payablePaise: 500_000,
    expectedPaise: 0,
    waitsFor: null,
    amountPaise: 500_000,
    adjustmentPaise: 0,
    paidPaise: 0,
    paidOn: null,
    joiningDate: "2026-11-03",
    kind: "FLAT",
    basisPoints: null,
    flatPaise: 500_000,
    ctcPaise: null,
    liability: null,
    cancelledReason: null,
    holdReason: null,
    ...over,
  }) as Payout;

describe("VendorPayoutRow: the status the vendor sees (T-2507)", () => {
  it("splits a payout the client paid for in part (T-2508)", () => {
    render(<VendorPayoutRow title="Deepa" payout={payout({ payablePaise: 200_000, expectedPaise: 300_000 })} />);
    expect(screen.getByText("₹2,000 due now · ₹3,000 once the client pays")).toBeTruthy();
  });

  it.each([
    ["DUE", "2026-12-10", "Due", "Due 10 Dec 2026"],
    ["OVERDUE", "2026-12-10", "Overdue", "Due since 10 Dec 2026"],
    ["EXPECTED", null, "Expected", "Once the client pays · By terms: 3 Dec 2026"],
  ] as const)("a %s payout", (bucket, payableOn, badge, text) => {
    render(<VendorPayoutRow title="Deepa" payout={payout({ bucket, payableOn })} />);
    expect(screen.getByText(badge)).toBeTruthy();
    expect(screen.getByText(text)).toBeTruthy();
  });

  it("a held payout reads On hold with its reason, never Due", () => {
    render(<VendorPayoutRow title="Deepa" payout={payout({ bucket: "HELD", payableOn: null, holdReason: "Candidate dropped" })} />);
    expect(screen.getByText("On hold")).toBeTruthy();
    expect(screen.getByText("Candidate dropped")).toBeTruthy();
    expect(screen.queryByText("Due")).toBeNull();
  });

  it("a paid and a cancelled payout keep their own status", () => {
    render(<VendorPayoutRow title="Deepa" payout={payout({ status: "PAID", bucket: "RECEIVED", paidOn: "2026-12-05", payableOn: null })} />);
    expect(screen.getByText("Paid")).toBeTruthy();
    expect(screen.getByText("Paid 5 Dec 2026")).toBeTruthy();
    cleanup();
    render(<VendorPayoutRow title="Deepa" payout={payout({ status: "CANCELLED", bucket: null, payableOn: null, cancelledReason: "Left early" })} />);
    expect(screen.getByText("Cancelled")).toBeTruthy();
    expect(screen.getByText("No payment due")).toBeTruthy();
  });
});
