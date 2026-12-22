// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PayoutRow } from "./my-payouts";
import type { PortalPayout } from "./queries";

vi.mock("./queries", () => ({
  useDownloadPayoutAgreement: () => ({ isPending: false, mutate: vi.fn() }),
  usePortalPayouts: vi.fn(),
  usePortalPayoutEarnings: vi.fn(),
}));

const payout = (over: Partial<PortalPayout>): PortalPayout => ({
  id: "p-1",
  code: 1,
  candidateName: "Deepa",
  joiningDate: "2026-11-03",
  joiningStatus: "ACTIVE",
  kind: "FLAT",
  basisPoints: null,
  flatPaise: 500_000,
  amountPaise: 500_000,
  adjustmentPaise: 0,
  paidPaise: 0,
  dueOn: "2026-12-03",
  replacementEndsOn: null,
  status: "DUE",
  onHold: false,
  bucket: "DUE",
  payableOn: "2026-12-03",
  payablePaise: 500_000,
  expectedPaise: 0,
  waitsFor: null,
  paidOn: null,
  method: null,
  reference: null,
  tdsPaise: null,
  vendorInvoiceNo: null,
  liability: null,
  agreementVersion: null,
  hasAgreementPdf: false,
  ...over,
});

vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));

afterEach(cleanup);

describe("PayoutRow", () => {
  it("shows Overdue and Due since from the API's bucket (T-2412)", () => {
    render(<PayoutRow payout={payout({ bucket: "OVERDUE", payableOn: "2026-12-10" })} />);
    expect(screen.getByText("Overdue")).toBeTruthy();
    expect(screen.getByText("Due since 10 Dec 2026")).toBeTruthy();
    expect(screen.queryByText("Due")).toBeNull();
  });

  it("shows Due for a due bucket and Expected, once the client pays, for an expected one (T-2412)", () => {
    render(<PayoutRow payout={payout({ bucket: "DUE", payableOn: "2026-12-20" })} />);
    expect(screen.getByText("Due")).toBeTruthy();
    expect(screen.getByText("Due 20 Dec 2026")).toBeTruthy();
    cleanup();
    render(<PayoutRow payout={payout({ bucket: "EXPECTED", payableOn: null, waitsFor: "CLIENT", dueOn: "2026-12-03" })} />);
    expect(screen.getByText("Expected")).toBeTruthy();
    expect(screen.getByText("Once the client pays · By terms: 3 Dec 2026")).toBeTruthy();
  });

  it("a payout inside its replacement period is Expected with the day it falls due (T-2508)", () => {
    render(<PayoutRow payout={payout({ bucket: "EXPECTED", waitsFor: "REPLACEMENT_PERIOD", payableOn: "2027-02-02" })} />);
    expect(screen.getByText("Expected")).toBeTruthy();
    expect(screen.getByText("Due 2 Feb 2027, after the replacement period")).toBeTruthy();
  });

  it("splits a payout the client paid for in part (T-2508)", () => {
    render(<PayoutRow payout={payout({ payablePaise: 200_000, expectedPaise: 300_000 })} />);
    expect(screen.getByText("₹2,000 due now · ₹3,000 once the client pays")).toBeTruthy();
  });

  it("a held payout shows On hold only, never Due or Overdue (T-2412, T-2507)", () => {
    render(<PayoutRow payout={payout({ bucket: "HELD", onHold: true, dueOn: "2026-12-03" })} />);
    expect(screen.getByText("On hold")).toBeTruthy();
    expect(screen.queryByText("Due")).toBeNull();
    expect(screen.getByText("On hold, not due yet")).toBeTruthy();
  });

  it("a paid payout shows Paid and its day, and a cancelled one its status (T-2412)", () => {
    render(<PayoutRow payout={payout({ status: "PAID", bucket: "RECEIVED", paidOn: "2026-12-05" })} />);
    expect(screen.getByText("Paid")).toBeTruthy();
    expect(screen.getByText("Paid 5 Dec 2026")).toBeTruthy();
    cleanup();
    render(<PayoutRow payout={payout({ status: "CANCELLED", bucket: null, dueOn: "2026-12-03" })} />);
    expect(screen.getByText("Cancelled")).toBeTruthy();
    expect(screen.getByText("No payment due")).toBeTruthy();
  });

  it("shows an On hold badge while the payout is held (T-1720, FLOW-048)", () => {
    render(<PayoutRow payout={payout({ onHold: true, bucket: "HELD", payableOn: null })} />);
    expect(screen.getByText("On hold")).toBeTruthy();
  });

  it("shows no On hold badge for a payout that is not held", () => {
    render(<PayoutRow payout={payout({})} />);
    expect(screen.queryByText("On hold")).toBeNull();
  });

  it.each([
    ["ACTIVE", "Active"],
    ["DROPPED", "Dropped"],
    ["REPLACED", "Replaced"],
  ] as const)("shows the joining status %s as %s (T-2334, FLOW-049)", (joiningStatus, label) => {
    render(<PayoutRow payout={payout({ joiningStatus })} />);
    expect(screen.getByText(label)).toBeTruthy();
  });
});
