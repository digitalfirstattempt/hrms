// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PaymentsView } from "./payments-view";

const mocks = vi.hoisted(() => ({
  q: new URLSearchParams(),
  setParams: vi.fn(),
  role: "BOSS",
  payments: vi.fn(),
  owing: vi.fn(),
  payable: vi.fn(),
}));
vi.mock("./queries", () => ({ usePayments: mocks.payments, useOwingInvoices: mocks.owing, usePayableInvoice: mocks.payable }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.q, page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/components/patterns/search-box", () => ({
  SearchBox: ({ onSearch, label }: { onSearch: (v: string) => void; label: string }) => (
    <button type="button" onClick={() => onSearch("deepa")}>
      {label}
    </button>
  ),
}));
vi.mock("@/components/patterns/date-filter", () => ({
  DateFilter: ({ onChange, ariaLabel, value }: { onChange: (v: string) => void; ariaLabel: string; value: string }) => (
    <button type="button" onClick={() => onChange("2026-10")}>
      {ariaLabel} {value}
    </button>
  ),
}));
vi.mock("@/components/patterns/invoice-email-dialog", () => ({ InvoiceEmailDialog: ({ invoice }: { invoice: { number: string } | null }) => (invoice ? <p>reminder dialog {invoice.number}</p> : null) }));
vi.mock("./payment-overview-strip", () => ({ PaymentOverviewStrip: () => <p>overview strip</p> }));
vi.mock("./payout-forecast-tab", () => ({ PayoutForecastTab: () => <p>forecast tab</p> }));
vi.mock("./allocate-receipt-sheet", () => ({ AllocateReceiptSheet: ({ receipt }: { receipt: { id: string } | null }) => (receipt ? <p>allocate sheet {receipt.id}</p> : null) }));
vi.mock("./void-receipt-dialog", () => ({ VoidReceiptDialog: ({ receipt }: { receipt: { id: string } | null }) => (receipt ? <p>void dialog {receipt.id}</p> : null) }));
vi.mock("./reverse-payment-dialog", () => ({ ReversePaymentDialog: ({ payment }: { payment: { id: string } | null }) => (payment ? <p>reverse payment dialog {payment.id}</p> : null) }));
vi.mock("./mark-payout-paid-sheet", () => ({ MarkPayoutPaidSheet: ({ payout }: { payout: { id: string } | null }) => (payout ? <p>pay sheet {payout.id}</p> : null) }));
vi.mock("./cancel-payout-dialog", () => ({ CancelPayoutDialog: ({ payout }: { payout: { id: string } | null }) => (payout ? <p>cancel payout {payout.id}</p> : null) }));
vi.mock("./payout-liability-sheet", () => ({ PayoutLiabilitySheet: ({ payout }: { payout: { id: string } | null }) => (payout ? <p>liability sheet {payout.id}</p> : null) }));
vi.mock("./payout-approval-dialog", () => ({ PayoutApprovalDialog: ({ target }: { target: { step: string } | null }) => (target ? <p>approval dialog {target.step}</p> : null) }));
vi.mock("./reverse-payout-dialog", () => ({
  ReversePayoutDialog: ({ payout, payment }: { payout: { id: string } | null; payment: { id: string } | null }) => (payout ? <p>reverse payout {payout.id} {payment?.id ?? "latest"}</p> : null),
}));
vi.mock("./payout-ledger-sheet", () => ({
  PayoutLedgerSheet: ({ payout, onReversePayment }: { payout: { id: string } | null; onReversePayment: (p: { id: string }, pay: { id: string; amountPaise: number }) => void }) =>
    payout ? (
      <div>
        <p>ledger sheet {payout.id}</p>
        <button type="button" onClick={() => onReversePayment(payout, { id: "pay9", amountPaise: 10 })}>
          reverse from ledger
        </button>
      </div>
    ) : null,
}));
vi.mock("./record-payment-sheet", () => ({
  RecordPaymentSheet: ({ open, invoice, onOpenChange }: { open: boolean; invoice: { number: string } | null; onOpenChange: (o: boolean) => void }) =>
    open ? (
      <div>
        <p>record payment sheet {invoice ? invoice.number : "pick"}</p>
        <button type="button" onClick={() => onOpenChange(false)}>
          close record payment
        </button>
      </div>
    ) : null,
}));
vi.mock("./record-receipt-sheet", () => ({
  RecordReceiptSheet: ({ open, onRecorded }: { open: boolean; onRecorded: (r: { id: string; unallocatedPaise: number }) => void }) =>
    open ? (
      <div>
        <p>record receipt sheet</p>
        <button type="button" onClick={() => onRecorded({ id: "rc1", unallocatedPaise: 500 })}>
          receipt left over
        </button>
        <button type="button" onClick={() => onRecorded({ id: "rc2", unallocatedPaise: 0 })}>
          receipt fully used
        </button>
      </div>
    ) : null,
}));
vi.mock("./receipts-tab", () => ({
  ReceiptsTab: ({ onAllocate, onVoid }: { onAllocate: (r: { id: string }) => void; onVoid: (r: { id: string }) => void }) => (
    <div>
      <p>receipts tab</p>
      <button type="button" onClick={() => onAllocate({ id: "rc5" })}>
        allocate rc5
      </button>
      <button type="button" onClick={() => onVoid({ id: "rc6" })}>
        void rc6
      </button>
    </div>
  ),
}));
vi.mock("./vendor-payments-tab", () => ({
  VendorPaymentsTab: (p: Record<string, unknown> & { onPay: (x: { id: string }) => void; onReverse: (x: { id: string }) => void; onCancel: (x: { id: string }) => void; onLedger: (x: { id: string }) => void; onLiability: (x: { id: string }) => void; onReasonStep: (x: { step: string }) => void }) => (
    <div>
      <p>vendor tab write={String(p.canWrite)} approve={String(p.canApprove)} hold={String(p.canHold)} record={String(p.canRecordLiability)} decide={String(p.canDecideLiability)}</p>
      <button type="button" onClick={() => p.onPay({ id: "po1" })}>pay po1</button>
      <button type="button" onClick={() => p.onReverse({ id: "po2" })}>reverse po2</button>
      <button type="button" onClick={() => p.onCancel({ id: "po3" })}>cancel po3</button>
      <button type="button" onClick={() => p.onLedger({ id: "po4" })}>ledger po4</button>
      <button type="button" onClick={() => p.onLiability({ id: "po5" })}>liability po5</button>
      <button type="button" onClick={() => p.onReasonStep({ step: "hold" })}>hold po6</button>
    </div>
  ),
}));

const payment = (over: Record<string, unknown> = {}) => ({
  id: "p1",
  code: 3,
  invoice: { number: "INV-0001", client: { name: "Deepa Foods" } },
  receipt: { code: 8 },
  receivedOn: "2026-10-05",
  method: "UPI",
  reference: "UTR1",
  amountPaise: 100000,
  tdsPaise: 5000,
  ...over,
});
const paymentsPage = (items: unknown[]) => ({ items, total: items.length, page: 1, pageSize: 20, totalAmountPaise: 700000, totalTdsPaise: 8000 });
const owingInvoice = (over: Record<string, unknown> = {}) => ({
  id: "i1",
  number: "INV-0002",
  client: { name: "Deepa Retail" },
  dueDate: "2026-10-01",
  totalPaise: 500000,
  settledPaise: 100000,
  outstandingPaise: 400000,
  standing: "OVERDUE",
  ...over,
});
const owingPage = (items: unknown[]) => ({ items, total: items.length, page: 1, pageSize: 20, outstandingPaise: 900000 });
const state = (data: unknown, extra: Record<string, unknown> = {}) => ({ data, isPending: false, error: null, isFetching: false, ...extra });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.q = new URLSearchParams();
  mocks.role = "BOSS";
  mocks.payments.mockReturnValue(state(paymentsPage([payment()])));
  mocks.owing.mockReturnValue(state(owingPage([owingInvoice()])));
  mocks.payable.mockReturnValue({ data: undefined });
});
afterEach(cleanup);

describe("PaymentsView access and chrome", () => {
  it("shows No access to a Recruiter", () => {
    mocks.role = "RECRUITER";
    render(<PaymentsView />);
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("the Owner sees the strip, the five tabs and both record buttons", () => {
    render(<PaymentsView />);
    expect(screen.getByText("overview strip")).toBeTruthy();
    expect(screen.getAllByRole("tab")).toHaveLength(5);
    expect(screen.getByRole("button", { name: /Record receipt/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Record payment/ })).toBeTruthy();
  });

  it("a Manager reads but cannot record", () => {
    mocks.role = "MANAGER";
    render(<PaymentsView />);
    expect(screen.queryByRole("button", { name: /Record receipt/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Reverse payment/ })).toBeNull();
    expect(mocks.payable).toHaveBeenCalledWith(null);
  });

  it("clears every list filter when switching tabs, and the default tab clears ?tab", async () => {
    const user = userEvent.setup();
    render(<PaymentsView />);
    await user.click(screen.getByRole("tab", { name: "Receipts" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ tab: "receipts", page: null, q: null, method: null, standing: null, month: null, status: null, show: null });
    cleanup();
    mocks.q = new URLSearchParams("tab=receipts");
    render(<PaymentsView />);
    await user.click(screen.getByRole("tab", { name: "Payments" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith(expect.objectContaining({ tab: null }));
  });

  it("an unknown tab falls back to Payments", () => {
    mocks.q = new URLSearchParams("tab=nonsense");
    render(<PaymentsView />);
    expect(screen.getByText("Deepa Foods")).toBeTruthy();
  });

  it("hides the record buttons on the vendor and forecast tabs", () => {
    mocks.q = new URLSearchParams("tab=vendors");
    const view = render(<PaymentsView />);
    expect(screen.queryByRole("button", { name: /Record receipt/ })).toBeNull();
    view.unmount();
    mocks.q = new URLSearchParams("tab=forecast");
    render(<PaymentsView />);
    expect(screen.getByText("forecast tab")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Record payment/ })).toBeNull();
  });
});

describe("PaymentsView payments tab", () => {
  it("prints the totals and the row with the TDS and reference", () => {
    render(<PaymentsView />);
    expect(screen.getByText("Received")).toBeTruthy();
    expect(screen.getByText("TDS withheld")).toBeTruthy();
    expect(screen.getByText("Deepa Foods")).toBeTruthy();
    expect(screen.getByText("UTR1")).toBeTruthy();
    expect(screen.getByText("5 Oct 2026")).toBeTruthy();
  });

  it("shows a dash for no TDS and no reference line", () => {
    mocks.payments.mockReturnValue(state(paymentsPage([payment({ tdsPaise: 0, reference: null })])));
    render(<PaymentsView />);
    expect(screen.getByText("—")).toBeTruthy();
  });

  it("passes filters to the query, ignoring an unknown method", () => {
    mocks.q = new URLSearchParams("q=deepa&method=UPI&month=2026-10");
    render(<PaymentsView />);
    expect(mocks.payments).toHaveBeenCalledWith(expect.objectContaining({ q: "deepa", method: "UPI", from: expect.any(String), to: expect.any(String) }));
    expect(screen.getByText("Received (matching)")).toBeTruthy();
    cleanup();
    mocks.q = new URLSearchParams("method=BOGUS");
    render(<PaymentsView />);
    expect(mocks.payments).toHaveBeenLastCalledWith(expect.objectContaining({ method: undefined, from: undefined }));
  });

  it("writes search, method and month to the URL", async () => {
    const user = userEvent.setup();
    render(<PaymentsView />);
    await user.click(screen.getByRole("button", { name: "Search payments" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "deepa", page: null });
    await user.click(screen.getByRole("button", { name: /Filter by month received/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ month: "2026-10", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by payment method" }));
    const options = await screen.findAllByRole("option");
    await user.click(options[1]);
    expect(mocks.setParams).toHaveBeenCalledWith({ method: expect.any(String), page: null });
  });

  it("clears the method with All methods", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("method=UPI");
    render(<PaymentsView />);
    await user.click(screen.getByRole("combobox", { name: "Filter by payment method" }));
    await user.click(await screen.findByRole("option", { name: "All methods" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ method: null, page: null });
  });

  it("opens the reverse dialog from a row", async () => {
    const user = userEvent.setup();
    render(<PaymentsView />);
    await user.click(screen.getByRole("button", { name: /Reverse payment .* from Deepa Foods/ }));
    expect(screen.getByText("reverse payment dialog p1")).toBeTruthy();
  });

  it("shows loading, the load error and the empty states", () => {
    mocks.payments.mockReturnValue(state(undefined, { isPending: true }));
    const view = render(<PaymentsView />);
    expect(screen.queryByRole("table")).toBeNull();
    view.unmount();
    mocks.payments.mockReturnValue(state(undefined, { error: new ApiError(500, ["Payments failed to load."]) }));
    const second = render(<PaymentsView />);
    expect(screen.getByText(/Payments failed to load\./)).toBeTruthy();
    second.unmount();
    mocks.payments.mockReturnValue(state(paymentsPage([])));
    const third = render(<PaymentsView />);
    expect(screen.getByText("No payments yet")).toBeTruthy();
    expect(screen.getByText(/Record the first payment/)).toBeTruthy();
    third.unmount();
    mocks.role = "MANAGER";
    const fourth = render(<PaymentsView />);
    expect(screen.getByText(/appear here once Accounts records them/)).toBeTruthy();
    fourth.unmount();
    mocks.q = new URLSearchParams("q=zzz");
    render(<PaymentsView />);
    expect(screen.getByText("No payments match these filters")).toBeTruthy();
  });
});

describe("PaymentsView outstanding tab", () => {
  beforeEach(() => {
    mocks.q = new URLSearchParams("tab=outstanding");
  });

  it("prints totals and an overdue row with Remind and Record", async () => {
    const user = userEvent.setup();
    render(<PaymentsView />);
    expect(screen.getAllByText("Outstanding").length).toBeGreaterThan(0);
    expect(screen.getByText("Invoices owing")).toBeTruthy();
    expect(screen.getByText("Deepa Retail")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Send a reminder for INV-0002/ }));
    expect(screen.getByText("reminder dialog INV-0002")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Record a payment for INV-0002/ }));
    expect(screen.getByText("record payment sheet INV-0002")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "close record payment" }));
    expect(screen.queryByText(/record payment sheet/)).toBeNull();
  });

  it("an invoice that is not overdue has no Remind button", () => {
    mocks.owing.mockReturnValue(state(owingPage([owingInvoice({ standing: "OPEN" })])));
    render(<PaymentsView />);
    expect(screen.queryByRole("button", { name: /Send a reminder/ })).toBeNull();
  });

  it("a Manager sees no row actions", () => {
    mocks.role = "MANAGER";
    render(<PaymentsView />);
    expect(screen.queryByRole("button", { name: /Record a payment for/ })).toBeNull();
  });

  it("filters by search and standing", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("tab=outstanding&q=deepa&standing=OVERDUE");
    render(<PaymentsView />);
    expect(mocks.owing).toHaveBeenCalledWith(expect.objectContaining({ q: "deepa", standing: "OVERDUE" }));
    expect(screen.getByText("Outstanding (matching)")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Search outstanding invoices" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "deepa", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(await screen.findByRole("option", { name: "All statuses" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ standing: null, page: null });
  });

  it("picks a standing and ignores an unknown one", async () => {
    const user = userEvent.setup();
    render(<PaymentsView />);
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    const options = await screen.findAllByRole("option");
    await user.click(options[1]);
    expect(mocks.setParams).toHaveBeenCalledWith({ standing: expect.any(String), page: null });
    cleanup();
    mocks.q = new URLSearchParams("tab=outstanding&standing=PAID");
    render(<PaymentsView />);
    expect(mocks.owing).toHaveBeenLastCalledWith(expect.objectContaining({ standing: undefined }));
  });

  it("shows loading, error and empty states", () => {
    mocks.owing.mockReturnValue(state(undefined, { isPending: true }));
    const a = render(<PaymentsView />);
    expect(screen.queryByRole("table")).toBeNull();
    a.unmount();
    mocks.owing.mockReturnValue(state(undefined, { error: new ApiError(500, ["Outstanding failed."]) }));
    const b = render(<PaymentsView />);
    expect(screen.getByText(/Outstanding failed\./)).toBeTruthy();
    b.unmount();
    mocks.owing.mockReturnValue(state(owingPage([])));
    const c = render(<PaymentsView />);
    expect(screen.getByText("Nothing outstanding")).toBeTruthy();
    c.unmount();
    mocks.q = new URLSearchParams("tab=outstanding&q=zzz");
    render(<PaymentsView />);
    expect(screen.getByText("No invoices match these filters")).toBeTruthy();
  });
});

describe("PaymentsView sheets and dialogs", () => {
  it("Record payment opens the picker sheet", async () => {
    const user = userEvent.setup();
    render(<PaymentsView />);
    await user.click(screen.getByRole("button", { name: /Record payment/ }));
    expect(screen.getByText("record payment sheet pick")).toBeTruthy();
  });

  it("a ?record link opens the sheet for an invoice that still owes, and closing clears the link", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("record=i9");
    mocks.payable.mockReturnValue({ data: { number: "INV-0099", outstandingPaise: 1000 } });
    render(<PaymentsView />);
    expect(mocks.payable).toHaveBeenCalledWith("i9");
    expect(screen.getByText("record payment sheet INV-0099")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "close record payment" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ record: null });
  });

  it("a ?record link to a settled invoice opens nothing", () => {
    mocks.q = new URLSearchParams("record=i9");
    mocks.payable.mockReturnValue({ data: { number: "INV-0099", outstandingPaise: 0 } });
    render(<PaymentsView />);
    expect(screen.queryByText(/record payment sheet/)).toBeNull();
  });

  it("recording a receipt goes to the Receipts tab and offers to allocate what is left", async () => {
    const user = userEvent.setup();
    render(<PaymentsView />);
    await user.click(screen.getByRole("button", { name: /Record receipt/ }));
    await user.click(screen.getByRole("button", { name: "receipt left over" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ tab: "receipts", page: null, q: null, show: null });
    expect(screen.getByText("allocate sheet rc1")).toBeTruthy();
  });

  it("a receipt that is fully used opens no allocate sheet", async () => {
    const user = userEvent.setup();
    render(<PaymentsView />);
    await user.click(screen.getByRole("button", { name: /Record receipt/ }));
    await user.click(screen.getByRole("button", { name: "receipt fully used" }));
    expect(screen.queryByText(/allocate sheet/)).toBeNull();
  });

  it("the receipts tab can allocate and void", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("tab=receipts");
    render(<PaymentsView />);
    await user.click(screen.getByRole("button", { name: "allocate rc5" }));
    expect(screen.getByText("allocate sheet rc5")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "void rc6" }));
    expect(screen.getByText("void dialog rc6")).toBeTruthy();
  });
});

describe("PaymentsView vendor payments tab", () => {
  beforeEach(() => {
    mocks.q = new URLSearchParams("tab=vendors");
  });

  it("gives the tab the Owner's capabilities", () => {
    render(<PaymentsView />);
    expect(screen.getByText(/vendor tab write=true approve=true hold=true record=true decide=true/)).toBeTruthy();
  });

  it("gives Accounts a narrower set", () => {
    mocks.role = "ACCOUNTS";
    render(<PaymentsView />);
    const text = screen.getByText(/^vendor tab/).textContent ?? "";
    expect(text).toContain("write=true");
    expect(text).toContain("approve=false");
  });

  it("opens each sheet and dialog from the tab's callbacks", async () => {
    const user = userEvent.setup();
    render(<PaymentsView />);
    await user.click(screen.getByRole("button", { name: "pay po1" }));
    expect(screen.getByText("pay sheet po1")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "cancel po3" }));
    expect(screen.getByText("cancel payout po3")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "liability po5" }));
    expect(screen.getByText("liability sheet po5")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "hold po6" }));
    expect(screen.getByText("approval dialog hold")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "reverse po2" }));
    expect(screen.getByText("reverse payout po2 latest")).toBeTruthy();
  });

  it("reversing from the ledger names the payment", async () => {
    const user = userEvent.setup();
    render(<PaymentsView />);
    await user.click(screen.getByRole("button", { name: "ledger po4" }));
    const ledger = screen.getByText("ledger sheet po4").parentElement as HTMLElement;
    await user.click(within(ledger).getByRole("button", { name: "reverse from ledger" }));
    expect(screen.getByText("reverse payout po4 pay9")).toBeTruthy();
  });
});
