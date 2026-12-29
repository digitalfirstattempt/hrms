// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import { installDomPolyfills } from "@/lib/testing/dom";
import { MarkPayoutPaidSheet } from "./mark-payout-paid-sheet";
import { PayoutLedgerSheet } from "./payout-ledger-sheet";
import type { VendorPayout } from "./queries";
import { VendorPaymentsTab } from "./vendor-payments-tab";

const mocks = vi.hoisted(() => ({ items: [] as unknown[] }));
const TILE = { eligibleCount: 0, eligiblePaise: 0, blockedCount: 0, blockedPaise: 0, upcomingCount: 0, upcomingPaise: 0 };
const APPROVALS = { eligibleCount: 0, eligiblePaise: 0, approvedCount: 0, approvedPaise: 0, heldCount: 0, heldPaise: 0, pendingCount: 0, pendingPaise: 0 };
vi.mock("@/lib/permissions", () => import("@/lib/testing/permissions"));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: "ACCOUNTS" }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: new URLSearchParams(), page: 1 }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("./queries", () => {
  const idle = () => ({ mutate: vi.fn(), isPending: false, error: null });
  return {
    useApprovePayoutStep: idle,
    useNetClawback: idle,
    useMarkPayoutPaid: idle,
    useAdjustPayout: idle,
    usePayoutLedger: () => ({ data: { releases: [], payments: [], adjustments: [] }, isPending: false, error: null }),
    useVendorPayoutList: () => ({
      data: { items: mocks.items, page: 1, pageSize: 20, total: mocks.items.length, totals: { dueCount: 1, duePaise: 1, paidCount: 0, paidPaise: 0, nextDueOn: "2026-12-01" }, commission: TILE, approvals: APPROVALS },
      isPending: false,
      isFetching: false,
      error: null,
    }),
  };
});

beforeEach(installDomPolyfills);
afterEach(cleanup);

const payout = (over: Partial<VendorPayout>) =>
  ({
    id: "p-1",
    code: 1,
    status: "DUE",
    bucket: "DUE",
    dueOn: "2026-12-01",
    payableOn: "2026-12-10",
    payablePaise: 500_000,
    expectedPaise: 0,
    waitsFor: null,
    amountPaise: 500_000,
    adjustmentPaise: 0,
    paidPaise: 0,
    outstandingPaise: 500_000,
    payableNowPaise: null,
    paidOn: null,
    method: null,
    tdsPaise: null,
    joiningDate: "2026-11-01",
    approval: "PENDING",
    eligibility: "NOT_YET_DUE",
    blockedBy: [],
    replacementOverFrom: null,
    liability: null,
    liabilityToRecord: false,
    vendorOpenClawbackPaise: null,
    openClawbackLiabilityId: null,
    holdReason: null,
    cancelledReason: null,
    invoice: null,
    vendor: { id: "v", name: "Deepa Vendors" },
    candidate: { id: "c", name: "Deepa" },
    ...over,
  }) as VendorPayout;

function show(over: Partial<VendorPayout>) {
  mocks.items = [payout(over)];
  const props = { canWrite: true, canApprove: false, canHold: true, canRecordLiability: false, canDecideLiability: false } as ComponentProps<typeof VendorPaymentsTab>;
  render(<VendorPaymentsTab {...props} setParams={vi.fn()} />);
  return within(screen.getAllByRole("row")[1]);
}

describe("Vendor payments row: what the vendor sees, the terms day only by name (T-2507)", () => {
  it.each([
    ["EXPECTED", null, "Expected", "Once the client pays"],
    ["DUE", "2026-12-27", "Due", "Due 27 Dec 2026"],
    ["OVERDUE", "2026-12-21", "Overdue", "Due since 21 Dec 2026"],
    ["HELD", null, "On hold", "On hold, not due yet"],
  ] as const)("a %s payout", (bucket, payableOn, badge, day) => {
    const row = show({ bucket, payableOn });
    expect(row.getAllByText(badge).length).toBe(1);
    expect(row.getByText(day)).toBeTruthy();
    expect(row.getByText("By terms: 1 Dec 2026")).toBeTruthy();
    expect(row.queryByText("1 Dec 2026")).toBeNull();
  });

  it("a held payout says so once, with no second Held pill", () => {
    expect(show({ bucket: "HELD", payableOn: null, approval: "HELD" }).queryByText("Held")).toBeNull();
  });

  it("only an overdue payout is red, not one that waits for the client past its terms day", () => {
    const row = show({ bucket: "EXPECTED", payableOn: null, dueOn: "2020-01-01" });
    expect(row.getByText("Once the client pays").className).not.toContain("text-danger");
    cleanup();
    expect(show({ bucket: "OVERDUE", payableOn: "2026-12-21" }).getByText("Due since 21 Dec 2026").className).toContain("text-danger");
  });

  it("inside the replacement period names the day it falls due, once (T-2508)", () => {
    const row = show({ bucket: "EXPECTED", waitsFor: "REPLACEMENT_PERIOD", payableOn: "2027-02-02", replacementOverFrom: "2027-02-02" });
    expect(row.getByText("Due 2 Feb 2027, after the replacement period")).toBeTruthy();
    expect(row.queryByText(/Eligible from/)).toBeNull();
  });

  it("shows what is due now and what the client has still to pay for (T-2508)", () => {
    expect(show({ bucket: "OVERDUE", payablePaise: 200_000, expectedPaise: 300_000, waitsFor: "CLIENT" }).getByText("₹2,000 due now · ₹3,000 once the client pays")).toBeTruthy();
    cleanup();
    expect(show({ payablePaise: 500_000, expectedPaise: 0 }).queryByText(/due now/)).toBeNull();
  });

  it("a paid or cancelled payout has no due day", () => {
    const paid = show({ status: "PAID", bucket: "RECEIVED", payableOn: null, approval: "PAID", outstandingPaise: 0 });
    expect(paid.getByText("Paid")).toBeTruthy();
    expect(paid.queryByText(/^Due/)).toBeNull();
    expect(paid.queryByText(/By terms/)).toBeNull();
    cleanup();
    const cancelled = show({ status: "CANCELLED", bucket: null, payableOn: null, approval: "CANCELLED" });
    expect(cancelled.getByText("Cancelled")).toBeTruthy();
    expect(cancelled.queryByText(/By terms/)).toBeNull();
  });

  it("the actions wrap and stay put only from md up, so they never cover the status (T-2507)", () => {
    show({});
    const cell = screen.getByRole("button", { name: /^Payments and adjustments/ }).closest("td");
    expect(cell?.className).toContain("md:sticky");
    expect(cell?.className).not.toMatch(/(^|\s)sticky/);
    expect(cell?.firstElementChild?.className).toContain("flex-wrap");
  });

  it("names the filters by what they list: the stored status and the terms day", async () => {
    const user = userEvent.setup();
    show({});
    await user.click(screen.getByRole("combobox", { name: "Filter by payout status" }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["All statuses", "Unpaid", "Paid", "Cancelled"]);
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("combobox", { name: "Filter by payout group" }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["All groups", "Not approved yet", "Expected", "Due", "Overdue", "On hold", "Paid"]);
  });
});

describe("Payout detail sheets show the same day (T-2507)", () => {
  it("the payment sheet", () => {
    render(<MarkPayoutPaidSheet payout={payout({ bucket: "OVERDUE", payableOn: "2026-12-21" })} onOpenChange={vi.fn()} />);
    expect(screen.getByText(/Due since 21 Dec 2026/)).toBeTruthy();
    expect(screen.queryByText(/due 1 Dec 2026/)).toBeNull();
  });

  it("the ledger sheet, while unpaid only", () => {
    const props = { canWrite: false, onOpenChange: vi.fn(), onReversePayment: vi.fn() } as unknown as ComponentProps<typeof PayoutLedgerSheet>;
    const { rerender } = render(<PayoutLedgerSheet {...props} payout={payout({ bucket: "EXPECTED", payableOn: null })} />);
    expect(screen.getByText("Expected")).toBeTruthy();
    expect(screen.getByText("Once the client pays · By terms: 1 Dec 2026")).toBeTruthy();
    rerender(<PayoutLedgerSheet {...props} payout={payout({ status: "PAID", bucket: "RECEIVED", payableOn: null })} />);
    expect(screen.getByText("Paid")).toBeTruthy();
    expect(screen.queryByText(/By terms|Nothing left/)).toBeNull();
  });
});
