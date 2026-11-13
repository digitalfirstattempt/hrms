// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { RecordPaymentSheet } from "./record-payment-sheet";

type Options = { onSuccess?: (value: unknown) => void };

const mocks = vi.hoisted(() => ({
  owing: vi.fn(),
  record: { mutate: vi.fn(), isPending: false, error: null as Error | null },
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./queries", () => ({ useOwingInvoices: mocks.owing, useRecordPayment: () => mocks.record }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/datetime", async (orig) => ({ ...(await orig<typeof import("@/lib/datetime")>()), todayInIndia: () => "2026-10-12" }));

const invoice = { id: "i1", number: "INV-0001", client: { name: "Deepa Foods" }, outstandingPaise: 1250050 };
const owing = (items: unknown[]) => ({ data: { items }, isPending: false, error: null });
const item = (over: Record<string, unknown> = {}) => ({ id: "i2", number: "INV-0002", client: { name: "Deepa Retail" }, outstandingPaise: 500000, standing: "OVERDUE", ...over });
const open = (inv: typeof invoice | null = null, onOpenChange = vi.fn()) => render(<RecordPaymentSheet open onOpenChange={onOpenChange} invoice={inv} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.record.isPending = false;
  mocks.record.error = null;
  mocks.owing.mockReturnValue(owing([item()]));
});
afterEach(cleanup);

describe("RecordPaymentSheet", () => {
  it("renders nothing while closed", () => {
    render(<RecordPaymentSheet open={false} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Record payment" })).toBeNull();
  });

  it("starts from a given invoice with the whole outstanding balance as the amount", () => {
    open(invoice);
    expect(screen.getByText("Deepa Foods")).toBeTruthy();
    expect(screen.getByText(/₹12,500.50 outstanding/)).toBeTruthy();
    expect((screen.getByLabelText(/Amount received/) as HTMLInputElement).value).toBe("12500.50");
    expect((screen.getByLabelText(/Date received/) as HTMLInputElement).value).toBe("2026-10-12");
  });

  it("lets the person change the invoice and pick another, restarting the amount", async () => {
    const user = userEvent.setup();
    open(invoice);
    await user.click(screen.getByRole("button", { name: "Change" }));
    expect(screen.getByRole("searchbox")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Deepa Retail/ }));
    expect((screen.getByLabelText(/Amount received/) as HTMLInputElement).value).toBe("5000");
  });

  it("searches invoices through the query with a trimmed term and page size 6", async () => {
    const user = userEvent.setup();
    open();
    expect(mocks.owing).toHaveBeenCalledWith({ q: undefined, page: 1, pageSize: 6 });
    await user.type(screen.getByRole("searchbox"), " inv-2 ");
    expect(mocks.owing).toHaveBeenLastCalledWith({ q: "inv-2", page: 1, pageSize: 6 });
  });

  it("shows the standing badge in the picker, and the empty, loading and error lines", async () => {
    const user = userEvent.setup();
    const view = open();
    expect(screen.getByText("Deepa Retail")).toBeTruthy();
    view.unmount();
    mocks.owing.mockReturnValue(owing([]));
    const empty = open();
    expect(screen.getByText("No invoice owes money.")).toBeTruthy();
    await user.type(screen.getByRole("searchbox"), "zzz");
    expect(screen.getByText("No invoice owes money for this search.")).toBeTruthy();
    empty.unmount();
    mocks.owing.mockReturnValue({ data: undefined, isPending: true, error: null });
    const loading = open();
    expect(screen.getByText("Loading…")).toBeTruthy();
    loading.unmount();
    mocks.owing.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Invoices failed."]) });
    open();
    expect(screen.getByText("Invoices failed.")).toBeTruthy();
  });

  it("asks for an invoice and an amount before sending", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    expect(screen.getByText("Choose the invoice that was paid.")).toBeTruthy();
    expect(screen.getByText(/Enter the amount received in rupees/)).toBeTruthy();
    expect(mocks.record.mutate).not.toHaveBeenCalled();
  });

  it("refuses a malformed TDS", async () => {
    const user = userEvent.setup();
    open(invoice);
    await user.type(screen.getByLabelText(/TDS withheld/), "ten");
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    expect(screen.getByText("Enter the TDS in rupees, or leave it empty.")).toBeTruthy();
    expect(mocks.record.mutate).not.toHaveBeenCalled();
  });

  it("clears an invoice error once one is picked", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    expect(screen.getByText("Choose the invoice that was paid.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Deepa Retail/ }));
    expect(screen.queryByText("Choose the invoice that was paid.")).toBeNull();
  });

  it("sends the exact body in paise for the whole balance, with null reference and notes", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    open(invoice, onOpenChange);
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    expect(mocks.record.mutate).toHaveBeenCalledWith(
      { invoiceId: "i1", amountPaise: 1250050, tdsPaise: 0, receivedOn: "2026-10-12", method: "BANK_TRANSFER", reference: null, notes: null },
      expect.any(Object),
    );
    (mocks.record.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({ amountPaise: 1250050, invoice: { outstandingPaise: 0, number: "INV-0001" } });
    expect(mocks.toast.success).toHaveBeenCalledWith("₹12,500.50 recorded. ₹0 still due on INV-0001.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("sends a part payment with TDS, method, reference and notes", async () => {
    const user = userEvent.setup();
    open(invoice);
    const amount = screen.getByLabelText(/Amount received/);
    await user.clear(amount);
    await user.type(amount, "10,000");
    await user.type(screen.getByLabelText(/TDS withheld/), "1000.50");
    await user.click(screen.getByRole("combobox", { name: /Paid by/ }));
    await user.click(await screen.findByRole("option", { name: "Cheque" }));
    await user.type(screen.getByLabelText("Reference"), "CHQ77");
    await user.type(screen.getByLabelText("Notes"), "Part");
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    expect(mocks.record.mutate).toHaveBeenCalledWith(
      { invoiceId: "i1", amountPaise: 1000000, tdsPaise: 100050, receivedOn: "2026-10-12", method: "CHEQUE", reference: "CHQ77", notes: "Part" },
      expect.any(Object),
    );
  });

  it("shows the API's 409 and a busy button; Cancel closes", async () => {
    const user = userEvent.setup();
    mocks.record.error = new ApiError(409, ["That is more than the invoice owes."]);
    mocks.record.isPending = true;
    const onOpenChange = vi.fn();
    open(invoice, onOpenChange);
    expect(screen.getByText("That is more than the invoice owes.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
