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
  it("shows an On hold badge beside the status while the payout is held (T-1720, FLOW-048)", () => {
    render(<PayoutRow payout={payout({ onHold: true })} />);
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
