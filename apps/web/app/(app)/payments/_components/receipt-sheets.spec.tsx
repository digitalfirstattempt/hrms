// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { AllocateReceiptSheet } from "./allocate-receipt-sheet";
import { RecordReceiptSheet } from "./record-receipt-sheet";

type Options = { onSuccess?: (value: unknown) => void };
type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const mocks = vi.hoisted(() => ({
  create: undefined as unknown,
  allocate: undefined as unknown,
  owing: vi.fn(),
  clients: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./queries", () => ({
  useCreateReceipt: () => mocks.create,
  useAllocateReceipt: () => mocks.allocate,
  useClientOwingInvoices: mocks.owing,
}));
vi.mock("@/app/(app)/requirements/_components/queries", () => ({ PICKER_SIZE: 8, useClientOptions: mocks.clients }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/datetime", async (orig) => ({ ...(await orig<typeof import("@/lib/datetime")>()), todayInIndia: () => "2026-10-12" }));

let create: Mutation;
let allocate: Mutation;

const clientPage = (items: unknown[]) => ({ data: { items }, error: null, isPending: false });
const client = (over: Record<string, unknown> = {}) => ({ id: "c1", name: "Deepa Foods", industry: "Food", city: "Pune", ...over });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  create = mut();
  allocate = mut();
  mocks.create = create;
  mocks.allocate = allocate;
  mocks.clients.mockReturnValue(clientPage([client()]));
});
afterEach(cleanup);

describe("RecordReceiptSheet", () => {
  const open = (onRecorded = vi.fn(), onOpenChange = vi.fn()) => render(<RecordReceiptSheet open onOpenChange={onOpenChange} onRecorded={onRecorded} />);

  it("renders nothing while closed", () => {
    render(<RecordReceiptSheet open={false} onOpenChange={vi.fn()} onRecorded={vi.fn()} />);
    expect(screen.queryByText("Record receipt")).toBeNull();
  });

  it("lists clients with industry and city, and starts the date on today in India with bank transfer", () => {
    open();
    expect(screen.getByText("Food · Pune")).toBeTruthy();
    expect((screen.getByLabelText(/Date received/) as HTMLInputElement).value).toBe("2026-10-12");
    expect(screen.getByRole("combobox", { name: /Paid by/ }).textContent).toContain("Bank transfer");
  });

  it("falls back to the word Client when a client has no industry or city", () => {
    mocks.clients.mockReturnValue(clientPage([client({ industry: null, city: null })]));
    open();
    expect(within(screen.getByRole("list", { name: "Client matches" })).getByText("Client")).toBeTruthy();
  });

  it("asks for a client and an amount, sending nothing", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: "Record receipt" }));
    expect(screen.getByText("Choose the client who paid.")).toBeTruthy();
    expect(screen.getByText(/Enter the amount received in rupees/)).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("rejects a zero or malformed amount even with a client chosen", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: /Deepa Foods/ }));
    await user.type(screen.getByLabelText(/Amount received/), "abc");
    await user.click(screen.getByRole("button", { name: "Record receipt" }));
    expect(screen.getByText(/Enter the amount received in rupees/)).toBeTruthy();
    expect(screen.queryByText("Choose the client who paid.")).toBeNull();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("sends the exact body in paise with the chosen method, reference and notes, then reports the receipt", async () => {
    const user = userEvent.setup();
    const onRecorded = vi.fn();
    const onOpenChange = vi.fn();
    open(onRecorded, onOpenChange);
    await user.click(screen.getByRole("button", { name: /Deepa Foods/ }));
    await user.type(screen.getByLabelText(/Amount received/), "50,000.50");
    await user.click(screen.getByRole("combobox", { name: /Paid by/ }));
    await user.click(await screen.findByRole("option", { name: "UPI" }));
    await user.type(screen.getByLabelText("Reference"), "UTR123");
    await user.type(screen.getByLabelText("Notes"), "Part payment");
    await user.click(screen.getByRole("button", { name: "Record receipt" }));
    expect(create.mutate).toHaveBeenCalledWith(
      { clientId: "c1", amountPaise: 5000050, receivedOn: "2026-10-12", method: "UPI", reference: "UTR123", notes: "Part payment" },
      expect.any(Object),
    );
    const receipt = { code: 8, amountPaise: 5000050, unallocatedPaise: 5000050 };
    (create.mutate.mock.calls[0]?.[1] as Options).onSuccess?.(receipt);
    expect(mocks.toast.success).toHaveBeenCalledWith("RCT-0008 recorded for ₹50,000.50.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onRecorded).toHaveBeenCalledWith(receipt);
  });

  it("sends null reference and notes when left empty", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: /Deepa Foods/ }));
    await user.type(screen.getByLabelText(/Amount received/), "100");
    await user.click(screen.getByRole("button", { name: "Record receipt" }));
    expect(create.mutate).toHaveBeenCalledWith(expect.objectContaining({ method: "BANK_TRANSFER", reference: null, notes: null, amountPaise: 10000 }), expect.any(Object));
  });

  it("shows the empty hints for no clients and for no match, and a load error", async () => {
    mocks.clients.mockReturnValue(clientPage([]));
    const view = open();
    expect(screen.getByText("There are no clients yet.")).toBeTruthy();
    view.unmount();
    mocks.clients.mockReturnValue({ data: undefined, error: new ApiError(500, ["Clients are down."]), isPending: false });
    const errored = open();
    expect(screen.getByText("Clients are down.")).toBeTruthy();
    errored.unmount();
    mocks.clients.mockReturnValue({ data: undefined, error: null, isPending: true });
    open();
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0);
  });

  it("says no client matches once a search has settled", async () => {
    const user = userEvent.setup();
    mocks.clients.mockReturnValue(clientPage([]));
    open();
    await user.type(screen.getByLabelText(/Client/), "zzz");
    expect(await screen.findByText("No client matches.")).toBeTruthy();
    expect(mocks.clients).toHaveBeenLastCalledWith(true, "zzz", { pageSize: 8 });
  });

  it("shows the API's 422, disables the button while saving, and Cancel closes", async () => {
    const user = userEvent.setup();
    create.error = new ApiError(422, ["The date is in the future."]);
    create.isPending = true;
    const onOpenChange = vi.fn();
    open(vi.fn(), onOpenChange);
    expect(screen.getByText("The date is in the future.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("AllocateReceiptSheet", () => {
  const receipt = { id: "r1", code: 8, amountPaise: 1000000, allocatedPaise: 200000, unallocatedPaise: 800000, client: { id: "c1", name: "Deepa Foods" } };
  const inv = (over: Record<string, unknown> = {}) => ({ id: "i1", number: "INV-0001", dueDate: "2026-09-01", outstandingPaise: 500000, standing: "OVERDUE", ...over });
  const owing = (items: unknown[], total = items.length) => ({ data: { items, total }, error: null, isPending: false });
  const open = (onOpenChange = vi.fn()) => render(<AllocateReceiptSheet receipt={receipt as never} onOpenChange={onOpenChange} />);
  const cash = (n: string) => screen.getByLabelText(`Cash for ${n} (₹)`);
  const tds = (n: string) => screen.getByLabelText(`TDS for ${n} (₹)`);

  beforeEach(() => {
    mocks.owing.mockReturnValue(owing([inv(), inv({ id: "i2", number: "INV-0002", dueDate: "2026-08-01", outstandingPaise: 600000 })]));
  });

  it("renders nothing without a receipt", () => {
    render(<AllocateReceiptSheet receipt={null} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Allocate" })).toBeNull();
  });

  it("describes the balance in INR and lists the invoices with due day and outstanding", () => {
    open();
    expect(screen.getByRole("heading", { name: "Allocate RCT-0008" })).toBeTruthy();
    expect(screen.getByText("₹8,000 of ₹10,000 from Deepa Foods is not allocated yet.")).toBeTruthy();
    expect(screen.getByText(/Due 1 Sep\w* 2026 · ₹5,000 outstanding/)).toBeTruthy();
    expect(mocks.owing).toHaveBeenCalledWith("c1");
  });

  it("Fill oldest first fills the older invoice first and stops at the balance", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: "Fill oldest first" }));
    expect((cash("INV-0002") as HTMLInputElement).value).toBe("6000");
    expect((cash("INV-0001") as HTMLInputElement).value).toBe("2000");
    expect(screen.getByText("₹0")).toBeTruthy();
  });

  it("fill leaves invoices empty once the balance runs out", async () => {
    const user = userEvent.setup();
    mocks.owing.mockReturnValue(owing([inv({ outstandingPaise: 900000 }), inv({ id: "i2", number: "INV-0002", dueDate: "2026-10-01" })]));
    open();
    await user.click(screen.getByRole("button", { name: "Fill oldest first" }));
    expect((cash("INV-0001") as HTMLInputElement).value).toBe("8000");
    expect((cash("INV-0002") as HTMLInputElement).value).toBe("");
  });

  it("sends cash and TDS in paise for each invoice that has cash, and toasts what was allocated", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    open(onOpenChange);
    await user.type(cash("INV-0001"), "4,000");
    await user.type(tds("INV-0001"), "400.50");
    await user.type(cash("INV-0002"), "1000");
    await user.click(screen.getByRole("button", { name: "Allocate" }));
    expect(allocate.mutate).toHaveBeenCalledWith(
      {
        id: "r1",
        allocations: [
          { invoiceId: "i1", amountPaise: 400000, tdsPaise: 40050 },
          { invoiceId: "i2", amountPaise: 100000, tdsPaise: 0 },
        ],
      },
      expect.any(Object),
    );
    (allocate.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({ code: 8, allocatedPaise: 700000, unallocatedPaise: 300000 });
    expect(mocks.toast.success).toHaveBeenCalledWith("₹5,000 allocated. ₹3,000 left on RCT-0008.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows what is left as the person types, in red when over", async () => {
    const user = userEvent.setup();
    open();
    await user.type(cash("INV-0001"), "3000");
    expect(screen.getByText("₹5,000")).toBeTruthy();
    await user.clear(cash("INV-0001"));
    await user.type(cash("INV-0001"), "5000");
    await user.type(cash("INV-0002"), "4000");
    const left = screen.getByText(/Left to allocate/);
    expect(left.className).toContain("text-danger");
    expect(within(left).getByText("-₹1,000")).toBeTruthy();
  });

  it("refuses text that is not an amount", async () => {
    const user = userEvent.setup();
    open();
    await user.type(cash("INV-0001"), "abc");
    await user.click(screen.getByRole("button", { name: "Allocate" }));
    expect(screen.getByText("Enter the amounts for INV-0001 in rupees, like 5000 or 5000.50.")).toBeTruthy();
    expect(allocate.mutate).not.toHaveBeenCalled();
  });

  it("refuses TDS typed with no cash", async () => {
    const user = userEvent.setup();
    open();
    await user.type(tds("INV-0001"), "100");
    await user.click(screen.getByRole("button", { name: "Allocate" }));
    expect(screen.getByText("Enter the cash for INV-0001, or clear its TDS.")).toBeTruthy();
  });

  it("refuses cash plus TDS above what the invoice owes", async () => {
    const user = userEvent.setup();
    open();
    await user.type(cash("INV-0001"), "4800");
    await user.type(tds("INV-0001"), "300");
    await user.click(screen.getByRole("button", { name: "Allocate" }));
    expect(screen.getByText("INV-0001 owes ₹5,000. Cash and TDS together can be at most that.")).toBeTruthy();
    expect(allocate.mutate).not.toHaveBeenCalled();
  });

  it("refuses an empty allocation", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: "Allocate" }));
    expect(screen.getByText("Enter an amount for at least one invoice.")).toBeTruthy();
  });

  it("refuses an allocation above the receipt's balance", async () => {
    const user = userEvent.setup();
    open();
    await user.type(cash("INV-0001"), "5000");
    await user.type(cash("INV-0002"), "4000");
    await user.click(screen.getByRole("button", { name: "Allocate" }));
    expect(screen.getByText("That is ₹1,000 more than is left on RCT-0008.")).toBeTruthy();
    expect(allocate.mutate).not.toHaveBeenCalled();
  });

  it("clears a previous message when the fill suggestion is used", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: "Allocate" }));
    expect(screen.getByText("Enter an amount for at least one invoice.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Fill oldest first" }));
    expect(screen.queryByText("Enter an amount for at least one invoice.")).toBeNull();
  });

  it("says when more invoices exist than are shown", () => {
    mocks.owing.mockReturnValue(owing([inv()], 120));
    open();
    expect(screen.getByText(/Showing the first 1 of 120 invoices/)).toBeTruthy();
  });

  it("shows nothing to allocate for a client with no owing invoice, and locks Allocate", () => {
    mocks.owing.mockReturnValue(owing([]));
    open();
    expect(screen.getByText(/has no invoice that owes money/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Allocate" }).hasAttribute("disabled")).toBe(true);
  });

  it("shows loading and a load error for the invoice list", () => {
    mocks.owing.mockReturnValue({ data: undefined, error: null, isPending: true });
    const view = open();
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0);
    view.unmount();
    mocks.owing.mockReturnValue({ data: undefined, error: new ApiError(403, ["No access."]), isPending: false });
    open();
    expect(screen.getByText(/No access/)).toBeTruthy();
  });

  it("shows the API's 409 and a busy button, and Cancel closes", async () => {
    const user = userEvent.setup();
    allocate.error = new ApiError(409, ["The receipt was voided."]);
    allocate.isPending = true;
    const onOpenChange = vi.fn();
    open(onOpenChange);
    expect(screen.getByText("The receipt was voided.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Allocating…" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
