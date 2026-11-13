// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { DepositLedgerSheet } from "./deposit-ledger-sheet";

type Options = { onSuccess?: (value: unknown) => void };
type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const mocks = vi.hoisted(() => ({
  role: "ACCOUNTS",
  entries: vi.fn(),
  invoices: vi.fn(),
  record: undefined as unknown,
  reverse: undefined as unknown,
  close: undefined as unknown,
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./queries", () => ({
  useDepositEntries: mocks.entries,
  useInvoices: mocks.invoices,
  useRecordDepositEntry: () => mocks.record,
  useReverseDepositEntry: () => mocks.reverse,
  useCloseDeposit: () => mocks.close,
}));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/datetime", async (orig) => ({ ...(await orig<typeof import("@/lib/datetime")>()), todayInIndia: () => "2026-10-12" }));

let record: Mutation;
let reverse: Mutation;
let close: Mutation;

const deposit = (over: Record<string, unknown> = {}) => ({
  id: "d1",
  clientId: "c1",
  clientName: "Deepa Foods",
  title: "Staffing deposit",
  agreementTitle: "MSA 2026",
  kind: "SECURITY_DEPOSIT",
  status: "OPEN",
  balancePaise: 5000050,
  closedBy: null,
  closedAt: null,
  ...over,
});
const entry = (over: Record<string, unknown> = {}) => ({
  id: "e1",
  kind: "RECEIVED",
  deltaPaise: 5000050,
  amountPaise: 5000050,
  occurredOn: "2026-10-05",
  createdBy: { name: "Deepa Accounts" },
  balanceAfterPaise: 5000050,
  invoiceNumber: null,
  method: null,
  reference: null,
  note: null,
  reversed: false,
  ...over,
});
const entries = (items: unknown[], over: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 20, ...over }, isPending: false, error: null });
const open = (d = deposit(), onOpenChange = vi.fn()) => render(<DepositLedgerSheet deposit={d as never} onOpenChange={onOpenChange} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.role = "ACCOUNTS";
  record = mut();
  reverse = mut();
  close = mut();
  mocks.record = record;
  mocks.reverse = reverse;
  mocks.close = close;
  mocks.entries.mockReturnValue(entries([entry()]));
  mocks.invoices.mockReturnValue({ data: { items: [] }, isPending: false });
});
afterEach(cleanup);

describe("DepositLedgerSheet display", () => {
  it("renders nothing without a deposit", () => {
    render(<DepositLedgerSheet deposit={null} onOpenChange={vi.fn()} />);
    expect(screen.queryByText("Ledger")).toBeNull();
  });

  it("shows the client, kind, contract, balance in INR and status", () => {
    open();
    expect(screen.getByText("Deepa Foods")).toBeTruthy();
    expect(screen.getByText("Security deposit · Staffing deposit · MSA 2026")).toBeTruthy();
    expect(screen.getByText("₹50,000.50")).toBeTruthy();
    expect(screen.getByText("Open")).toBeTruthy();
    expect(mocks.entries).toHaveBeenCalledWith("d1", 1);
  });

  it("leaves the contract out of the description when there is none", () => {
    open(deposit({ agreementTitle: null }));
    expect(screen.getByText("Security deposit · Staffing deposit")).toBeTruthy();
  });

  it("shows who closed a closed deposit and when, and offers no writes", () => {
    open(deposit({ status: "CLOSED", closedBy: { name: "Deepa Owner" }, closedAt: "2026-10-07T19:00:00.000Z" }));
    expect(screen.getByText(/Closed by Deepa Owner · 8 Oct 2026/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Record entry" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Reverse/ })).toBeNull();
  });

  it("lists an entry with sign, balance after, invoice, method and reference and note", () => {
    mocks.entries.mockReturnValue(
      entries([
        entry({ kind: "OFFSET", deltaPaise: -100000, amountPaise: 100000, balanceAfterPaise: 4900050, invoiceNumber: "INV/26-27/0004", method: "UPI", reference: "UTR9", note: "Settled\nin full" }),
      ]),
    );
    open();
    const list = screen.getByRole("list", { name: "Ledger entries" });
    expect(within(list).getByText("Offset against invoice")).toBeTruthy();
    expect(within(list).getByText("−₹1,000").className).toContain("text-danger");
    expect(within(list).getByText(/5 Oct 2026 · Deepa Accounts · balance ₹49,000.50/)).toBeTruthy();
    expect(within(list).getByText("INV/26-27/0004")).toBeTruthy();
    expect(within(list).getByText("UPI · UTR9")).toBeTruthy();
    expect(within(list).getByText(/Settled/)).toBeTruthy();
  });

  it("shows a positive entry with a plus and only the reference when there is no method", () => {
    mocks.entries.mockReturnValue(entries([entry({ reference: "CHQ1" })]));
    open();
    expect(screen.getByText("+₹50,000.50").className).toContain("text-success");
    expect(screen.getByText("CHQ1")).toBeTruthy();
  });

  it("marks a reversed entry and gives no Reverse on it or on a reversal row", () => {
    mocks.entries.mockReturnValue(entries([entry({ reversed: true }), entry({ id: "e2", kind: "REVERSAL", deltaPaise: -5000050 })]));
    open();
    expect(screen.getByText("Reversed.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Reverse/ })).toBeNull();
  });

  it("shows loading and an error for the ledger", () => {
    mocks.entries.mockReturnValue({ data: undefined, isPending: true, error: null });
    const view = open();
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBe(3);
    view.unmount();
    mocks.entries.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Ledger failed."]) });
    open();
    expect(screen.getByText(/Ledger failed/)).toBeTruthy();
  });

  it("pages the ledger", async () => {
    const user = userEvent.setup();
    mocks.entries.mockReturnValue(entries([entry()], { total: 50 }));
    open();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(mocks.entries).toHaveBeenLastCalledWith("d1", 2);
  });

  it("a Manager reads only: no Record entry, Close or Reverse", () => {
    mocks.role = "MANAGER";
    open();
    expect(screen.queryByRole("button", { name: "Record entry" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Close deposit" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Reverse/ })).toBeNull();
  });
});

describe("DepositLedgerSheet record entry", () => {
  const startRecord = async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: "Record entry" }));
    return user;
  };
  const form = () => screen.getByRole("form", { name: "Record entry" });

  it("records money received with method, reference and note, as paise", async () => {
    const user = await startRecord();
    expect((within(form()).getByLabelText(/^Date/) as HTMLInputElement).value).toBe("2026-10-12");
    await user.type(within(form()).getByLabelText(/Amount/), "1,500.50");
    await user.click(within(form()).getByRole("combobox", { name: "Paid by" }));
    await user.click(await screen.findByRole("option", { name: "Cheque" }));
    await user.type(within(form()).getByLabelText("Reference"), "CHQ77");
    await user.type(within(form()).getByLabelText("Note"), "Second instalment");
    await user.click(within(form()).getByRole("button", { name: "Record" }));
    expect(record.mutate).toHaveBeenCalledWith(
      { id: "d1", body: { kind: "RECEIVED", amountPaise: 150050, occurredOn: "2026-10-12", invoiceId: null, method: "CHEQUE", reference: "CHQ77", note: "Second instalment" } },
      expect.any(Object),
    );
    (record.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("Entry recorded.");
    await waitFor(() => expect(screen.queryByRole("form", { name: "Record entry" })).toBeNull());
  });

  it("sends null optionals when empty", async () => {
    const user = await startRecord();
    await user.type(within(form()).getByLabelText(/Amount/), "10");
    await user.click(within(form()).getByRole("button", { name: "Record" }));
    expect(record.mutate).toHaveBeenCalledWith({ id: "d1", body: expect.objectContaining({ method: null, reference: null, note: null, invoiceId: null }) }, expect.any(Object));
  });

  it("refuses a zero or malformed amount", async () => {
    const user = await startRecord();
    await user.type(within(form()).getByLabelText(/Amount/), "abc");
    await user.click(within(form()).getByRole("button", { name: "Record" }));
    expect(screen.getByText("Enter the amount in rupees.")).toBeTruthy();
    expect(record.mutate).not.toHaveBeenCalled();
  });

  it("an offset needs an invoice chosen from the client's unpaid ones, and hides method and reference", async () => {
    mocks.invoices.mockReturnValue({ data: { items: [{ id: "i1", number: "INV/26-27/0004", outstandingPaise: 250000 }] }, isPending: false });
    const user = await startRecord();
    await user.click(within(form()).getByRole("combobox", { name: "What happened" }));
    await user.click(await screen.findByRole("option", { name: "Offset against invoice" }));
    expect(within(form()).queryByRole("combobox", { name: "Paid by" })).toBeNull();
    expect(mocks.invoices).toHaveBeenLastCalledWith({ clientId: "c1", outstanding: true, q: undefined, page: 1, pageSize: 5 });
    expect(within(form()).getByRole("button", { name: "Record" }).hasAttribute("disabled")).toBe(true);
    await user.type(within(form()).getByLabelText(/Invoice to settle/), "0004");
    expect(mocks.invoices).toHaveBeenLastCalledWith({ clientId: "c1", outstanding: true, q: "0004", page: 1, pageSize: 5 });
    await user.click(within(form()).getByRole("button", { name: /INV\/26-27\/0004/ }));
    expect(within(form()).getByRole("button", { name: /INV\/26-27\/0004/ }).getAttribute("aria-pressed")).toBe("true");
    await user.type(within(form()).getByLabelText(/Amount/), "2500");
    await user.click(within(form()).getByRole("button", { name: "Record" }));
    expect(record.mutate).toHaveBeenCalledWith({ id: "d1", body: expect.objectContaining({ kind: "OFFSET", invoiceId: "i1", amountPaise: 250000, method: null, reference: null }) }, expect.any(Object));
  });

  it("says the client has no unpaid invoice, and shows a loading row", async () => {
    const user = await startRecord();
    await user.click(within(form()).getByRole("combobox", { name: "What happened" }));
    await user.click(await screen.findByRole("option", { name: "Offset against invoice" }));
    expect(screen.getByText("This client has no unpaid invoice.")).toBeTruthy();
    cleanup();
    mocks.invoices.mockReturnValue({ data: undefined, isPending: true });
    const again = await startRecord();
    await again.click(within(form()).getByRole("combobox", { name: "What happened" }));
    await again.click(await screen.findByRole("option", { name: "Offset against invoice" }));
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0);
  });

  it("a refund shows method and reference; a forfeit does not", async () => {
    const user = await startRecord();
    await user.click(within(form()).getByRole("combobox", { name: "What happened" }));
    await user.click(await screen.findByRole("option", { name: "Refunded" }));
    expect(within(form()).getByRole("combobox", { name: "Paid by" })).toBeTruthy();
    await user.click(within(form()).getByRole("combobox", { name: "What happened" }));
    await user.click(await screen.findByRole("option", { name: "Forfeited" }));
    expect(within(form()).queryByRole("combobox", { name: "Paid by" })).toBeNull();
  });

  it("shows the API's 409 and a busy button; Cancel hides the form", async () => {
    record.error = new ApiError(409, ["The balance is not enough."]);
    record.isPending = true;
    const user = await startRecord();
    expect(screen.getByText("The balance is not enough.")).toBeTruthy();
    expect(within(form()).getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await user.click(within(form()).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form", { name: "Record entry" })).toBeNull();
  });
});

describe("DepositLedgerSheet reverse and close", () => {
  it("reverses an entry with a required reason, naming the invoice for an offset", async () => {
    const user = userEvent.setup();
    mocks.entries.mockReturnValue(entries([entry({ kind: "OFFSET", amountPaise: 100000, deltaPaise: -100000, invoiceNumber: "INV/26-27/0004" })]));
    open();
    await user.click(screen.getByRole("button", { name: "Reverse offset against invoice of ₹1,000" }));
    expect(screen.getByRole("heading", { name: "Reverse this entry?" })).toBeTruthy();
    expect(screen.getByText(/INV\/26-27\/0004 owes that amount again/)).toBeTruthy();
    await user.type(screen.getByLabelText(/Reason/), "Wrong invoice");
    await user.click(screen.getByRole("button", { name: "Reverse" }));
    expect(reverse.mutate).toHaveBeenCalledWith({ id: "d1", entryId: "e1", reason: "Wrong invoice" }, expect.any(Object));
    (reverse.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("Entry reversed.");
    await waitFor(() => expect(screen.queryByRole("form", { name: "Reverse entry" })).toBeNull());
  });

  it("says 'The invoice' when the offset has no number, and omits the line for other kinds", async () => {
    const user = userEvent.setup();
    mocks.entries.mockReturnValue(entries([entry({ kind: "OFFSET", amountPaise: 100000, deltaPaise: -100000, invoiceNumber: null })]));
    open();
    await user.click(screen.getByRole("button", { name: /^Reverse/ }));
    expect(screen.getByText(/The invoice owes that amount again/)).toBeTruthy();
    cleanup();
    mocks.entries.mockReturnValue(entries([entry()]));
    open();
    await user.click(screen.getByRole("button", { name: /^Reverse/ }));
    expect(screen.queryByText(/owes that amount again/)).toBeNull();
  });

  it("shows the API's 409 for a reversal and Cancel closes the dialog", async () => {
    const user = userEvent.setup();
    reverse.error = new ApiError(409, ["Already reversed."]);
    reverse.isPending = true;
    open();
    await user.click(screen.getByRole("button", { name: /^Reverse/ }));
    expect(screen.getByText("Already reversed.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("form", { name: "Reverse entry" })).toBeNull());
  });

  it("closes a deposit that still holds money by choosing refund or forfeit", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: "Close deposit" }));
    expect(screen.getByText(/₹50,000.50 is still held/)).toBeTruthy();
    await user.type(screen.getByLabelText("Note"), "Contract ended");
    await user.click(within(screen.getByRole("form", { name: "Close deposit" })).getByRole("button", { name: "Close deposit" }));
    expect(close.mutate).toHaveBeenCalledWith({ id: "d1", body: { remaining: "REFUND", note: "Contract ended" } }, expect.any(Object));
    (close.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("Deposit closed.");
  });

  it("can forfeit the balance", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: "Close deposit" }));
    await user.click(screen.getByRole("combobox", { name: "What happens to the balance" }));
    await user.click(await screen.findByRole("option", { name: "Forfeit (we keep it)" }));
    await user.click(within(screen.getByRole("form", { name: "Close deposit" })).getByRole("button", { name: "Close deposit" }));
    expect(close.mutate).toHaveBeenCalledWith({ id: "d1", body: { remaining: "FORFEIT", note: null } }, expect.any(Object));
  });

  it("closing an empty deposit asks nothing about the balance and sends no remaining action", async () => {
    const user = userEvent.setup();
    open(deposit({ balancePaise: 0 }));
    await user.click(screen.getByRole("button", { name: "Close deposit" }));
    expect(screen.getByText(/Nothing is held/)).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "What happens to the balance" })).toBeNull();
    await user.click(within(screen.getByRole("form", { name: "Close deposit" })).getByRole("button", { name: "Close deposit" }));
    expect(close.mutate).toHaveBeenCalledWith({ id: "d1", body: { remaining: null, note: null } }, expect.any(Object));
  });

  it("shows the API's error on close and Cancel dismisses", async () => {
    const user = userEvent.setup();
    close.error = new ApiError(409, ["Reverse the pending offset first."]);
    close.isPending = true;
    open();
    await user.click(screen.getByRole("button", { name: "Close deposit" }));
    expect(screen.getByText("Reverse the pending offset first.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("form", { name: "Close deposit" })).toBeNull());
  });
});
