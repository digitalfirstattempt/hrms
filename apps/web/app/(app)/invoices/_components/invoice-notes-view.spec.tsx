// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { InvoiceNotesView } from "./invoice-notes-view";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const mocks = vi.hoisted(() => ({
  q: new URLSearchParams(),
  setParams: vi.fn(),
  queries: { useInvoiceNotes: vi.fn(), useInvoices: vi.fn(), useRaiseInvoiceNote: vi.fn(), useSetDebitNotePaid: vi.fn() },
  role: "ACCOUNTS",
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("./queries", () => mocks.queries);
vi.mock("./view-switch", () => ({ InvoicesViewSwitch: () => null }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.q, page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/components/patterns/search-box", () => ({
  SearchBox: ({ onSearch }: { onSearch: (v: string) => void }) => (
    <button type="button" onClick={() => onSearch("deepa")}>
      run search
    </button>
  ),
}));

let raise: Mutation;
let setPaid: Mutation;

const note = (over: Record<string, unknown> = {}) => ({
  id: "n1",
  number: "CN-0001",
  kind: "CREDIT",
  reason: "CORRECTION",
  excessMode: null,
  carriedOn: null,
  paidAt: null,
  paidBy: null,
  clientName: "Deepa Foods",
  invoiceNumber: "INV-0001",
  outstandingPaise: 200000,
  totalPaise: 118000,
  subtotalPaise: 100000,
  excessPaise: 0,
  description: "Fee billed above the agreed rate.",
  createdBy: { name: "Deepa Accounts" },
  noteDate: "2026-10-10",
  createdAt: "2026-10-10T10:00:00.000Z",
  ...over,
});
const page = (items: unknown[]) => ({ items, total: items.length, page: 1, pageSize: 20, creditCount: 2, creditPaise: 300000, debitCount: 1, debitPaise: 50000, debitUnpaidCount: 1, debitUnpaidPaise: 50000, heldCreditPaise: 7000 });

function setup(items: unknown[] = [note()], extra: Record<string, unknown> = {}) {
  raise = mut();
  setPaid = mut();
  mocks.queries.useRaiseInvoiceNote.mockReturnValue(raise);
  mocks.queries.useSetDebitNotePaid.mockReturnValue(setPaid);
  mocks.queries.useInvoiceNotes.mockReturnValue({ data: page(items), isPending: false, error: null, isFetching: false, ...extra });
  mocks.queries.useInvoices.mockReturnValue({
    data: { items: [{ id: "i1", number: "INV-0009", client: { name: "Deepa Foods" }, outstandingPaise: 500000, exemptPaise: 0 }, { id: "i2", number: "INV-0010", client: { name: "Deepa Retail" }, outstandingPaise: 100000, exemptPaise: 20000 }] },
    isPending: false,
  });
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.q = new URLSearchParams();
  mocks.role = "ACCOUNTS";
});
afterEach(cleanup);

describe("InvoiceNotesView list", () => {
  it("shows No access to a role without Invoices", () => {
    mocks.role = "RECRUITER";
    setup();
    render(<InvoiceNotesView />);
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("prints the totals and the note with its badges", () => {
    setup([
      note({ excessMode: "HELD", excessPaise: 5000 }),
      note({ id: "n2", number: "DN-0001", kind: "DEBIT", reason: "CORRECTION", paidAt: "2026-10-12T10:00:00.000Z", paidBy: { name: "Deepa Owner" } }),
      note({ id: "n3", number: "DN-0002", kind: "DEBIT", carriedOn: { number: "INV-0200" } }),
    ]);
    render(<InvoiceNotesView />);
    expect(screen.getByText("Client credit held")).toBeTruthy();
    expect(screen.getByText("CN-0001")).toBeTruthy();
    expect(screen.getAllByText(/above what was owed/).length).toBe(1);
    expect(screen.getByText("Paid")).toBeTruthy();
    expect(screen.getByText("Carried on INV-0200")).toBeTruthy();
    expect(screen.getByText(/Paid .*, recorded by Deepa Owner/)).toBeTruthy();
  });

  it("passes the URL filters to the query and ignores unknown values", () => {
    mocks.q = new URLSearchParams("q=deepa&kind=DEBIT&reason=CANCELLATION");
    setup();
    render(<InvoiceNotesView />);
    expect(mocks.queries.useInvoiceNotes).toHaveBeenCalledWith(expect.objectContaining({ q: "deepa", kind: "DEBIT", reason: "CANCELLATION" }));
    cleanup();
    mocks.q = new URLSearchParams("kind=BOGUS&reason=BOGUS");
    setup();
    render(<InvoiceNotesView />);
    expect(mocks.queries.useInvoiceNotes).toHaveBeenLastCalledWith(expect.objectContaining({ kind: undefined, reason: undefined }));
  });

  it("writes search, kind and reason to the URL", async () => {
    const user = setup();
    render(<InvoiceNotesView />);
    await user.click(screen.getByRole("button", { name: "run search" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "deepa", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by kind" }));
    await user.click(await screen.findByRole("option", { name: "Debit note" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ kind: "DEBIT", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by reason" }));
    const reasons = await screen.findAllByRole("option");
    await user.click(reasons[1]);
    expect(mocks.setParams).toHaveBeenCalledWith({ reason: expect.any(String), page: null });
  });

  it("clears kind and reason with their All options", async () => {
    const user = setup();
    mocks.q = new URLSearchParams("kind=DEBIT&reason=CORRECTION");
    render(<InvoiceNotesView />);
    await user.click(screen.getByRole("combobox", { name: "Filter by kind" }));
    await user.click(await screen.findByRole("option", { name: "Credit and debit" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ kind: null, page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by reason" }));
    await user.click(await screen.findByRole("option", { name: "All reasons" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ reason: null, page: null });
  });

  it("shows a skeleton, an error, and both empty states", () => {
    setup([], { data: undefined, isPending: true });
    const a = render(<InvoiceNotesView />);
    expect(screen.queryByRole("table")).toBeNull();
    a.unmount();
    setup([], { data: undefined, error: new ApiError(500, ["Notes failed to load."]) });
    const b = render(<InvoiceNotesView />);
    expect(screen.getByText(/Notes failed to load\./)).toBeTruthy();
    b.unmount();
    setup([]);
    const c = render(<InvoiceNotesView />);
    expect(screen.getByText("No credit or debit notes yet")).toBeTruthy();
    c.unmount();
    mocks.q = new URLSearchParams("q=zzz");
    setup([]);
    render(<InvoiceNotesView />);
    expect(screen.getByText("No notes match these filters")).toBeTruthy();
  });
});

describe("InvoiceNotesView mark paid", () => {
  const debit = (over: Record<string, unknown> = {}) => note({ id: "d1", number: "DN-0007", kind: "DEBIT", ...over });

  it("marks an unpaid debit note paid and toasts", async () => {
    const user = setup([debit()]);
    render(<InvoiceNotesView />);
    await user.click(screen.getByRole("button", { name: "Mark paid" }));
    const [arg, opts] = setPaid.mutate.mock.calls[0];
    expect(arg).toEqual({ id: "d1", paid: true });
    opts.onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith("DN-0007 marked paid.");
    opts.onError(new Error("Nope."));
    expect(mocks.toast.error).toHaveBeenCalledWith("Nope.");
    opts.onError("odd");
    expect(mocks.toast.error).toHaveBeenCalledWith("Could not update the note.");
  });

  it("marks a paid one unpaid", async () => {
    const user = setup([debit({ paidAt: "2026-10-12T10:00:00.000Z", paidBy: { name: "Deepa Owner" } })]);
    render(<InvoiceNotesView />);
    await user.click(screen.getByRole("button", { name: "Mark unpaid" }));
    expect(setPaid.mutate.mock.calls[0][0]).toEqual({ id: "d1", paid: false });
    setPaid.mutate.mock.calls[0][1].onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith("DN-0007 marked unpaid.");
  });

  it("offers no toggle on a credit note, a carried debit note, or to a Manager", () => {
    setup([note()]);
    const a = render(<InvoiceNotesView />);
    expect(screen.queryByRole("button", { name: /Mark (un)?paid/ })).toBeNull();
    a.unmount();
    setup([debit({ carriedOn: { number: "INV-1" } })]);
    const b = render(<InvoiceNotesView />);
    expect(screen.queryByRole("button", { name: /Mark (un)?paid/ })).toBeNull();
    b.unmount();
    mocks.role = "MANAGER";
    setup([debit()]);
    render(<InvoiceNotesView />);
    expect(screen.queryByRole("button", { name: /Mark (un)?paid/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Raise note/ })).toBeNull();
  });
});

describe("InvoiceNotesView raise dialog", () => {
  async function open(user: ReturnType<typeof userEvent.setup>) {
    render(<InvoiceNotesView />);
    await user.click(screen.getByRole("button", { name: /Raise note/ }));
    return screen.getByRole("dialog");
  }
  const pick = async (user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement, number: RegExp) => {
    await user.type(within(dialog).getByLabelText(/^Invoice/), "Deepa");
    await user.click(within(dialog).getByRole("button", { name: number }));
  };

  it("finds an invoice, asks for an amount and raises a credit note", async () => {
    const user = setup();
    const dialog = await open(user);
    await pick(user, dialog, /INV-0009/);
    await user.type(within(dialog).getByLabelText(/^What it corrects/), "Wrong rate.");
    await user.type(within(dialog).getByLabelText(/^Amount before tax/), "0");
    await user.click(within(dialog).getByRole("button", { name: "Raise note" }));
    expect(await within(dialog).findByText("Enter the amount before tax in rupees.")).toBeTruthy();
    await user.clear(within(dialog).getByLabelText(/^Amount before tax/));
    await user.type(within(dialog).getByLabelText(/^Amount before tax/), "1000");
    await user.click(within(dialog).getByRole("button", { name: "Raise note" }));
    const [body, opts] = raise.mutate.mock.calls[0];
    expect(body).toEqual({ invoiceId: "i1", kind: "CREDIT", reason: "CORRECTION", amountPaise: 100000, exemptPaise: undefined, excessMode: undefined, description: "Wrong rate." });
    opts.onSuccess({ kind: "CREDIT", number: "CN-0042" });
    expect(mocks.toast.success).toHaveBeenCalledWith("Credit note CN-0042 raised.");
  });

  it("sends what to do with an amount above what is owed", async () => {
    const user = setup();
    const dialog = await open(user);
    await pick(user, dialog, /INV-0009/);
    await user.type(within(dialog).getByLabelText(/^What it corrects/), "Over-billed.");
    await user.type(within(dialog).getByLabelText(/^Amount before tax/), "6000");
    await user.click(within(dialog).getByRole("combobox", { name: /more than the invoice owes/ }));
    await user.click(await screen.findByRole("option", { name: /Refund|Refunded/i }));
    await user.click(within(dialog).getByRole("button", { name: "Raise note" }));
    expect(raise.mutate.mock.calls[0][0].excessMode).toBe("REFUNDED");
  });

  it("a cancellation needs no amount and no excess choice", async () => {
    const user = setup();
    const dialog = await open(user);
    await pick(user, dialog, /INV-0009/);
    await user.click(within(dialog).getByRole("combobox", { name: /^Reason/ }));
    await user.click(await screen.findByRole("option", { name: /Cancellation/i }));
    expect(within(dialog).getByText(/credits the whole invoice/)).toBeTruthy();
    expect(within(dialog).queryByLabelText(/^Amount before tax/)).toBeNull();
    expect(within(dialog).queryByRole("combobox", { name: /more than the invoice owes/ })).toBeNull();
    await user.type(within(dialog).getByLabelText(/^What it corrects/), "Issued in error.");
    await user.click(within(dialog).getByRole("button", { name: "Raise note" }));
    expect(raise.mutate.mock.calls[0][0]).toMatchObject({ reason: "CANCELLATION", amountPaise: undefined, excessMode: undefined });
  });

  it("a debit note offers only the correction reason and no excess choice", async () => {
    const user = setup();
    const dialog = await open(user);
    await pick(user, dialog, /INV-0009/);
    await user.click(within(dialog).getByRole("combobox", { name: /^Reason/ }));
    await user.click(await screen.findByRole("option", { name: /Replacement/i }));
    await user.click(within(dialog).getByRole("combobox", { name: /^Kind/ }));
    await user.click(await screen.findByRole("option", { name: "Debit note" }));
    expect(within(dialog).getByRole("combobox", { name: /^Reason/ }).textContent).toMatch(/Correction/i);
    expect(within(dialog).queryByRole("combobox", { name: /more than the invoice owes/ })).toBeNull();
  });

  it("an invoice with a pure-agent part offers the part without GST and checks it", async () => {
    const user = setup();
    const dialog = await open(user);
    await pick(user, dialog, /INV-0010/);
    await user.type(within(dialog).getByLabelText(/^What it corrects/), "Fix.");
    await user.type(within(dialog).getByLabelText(/^Amount before tax/), "100");
    await user.type(within(dialog).getByLabelText(/^Part without GST/), "500");
    await user.click(within(dialog).getByRole("button", { name: "Raise note" }));
    expect(await within(dialog).findByText("Enter the part without GST in rupees, above zero and not more than the amount.")).toBeTruthy();
    expect(raise.mutate).not.toHaveBeenCalled();
    await user.clear(within(dialog).getByLabelText(/^Part without GST/));
    await user.type(within(dialog).getByLabelText(/^Part without GST/), "40");
    await user.click(within(dialog).getByRole("button", { name: "Raise note" }));
    expect(raise.mutate.mock.calls[0][0]).toMatchObject({ amountPaise: 10000, exemptPaise: 4000 });
  });

  it("an invoice without a pure-agent part has no such field", async () => {
    const user = setup();
    const dialog = await open(user);
    await pick(user, dialog, /INV-0009/);
    expect(within(dialog).queryByLabelText(/^Part without GST/)).toBeNull();
  });

  it("says when no invoice matches or while searching, and lets the invoice be changed", async () => {
    const user = setup();
    mocks.queries.useInvoices.mockReturnValue({ data: { items: [] }, isPending: false });
    const dialog = await open(user);
    await user.type(within(dialog).getByLabelText(/^Invoice/), "zz");
    expect(within(dialog).getByText("No invoice matches.")).toBeTruthy();
    cleanup();
    mocks.queries.useInvoices.mockReturnValue({ data: undefined, isPending: true });
    const d2 = await open(user);
    await user.type(within(d2).getByLabelText(/^Invoice/), "zz");
    expect(within(d2).queryByText("No invoice matches.")).toBeNull();
    cleanup();
    mocks.queries.useInvoices.mockReturnValue({ data: { items: [{ id: "i1", number: "INV-0009", client: { name: "Deepa Foods" }, outstandingPaise: 1, exemptPaise: 0 }] }, isPending: false });
    const d3 = await open(user);
    await pick(user, d3, /INV-0009/);
    await user.click(within(d3).getByRole("button", { name: "Change" }));
    expect(within(d3).getByLabelText(/^Invoice/)).toBeTruthy();
  });

  it("shows the API's refusal and closes from Cancel", async () => {
    const user = setup();
    raise.error = new ApiError(409, ["Invoice is void."]);
    const dialog = await open(user);
    expect(within(dialog).getAllByText("Invoice is void.").length).toBeGreaterThan(0);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
