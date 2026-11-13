// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PaymentsView } from "./payments-view";

type CloseProps = { onOpenChange: (open: boolean) => void };

const mocks = vi.hoisted(() => ({
  q: new URLSearchParams(),
  setParams: vi.fn(),
  payments: vi.fn(),
  owing: vi.fn(),
  payable: vi.fn(),
}));
vi.mock("./queries", () => ({ usePayments: mocks.payments, useOwingInvoices: mocks.owing, usePayableInvoice: mocks.payable }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: "BOSS" }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.q, page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/components/patterns/invoice-email-dialog", () => ({
  InvoiceEmailDialog: ({ invoice, onOpenChange }: { invoice: { number: string } | null } & CloseProps) =>
    invoice ? (
      <div>
        <p>reminder {invoice.number}</p>
        <button type="button" onClick={() => onOpenChange(false)}>
          close reminder
        </button>
      </div>
    ) : null,
}));
vi.mock("./payment-overview-strip", () => ({ PaymentOverviewStrip: () => null }));
vi.mock("./payout-forecast-tab", () => ({ PayoutForecastTab: () => null }));
vi.mock("./record-payment-sheet", () => ({ RecordPaymentSheet: () => null }));
vi.mock("./record-receipt-sheet", () => ({ RecordReceiptSheet: () => null }));

function stub(name: string, key: string) {
  return function Stub({ [key]: value, onOpenChange }: Record<string, unknown> & CloseProps) {
    return value ? (
      <div>
        <p>{name} open</p>
        <button type="button" onClick={() => onOpenChange(false)}>
          close {name}
        </button>
        <button type="button" onClick={() => onOpenChange(true)}>
          keep {name}
        </button>
      </div>
    ) : null;
  };
}
vi.mock("./allocate-receipt-sheet", () => ({ AllocateReceiptSheet: stub("allocate", "receipt") }));
vi.mock("./void-receipt-dialog", () => ({ VoidReceiptDialog: stub("void", "receipt") }));
vi.mock("./reverse-payment-dialog", () => ({ ReversePaymentDialog: stub("reverse-payment", "payment") }));
vi.mock("./mark-payout-paid-sheet", () => ({ MarkPayoutPaidSheet: stub("pay", "payout") }));
vi.mock("./cancel-payout-dialog", () => ({ CancelPayoutDialog: stub("cancel", "payout") }));
vi.mock("./payout-liability-sheet", () => ({ PayoutLiabilitySheet: stub("liability", "payout") }));
vi.mock("./payout-approval-dialog", () => ({ PayoutApprovalDialog: stub("approval", "target") }));
vi.mock("./reverse-payout-dialog", () => ({
  ReversePayoutDialog: ({ payout, payment, onOpenChange }: { payout: { id: string } | null; payment: { id: string } | null } & CloseProps) =>
    payout ? (
      <div>
        <p>
          reverse-payout {payout.id} {payment?.id ?? "latest"}
        </p>
        <button type="button" onClick={() => onOpenChange(false)}>
          close reverse-payout
        </button>
        <button type="button" onClick={() => onOpenChange(true)}>
          keep reverse-payout
        </button>
      </div>
    ) : null,
}));
vi.mock("./payout-ledger-sheet", () => ({
  PayoutLedgerSheet: ({ payout, onOpenChange, onReversePayment }: { payout: { id: string } | null; onReversePayment: (p: { id: string }, pay: { id: string; amountPaise: number }) => void } & CloseProps) =>
    payout ? (
      <div>
        <p>ledger open</p>
        <button type="button" onClick={() => onOpenChange(false)}>
          close ledger
        </button>
        <button type="button" onClick={() => onReversePayment(payout, { id: "pay9", amountPaise: 1 })}>
          reverse from ledger
        </button>
      </div>
    ) : null,
}));
vi.mock("./receipts-tab", () => ({
  ReceiptsTab: ({ onAllocate, onVoid }: { onAllocate: (r: { id: string }) => void; onVoid: (r: { id: string }) => void }) => (
    <div>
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
  VendorPaymentsTab: (p: { onPay: (x: { id: string }) => void; onReverse: (x: { id: string }) => void; onCancel: (x: { id: string }) => void; onLedger: (x: { id: string }) => void; onLiability: (x: { id: string }) => void; onReasonStep: (x: { step: string }) => void }) => (
    <div>
      <button type="button" onClick={() => p.onPay({ id: "po1" })}>
        pay po1
      </button>
      <button type="button" onClick={() => p.onReverse({ id: "po2" })}>
        reverse po2
      </button>
      <button type="button" onClick={() => p.onCancel({ id: "po3" })}>
        cancel po3
      </button>
      <button type="button" onClick={() => p.onLedger({ id: "po4" })}>
        ledger po4
      </button>
      <button type="button" onClick={() => p.onLiability({ id: "po5" })}>
        liability po5
      </button>
      <button type="button" onClick={() => p.onReasonStep({ step: "hold" })}>
        hold po6
      </button>
    </div>
  ),
}));

const state = (data: unknown) => ({ data, isPending: false, error: null, isFetching: false });
const payment = { id: "p1", code: 3, invoice: { number: "INV-0001", client: { name: "Deepa Foods" } }, receipt: { code: 8 }, receivedOn: "2026-10-05", method: "UPI", reference: null, amountPaise: 100000, tdsPaise: 0 };
const owing = { id: "i1", number: "INV-0002", client: { name: "Deepa Retail" }, dueDate: "2026-10-01", totalPaise: 500000, settledPaise: 0, outstandingPaise: 500000, standing: "OVERDUE" };

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.q = new URLSearchParams();
  mocks.payable.mockReturnValue({ data: undefined });
  mocks.payments.mockReturnValue(state({ items: [payment], total: 45, page: 2, pageSize: 20, totalAmountPaise: 100000, totalTdsPaise: 0 }));
  mocks.owing.mockReturnValue(state({ items: [owing], total: 45, page: 2, pageSize: 20, outstandingPaise: 500000 }));
});
afterEach(cleanup);

describe("PaymentsView closes its dialogs", () => {
  it("closes the reverse payment dialog and ignores an open request", async () => {
    const user = userEvent.setup();
    render(<PaymentsView />);
    await user.click(screen.getByRole("button", { name: /Reverse payment .* from Deepa Foods/ }));
    expect(screen.getByText("reverse-payment open")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "keep reverse-payment" }));
    expect(screen.getByText("reverse-payment open")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "close reverse-payment" }));
    expect(screen.queryByText("reverse-payment open")).toBeNull();
  });

  it("closes the reminder dialog on the Outstanding tab", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("tab=outstanding");
    render(<PaymentsView />);
    await user.click(screen.getByRole("button", { name: /Send a reminder for INV-0002/ }));
    await user.click(screen.getByRole("button", { name: "close reminder" }));
    expect(screen.queryByText("reminder INV-0002")).toBeNull();
  });

  it("closes the allocate sheet and the void dialog", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("tab=receipts");
    render(<PaymentsView />);
    await user.click(screen.getByRole("button", { name: "allocate rc5" }));
    await user.click(screen.getByRole("button", { name: "close allocate" }));
    expect(screen.queryByText("allocate open")).toBeNull();
    await user.click(screen.getByRole("button", { name: "void rc6" }));
    await user.click(screen.getByRole("button", { name: "close void" }));
    expect(screen.queryByText("void open")).toBeNull();
  });

  it.each([
    ["pay po1", "pay"],
    ["cancel po3", "cancel"],
    ["liability po5", "liability"],
    ["hold po6", "approval"],
    ["ledger po4", "ledger"],
  ])("closes what %s opens", async (opener, name) => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("tab=vendors");
    render(<PaymentsView />);
    await user.click(screen.getByRole("button", { name: opener }));
    expect(screen.getByText(`${name} open`)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: `close ${name}` }));
    expect(screen.queryByText(`${name} open`)).toBeNull();
  });

  it("closing the reverse payout dialog forgets the chosen payment, so the next reverse takes the latest", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("tab=vendors");
    render(<PaymentsView />);
    await user.click(screen.getByRole("button", { name: "ledger po4" }));
    await user.click(screen.getByRole("button", { name: "reverse from ledger" }));
    expect(screen.getByText("reverse-payout po4 pay9")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "keep reverse-payout" }));
    expect(screen.getByText("reverse-payout po4 pay9")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "close reverse-payout" }));
    expect(screen.queryByText(/reverse-payout po4/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "reverse po2" }));
    expect(screen.getByText("reverse-payout po2 latest")).toBeTruthy();
  });
});

describe("PaymentsView pagers", () => {
  it("the Payments tab goes back to page 1 without a ?page", async () => {
    const user = userEvent.setup();
    render(<PaymentsView />);
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: null });
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: "3" });
  });

  it("the Outstanding tab goes back to page 1 without a ?page", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("tab=outstanding");
    render(<PaymentsView />);
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: null });
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: "3" });
  });
});
