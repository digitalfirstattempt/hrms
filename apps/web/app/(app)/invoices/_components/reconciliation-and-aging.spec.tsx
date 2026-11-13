// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { InvoiceReconciliation } from "./invoice-reconciliation";
import { ReceivablesAgingView } from "./receivables-aging-view";

const mocks = vi.hoisted(() => ({
  q: new URLSearchParams(),
  setParams: vi.fn(),
  role: "ACCOUNTS",
  recon: vi.fn(),
  aging: vi.fn(),
}));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./queries", () => ({ useInvoiceReconciliation: mocks.recon, useReceivablesAging: mocks.aging }));
vi.mock("./view-switch", () => ({ InvoicesViewSwitch: () => null }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.q, page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/components/patterns/search-box", () => ({
  SearchBox: ({ onSearch, label }: { onSearch: (v: string) => void; label: string }) => (
    <button type="button" onClick={() => onSearch("deepa")}>
      {label}
    </button>
  ),
}));

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.q = new URLSearchParams();
  mocks.role = "ACCOUNTS";
});
afterEach(cleanup);

const recon = (over: Record<string, unknown> = {}) => ({
  billedPaise: 11800000,
  creditedPaise: 0,
  paidPaise: 0,
  voidedPaise: 0,
  owedPaise: 11800000,
  debitNotesPaise: 0,
  debitOwedPaise: 0,
  disputesTotal: 0,
  notesTotal: 0,
  disputeCount: 0,
  contestedPaise: 0,
  upheldPaise: 0,
  disputeCreditedPaise: 0,
  disputeDebitedPaise: 0,
  openCount: 0,
  pendingApprovalCount: 0,
  openPaise: 0,
  disputes: [],
  notes: [],
  ...over,
});
const dispute = (over: Record<string, unknown> = {}) => ({
  id: "d1",
  kind: "RATE",
  reason: "WRONG_RATE",
  amountPaise: 500000,
  description: "Rate was lower in the contract",
  status: "OPEN",
  createdAt: "2026-10-05T19:00:00.000Z",
  noteNumber: null,
  ...over,
});
const note = (over: Record<string, unknown> = {}) => ({ id: "n1", number: "CN/26-27/0001", kind: "CREDIT", noteDate: "2026-10-06", totalPaise: 236000, disputeId: "d1", paidAt: null, ...over });
const reconState = (data: unknown, extra: Record<string, unknown> = {}) => ({ data, isPending: false, error: null, ...extra });

describe("InvoiceReconciliation", () => {
  it("asks for the invoice's reconciliation", () => {
    mocks.recon.mockReturnValue(reconState(recon()));
    render(<InvoiceReconciliation invoiceId="i1" />);
    expect(mocks.recon).toHaveBeenCalledWith("i1");
  });

  it("shows only billed and owed when nothing else happened, and says there are no disputes or notes", () => {
    mocks.recon.mockReturnValue(reconState(recon()));
    render(<InvoiceReconciliation invoiceId="i1" />);
    expect(screen.getByText("Billed (with tax)")).toBeTruthy();
    expect(screen.getAllByText("₹1,18,000").length).toBe(2);
    expect(screen.queryByText("Less credit notes")).toBeNull();
    expect(screen.queryByText("Less paid, withheld or written off")).toBeNull();
    expect(screen.queryByText("Less voided")).toBeNull();
    expect(screen.getByText("No disputes or notes on this invoice.")).toBeTruthy();
  });

  it("shows credit, paid and voided lines with a minus and the bridge to what is still owed", () => {
    mocks.recon.mockReturnValue(reconState(recon({ creditedPaise: 236000, paidPaise: 5000000, voidedPaise: 100000, owedPaise: 6464000 })));
    render(<InvoiceReconciliation invoiceId="i1" />);
    expect(screen.getByText("− ₹2,360")).toBeTruthy();
    expect(screen.getByText("− ₹50,000")).toBeTruthy();
    expect(screen.getByText("− ₹1,000")).toBeTruthy();
    expect(screen.getByText("₹64,640")).toBeTruthy();
  });

  it("explains debit notes billed separately and what is still owed on them", () => {
    mocks.recon.mockReturnValue(reconState(recon({ debitNotesPaise: 118000, debitOwedPaise: 59000 })));
    render(<InvoiceReconciliation invoiceId="i1" />);
    expect(screen.getByText(/Debit notes of ₹1,180 are billed on their own/)).toBeTruthy();
    expect(screen.getByText("Still owed on debit notes")).toBeTruthy();
    expect(screen.getByText("₹590")).toBeTruthy();
  });

  it("prints the dispute figures before tax, the open count and the waiting-for-approval count", () => {
    mocks.recon.mockReturnValue(
      reconState(
        recon({
          disputesTotal: 1,
          disputeCount: 1,
          contestedPaise: 500000,
          upheldPaise: 100000,
          disputeCreditedPaise: 200000,
          disputeDebitedPaise: 50000,
          openCount: 2,
          pendingApprovalCount: 1,
          openPaise: 150000,
          disputes: [dispute()],
        }),
      ),
    );
    render(<InvoiceReconciliation invoiceId="i1" />);
    expect(screen.getByText("Contested (1)")).toBeTruthy();
    expect(screen.getByText("Still open (2, 1 waiting for approval)")).toBeTruthy();
    expect(screen.getByText("₹1,500")).toBeTruthy();
    expect(screen.getByText("Dispute figures are before tax. Notes below carry their own tax.")).toBeTruthy();
  });

  it("leaves the approval count out when none wait", () => {
    mocks.recon.mockReturnValue(reconState(recon({ disputesTotal: 1, disputeCount: 1, openCount: 1, disputes: [dispute()] })));
    render(<InvoiceReconciliation invoiceId="i1" />);
    expect(screen.getByText("Still open (1)")).toBeTruthy();
  });

  it("lists a dispute with kind, reason, amount, status, India time and the note it made; a withdrawn one is dimmed", () => {
    mocks.recon.mockReturnValue(
      reconState(recon({ disputesTotal: 2, disputeCount: 2, disputes: [dispute({ noteNumber: "CN/26-27/0002" }), dispute({ id: "d2", status: "WITHDRAWN" })] })),
    );
    render(<InvoiceReconciliation invoiceId="i1" />);
    const items = screen.getAllByRole("listitem");
    expect(items[0].textContent).toContain("₹5,000");
    expect(items[0].textContent).toContain("Rate was lower in the contract");
    expect(items[0].textContent).toContain("CN/26-27/0002");
    expect(items[0].textContent).toMatch(/6 Oct/);
    expect(items[1].className).toContain("opacity-60");
    expect(items[0].className).not.toContain("opacity-60");
  });

  it("says how many disputes are hidden beyond the latest", () => {
    mocks.recon.mockReturnValue(reconState(recon({ disputesTotal: 9, disputeCount: 9, disputes: [dispute()] })));
    render(<InvoiceReconciliation invoiceId="i1" />);
    expect(screen.getByText("Showing the latest 1 of 9 disputes.")).toBeTruthy();
  });

  it("lists notes with their number, kind, day and origin; only a debit note gets a paid badge", () => {
    mocks.recon.mockReturnValue(
      reconState(
        recon({
          notesTotal: 4,
          notes: [
            note(),
            note({ id: "n2", number: "DN/26-27/0001", kind: "DEBIT", disputeId: null, paidAt: null }),
            note({ id: "n3", number: "DN/26-27/0002", kind: "DEBIT", disputeId: null, paidAt: "2026-10-09T00:00:00Z" }),
          ],
        }),
      ),
    );
    render(<InvoiceReconciliation invoiceId="i1" />);
    const items = screen.getAllByRole("listitem");
    expect(items[0].textContent).toContain("CN/26-27/0001");
    expect(items[0].textContent).toContain("raised by a dispute");
    expect(items[0].textContent).toContain("₹2,360");
    expect(within(items[0]).queryByText(/Paid|Unpaid/)).toBeNull();
    expect(items[1].textContent).toContain("raised on its own");
    expect(within(items[1]).getByText("Unpaid")).toBeTruthy();
    expect(within(items[2]).getByText("Paid")).toBeTruthy();
    expect(screen.getByText("Showing the latest 3 of 4 notes.")).toBeTruthy();
  });

  it("shows a loading placeholder and a load error", () => {
    mocks.recon.mockReturnValue(reconState(undefined, { isPending: true }));
    const view = render(<InvoiceReconciliation invoiceId="i1" />);
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBe(1);
    view.unmount();
    mocks.recon.mockReturnValue(reconState(undefined, { error: new ApiError(500, ["Reconciliation failed."]) }));
    render(<InvoiceReconciliation invoiceId="i1" />);
    expect(screen.getByText(/Reconciliation failed/)).toBeTruthy();
  });
});

describe("ReceivablesAgingView", () => {
  const bucket = (count: number, paise: number) => ({ invoiceCount: count, outstandingPaise: paise });
  const row = (over: Record<string, unknown> = {}) => ({
    client: { id: "c1", name: "Deepa Foods" },
    invoiceCount: 3,
    bucketPaise: [100000, 0, 250000, 5000000],
    outstandingPaise: 5350000,
    ...over,
  });
  const page = (items: unknown[], over: Record<string, unknown> = {}) => ({
    items,
    total: items.length,
    page: 1,
    pageSize: 20,
    buckets: [bucket(1, 100000), bucket(0, 0), bucket(2, 250000), bucket(1, 5000000)],
    ...over,
  });
  const state = (data: unknown, extra: Record<string, unknown> = {}) => ({ data, isPending: false, error: null, isFetching: false, ...extra });

  beforeEach(() => {
    mocks.aging.mockReturnValue(state(page([row()])));
  });

  it("shows No access to a Recruiter without calling the API", () => {
    mocks.role = "RECRUITER";
    render(<ReceivablesAgingView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.aging).not.toHaveBeenCalled();
  });

  it("prints the four bucket tiles with invoice counts, singular and plural, in INR", () => {
    render(<ReceivablesAgingView />);
    expect(screen.getByText("0–30 days · 1 invoice")).toBeTruthy();
    expect(screen.getByText("31–60 days · 0 invoices")).toBeTruthy();
    expect(screen.getByText("61–90 days · 2 invoices")).toBeTruthy();
    expect(screen.getByText("90+ days · 1 invoice")).toBeTruthy();
    expect(screen.getAllByText("₹50,000").length).toBeGreaterThan(0);
  });

  it("shows the client with bucket cells, a dash for an empty bucket, and a mobile summary of the non-empty ones", () => {
    render(<ReceivablesAgingView />);
    expect(screen.getByText("Deepa Foods")).toBeTruthy();
    expect(screen.getByText("3 unpaid invoices")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.getByText("0–30 days: ₹1,000 · 61–90 days: ₹2,500 · 90+ days: ₹50,000")).toBeTruthy();
    expect(screen.getByText("₹53,500")).toBeTruthy();
  });

  it("says '1 unpaid invoice' for one", () => {
    mocks.aging.mockReturnValue(state(page([row({ invoiceCount: 1 })])));
    render(<ReceivablesAgingView />);
    expect(screen.getByText("1 unpaid invoice")).toBeTruthy();
  });

  it("uses the search from the URL and writes a new search back", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("q=pune");
    render(<ReceivablesAgingView />);
    expect(mocks.aging).toHaveBeenCalledWith({ q: "pune", page: 1, pageSize: 20 });
    await user.click(screen.getByRole("button", { name: "Search receivables aging" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "deepa", page: null });
  });

  it("shows loading tiles, an error on the tiles and the list, and both empty states", () => {
    mocks.aging.mockReturnValue(state(undefined, { isPending: true }));
    let view = render(<ReceivablesAgingView />);
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(4);
    view.unmount();
    mocks.aging.mockReturnValue(state(undefined, { error: new ApiError(500, ["Aging failed."]) }));
    view = render(<ReceivablesAgingView />);
    expect(screen.getAllByText(/Couldn.t load this number/)).toHaveLength(4);
    expect(screen.getByText(/Aging failed/)).toBeTruthy();
    view.unmount();
    mocks.aging.mockReturnValue(state(page([])));
    view = render(<ReceivablesAgingView />);
    expect(screen.getByText("Nothing outstanding")).toBeTruthy();
    view.unmount();
    mocks.q = new URLSearchParams("q=zzz");
    render(<ReceivablesAgingView />);
    expect(screen.getByText("No clients match this search")).toBeTruthy();
  });

  it("pages forward and back, dropping ?page on page 1", async () => {
    const user = userEvent.setup();
    mocks.aging.mockReturnValue(state(page([row()], { total: 50, page: 2 })));
    render(<ReceivablesAgingView />);
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: "3" });
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: null });
  });
});
