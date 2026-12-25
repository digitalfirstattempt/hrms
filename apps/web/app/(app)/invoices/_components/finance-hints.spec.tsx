// @vitest-environment jsdom
import { AGING_BUCKETS } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { BillingDueView } from "./billing-due-view";
import { CollectionsView } from "./collections-view";
import { InvoiceReconciliation } from "./invoice-reconciliation";
import { ReceivablesAgingView } from "./receivables-aging-view";

const mocks = vi.hoisted(() => ({ role: "BOSS", data: {} as Record<string, unknown> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }), usePathname: () => "/invoices", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/components/patterns/page-header", () => ({ PageHeader: () => null }));
vi.mock("./collection-follow-up-sheet", () => ({ FollowUpSheet: () => null }));
vi.mock("./billing-days-dialog", () => ({ BillingDaysDialog: () => null }));
vi.mock("./queries", () => {
  const read = () => ({ data: mocks.data, isPending: false, error: null, isFetching: false });
  return { useBillingDue: read, useCollections: read, useReceivablesAging: read, useInvoiceReconciliation: read };
});

beforeEach(() => {
  installDomPolyfills();
  mocks.role = "BOSS";
});
afterEach(cleanup);

const PAGE = { items: [], total: 0, page: 1, pageSize: 20 };

describe("Billing due counts (T-2508)", () => {
  const due = (over: object) => (mocks.data = { ...PAGE, dueCount: 70, upcomingCount: 5, blockedCount: 0, selectionCount: 0, ...over });

  it("says how many due ones can't be invoiced yet, and how many selections are ready elsewhere", () => {
    due({ blockedCount: 3, selectionCount: 2 });
    render(<BillingDueView />);
    expect(screen.getByText("3 can't be invoiced yet")).toBeTruthy();
    expect(screen.getByText(/^2 selected candidates of clients billed per selection are also ready to invoice/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Raise invoice" }).getAttribute("href")).toBe("/invoices?new=1");
  });

  it("words one selection, without the link for a Manager, who raises no invoice", () => {
    mocks.role = "MANAGER";
    due({ selectionCount: 1 });
    render(<BillingDueView />);
    expect(screen.getByText(/^1 selected candidate of clients billed per selection is also ready/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Raise invoice" })).toBeNull();
  });

  it.each([0, null])("says nothing with %s blocked and no selection", (blockedCount) => {
    due({ blockedCount });
    render(<BillingDueView />);
    expect(screen.queryByText(/can't be invoiced yet/)).toBeNull();
    expect(screen.queryByText(/billed per selection/)).toBeNull();
  });
});

describe("debit notes in an owed amount (T-2508, D-972)", () => {
  it("shows them on the Collections card", () => {
    mocks.data = { ...PAGE, overdueCount: 1, overduePaise: 100_000, overdueDebitOwedPaise: 59_000, missedCount: 0, escalatedCount: 0 };
    render(<CollectionsView />);
    expect(screen.getByText("incl. ₹590 debit note")).toBeTruthy();
  });

  it("shows them on the aging bucket and the client's row, and nowhere without one", () => {
    const row = (id: string, name: string, debitOwedPaise: number) => ({ client: { id, name }, invoiceCount: 1, bucketPaise: [100_000, 0, 0, 0], outstandingPaise: 100_000, debitOwedPaise });
    mocks.data = {
      ...PAGE,
      items: [row("a", "Deepa Foods", 59_000), row("b", "Deepa Textiles", 0)],
      total: 2,
      buckets: AGING_BUCKETS.map((bucket, i) => ({ key: bucket.key, invoiceCount: i === 0 ? 2 : 0, outstandingPaise: i === 0 ? 200_000 : 0, debitOwedPaise: i === 0 ? 59_000 : 0 })),
    };
    render(<ReceivablesAgingView />);
    expect(screen.getAllByText("incl. ₹590 debit note")).toHaveLength(2);
    expect(screen.getByRole("row", { name: /Deepa Foods/ }).textContent).toContain("debit note");
    expect(screen.getByRole("row", { name: /Deepa Textiles/ }).textContent).not.toContain("debit note");
  });
});

describe("InvoiceReconciliation (T-2508)", () => {
  const note = { id: "n1", kind: "CREDIT", number: "CN/26-27/0001", noteDate: "2026-12-01", totalPaise: 200_000, reason: "Deepa left early", excessPaise: 118_001, excessMode: "HELD", createdAt: "2026-12-01T05:00:00.000Z", paidOn: null };
  const base = {
    billedPaise: 500_000, creditedPaise: 81_999, paidPaise: 418_001, voidedPaise: 0, owedPaise: 0, creditHeldPaise: 118_001, creditRefundedPaise: 0,
    debitNotesPaise: 0, debitOwedPaise: 0, disputeCount: 0, contestedPaise: 0, upheldPaise: 0, disputeCreditedPaise: 0, disputeDebitedPaise: 0,
    openCount: 0, openPaise: 0, pendingApprovalCount: 0, disputes: [], disputesTotal: 0, notes: [note], notesTotal: 1,
  };

  it("shows credit held for the client, on the total and its note, and no dispute figures without a dispute", () => {
    mocks.data = base;
    render(<InvoiceReconciliation invoiceId="i1" />);
    expect(screen.getByText(/₹1,180.01 held as the client's credit/)).toBeTruthy();
    expect(screen.getByText("₹1,180.01 held as client credit")).toBeTruthy();
    expect(screen.queryByText("Debited by disputes")).toBeNull();
  });

  it("names the candidate a replacement credit note is for, only when it names one (T-2524)", () => {
    mocks.data = { ...base, notes: [{ ...note, candidateName: "Deepa Rao" }, { ...note, id: "n2", number: "CN/26-27/0002", candidateName: null }], notesTotal: 2 };
    render(<InvoiceReconciliation invoiceId="i1" />);
    expect(screen.getAllByText(/^For /).map((el) => el.textContent)).toEqual(["For Deepa Rao"]);
  });

  it("shows a refund, and names the dispute figures as the disputes'", () => {
    mocks.data = { ...base, creditHeldPaise: 0, creditRefundedPaise: 118_001, notes: [{ ...note, excessMode: "REFUNDED" }], disputeCount: 1, disputesTotal: 1 };
    render(<InvoiceReconciliation invoiceId="i1" />);
    expect(screen.getByText(/₹1,180.01 refunded to the client/)).toBeTruthy();
    expect(screen.getByText("Debited by disputes")).toBeTruthy();
    expect(screen.queryByText(/held as/)).toBeNull();
  });
});
