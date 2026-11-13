// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { MarkPayoutPaidSheet } from "./mark-payout-paid-sheet";
import { PayoutLedgerSheet } from "./payout-ledger-sheet";

type Options = { onSuccess?: (value: unknown) => void };
type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const mocks = vi.hoisted(() => ({
  role: "BOSS",
  pay: undefined as unknown,
  adjust: undefined as unknown,
  ledger: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("./queries", () => ({ useMarkPayoutPaid: () => mocks.pay, useAdjustPayout: () => mocks.adjust, usePayoutLedger: mocks.ledger }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/datetime", async (orig) => ({ ...(await orig<typeof import("@/lib/datetime")>()), todayInIndia: () => "2026-10-12" }));

let pay: Mutation;
let adjust: Mutation;

const payout = (over: Record<string, unknown> = {}) => ({
  id: "po1",
  code: 12,
  status: "DUE",
  eligibility: "ELIGIBLE",
  vendor: { name: "Deepa Staffing" },
  candidate: { name: "Deepa Candidate" },
  amountPaise: 1000000,
  adjustmentPaise: 0,
  paidPaise: 0,
  outstandingPaise: 1000000,
  joiningDate: "2026-10-01",
  dueOn: "2026-10-31",
  ...over,
});

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.role = "BOSS";
  pay = mut();
  adjust = mut();
  mocks.pay = pay;
  mocks.adjust = adjust;
});
afterEach(cleanup);

describe("MarkPayoutPaidSheet", () => {
  const open = (value = payout(), onOpenChange = vi.fn()) => render(<MarkPayoutPaidSheet payout={value as never} onOpenChange={onOpenChange} />);

  it("renders nothing without a payout", () => {
    render(<MarkPayoutPaidSheet payout={null} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Record payment" })).toBeNull();
  });

  it("shows what is owed, joined and due dates, and starts the amount at all that is owed", () => {
    open();
    expect(screen.getByText("₹10,000 owed")).toBeTruthy();
    expect(screen.getByText(/Deepa Candidate · joined 1 Oct 2026 · due 31 Oct 2026/)).toBeTruthy();
    expect((screen.getByLabelText(/Amount paid/) as HTMLInputElement).value).toBe("10000.00");
    expect((screen.getByLabelText(/Date paid/) as HTMLInputElement).value).toBe("2026-10-12");
  });

  it("never starts the date before the joining day", () => {
    open(payout({ joiningDate: "2026-10-20" }));
    expect((screen.getByLabelText(/Date paid/) as HTMLInputElement).value).toBe("2026-10-20");
  });

  it("sends the exact body in paise for a full payment, null optionals and no override", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    open(payout(), onOpenChange);
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    expect(pay.mutate).toHaveBeenCalledWith(
      { id: "po1", body: { amountPaise: 1000000, paidOn: "2026-10-12", method: "BANK_TRANSFER", reference: null, tdsPaise: 0, vendorInvoiceNo: null, overrideReason: null } },
      expect.any(Object),
    );
    (pay.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({ status: "PAID", code: 12, vendor: { name: "Deepa Staffing" } });
    expect(mocks.toast.success).toHaveBeenCalledWith("VPY-0012 paid in full to Deepa Staffing.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("sends a part payment with method, reference, TDS and the vendor's invoice number, and words a part payment", async () => {
    const user = userEvent.setup();
    open();
    const amount = screen.getByLabelText(/Amount paid/);
    await user.clear(amount);
    await user.type(amount, "4,000.50");
    await user.click(screen.getByRole("combobox", { name: /Paid by/ }));
    await user.click(await screen.findByRole("option", { name: "Cheque" }));
    await user.type(screen.getByLabelText(/TDS withheld/), "400");
    await user.type(screen.getByLabelText(/Vendor's invoice number/), "VI-77");
    await user.type(screen.getByLabelText("Reference"), "CHQ 123");
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    expect(pay.mutate).toHaveBeenCalledWith(
      { id: "po1", body: { amountPaise: 400050, paidOn: "2026-10-12", method: "CHEQUE", reference: "CHQ 123", tdsPaise: 40000, vendorInvoiceNo: "VI-77", overrideReason: null } },
      expect.any(Object),
    );
    (pay.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({ status: "DUE", code: 12, outstandingPaise: 599950, vendor: { name: "Deepa Staffing" } });
    expect(mocks.toast.success).toHaveBeenCalledWith("VPY-0012: ₹5,999.50 still owed to Deepa Staffing.");
  });

  it("refuses a malformed TDS, then a zero or empty amount", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText(/TDS withheld/), "ten");
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    expect(screen.getByText("Enter the TDS in rupees, or leave it empty.")).toBeTruthy();
    await user.clear(screen.getByLabelText(/TDS withheld/));
    await user.clear(screen.getByLabelText(/Amount paid/));
    await user.type(screen.getByLabelText(/Amount paid/), "0");
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    expect(screen.getByText("Enter the amount paid in rupees.")).toBeTruthy();
    expect(pay.mutate).not.toHaveBeenCalled();
  });

  it("asks the Owner for a reason before paying an ineligible payout, and sends it", async () => {
    const user = userEvent.setup();
    open(payout({ eligibility: "REPLACEMENT_PERIOD" }));
    expect(screen.getByText(/This payout is not eligible/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    expect(screen.getByText("Give a reason.")).toBeTruthy();
    expect(pay.mutate).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/Reason for paying early/), "Vendor in distress");
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    expect(pay.mutate).toHaveBeenCalledWith(expect.objectContaining({ body: expect.objectContaining({ overrideReason: "Vendor in distress" }) }), expect.any(Object));
  });

  it("does not show the override field to Accounts, even when the payout is not eligible", () => {
    mocks.role = "ACCOUNTS";
    open(payout({ eligibility: "REPLACEMENT_PERIOD" }));
    expect(screen.queryByLabelText(/Reason for paying early/)).toBeNull();
  });

  it("shows the API's 409 and a busy button; Cancel closes", async () => {
    const user = userEvent.setup();
    pay.error = new ApiError(409, ["Approve the payout first."]);
    pay.isPending = true;
    const onOpenChange = vi.fn();
    open(payout(), onOpenChange);
    expect(screen.getByText("Approve the payout first.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("PayoutLedgerSheet", () => {
  const payment = (over: Record<string, unknown> = {}) => ({
    id: "pay1",
    amountPaise: 400000,
    paidOn: "2026-10-05",
    method: "UPI",
    reference: "UTR55",
    tdsPaise: 40000,
    vendorInvoiceNo: "VI-9",
    paidBy: { name: "Deepa Accounts" },
    reversedAt: null,
    reversedBy: null,
    reversalReason: null,
    ...over,
  });
  const adjustment = (over: Record<string, unknown> = {}) => ({ id: "a1", amountPaise: -50000, reason: "Replacement fee held back", by: { name: "Deepa Accounts" }, createdAt: "2026-10-05T19:00:00.000Z", ...over });
  const ledger = (payments: unknown[], adjustments: unknown[]) => ({ data: { payments, adjustments }, isPending: false, error: null });
  const open = (value = payout(), canWrite = true, onReversePayment = vi.fn(), onOpenChange = vi.fn()) =>
    render(<PayoutLedgerSheet payout={value as never} canWrite={canWrite} onOpenChange={onOpenChange} onReversePayment={onReversePayment} />);

  beforeEach(() => {
    mocks.ledger.mockReturnValue(ledger([payment()], [adjustment()]));
  });

  it("renders nothing without a payout", () => {
    render(<PayoutLedgerSheet payout={null} canWrite onOpenChange={vi.fn()} onReversePayment={vi.fn()} />);
    expect(screen.queryByText("Everything recorded against this payout.")).toBeNull();
    expect(screen.queryByText("Payments")).toBeNull();
  });

  it("summarises the payout with the adjustment sign and what was paid", () => {
    open(payout({ adjustmentPaise: -50000, paidPaise: 400000, outstandingPaise: 550000 }));
    expect(screen.getByText("₹5,500 owed")).toBeTruthy();
    expect(screen.getByText(/− ₹500 adjusted · ₹4,000 paid/)).toBeTruthy();
  });

  it("shows a plus for an upward adjustment and nothing when there is none", () => {
    open(payout({ adjustmentPaise: 25000 }));
    expect(screen.getByText(/\+ ₹250 adjusted/)).toBeTruthy();
    cleanup();
    open(payout({ adjustmentPaise: 0 }));
    expect(screen.queryByText(/adjusted/)).toBeNull();
  });

  it("lists a payment with date, method, reference, TDS, vendor invoice and who recorded it", () => {
    open();
    const section = screen.getByRole("region", { name: "Payments" });
    expect(within(section).getByText("₹4,000")).toBeTruthy();
    expect(within(section).getByText(/5 Oct 2026 · UPI/)).toBeTruthy();
    expect(within(section).getByText("UTR55")).toBeTruthy();
    expect(within(section).getByText(/TDS ₹400/)).toBeTruthy();
    expect(within(section).getByText(/Invoice VI-9/)).toBeTruthy();
    expect(within(section).getByText(/by Deepa Accounts/)).toBeTruthy();
  });

  it("says 'No reference' and leaves out TDS and invoice when absent", () => {
    mocks.ledger.mockReturnValue(ledger([payment({ reference: null, tdsPaise: 0, vendorInvoiceNo: null })], []));
    open();
    expect(screen.getByText(/No reference/)).toBeTruthy();
    expect(screen.queryByText(/TDS/)).toBeNull();
    expect(screen.queryByText(/Invoice VI/)).toBeNull();
  });

  it("shows a reversed payment struck through with who and why, and no Reverse button on it", () => {
    mocks.ledger.mockReturnValue(ledger([payment({ reversedAt: "2026-10-06T00:00:00Z", reversedBy: { name: "Deepa Owner" }, reversalReason: "Wrong account" })], []));
    open();
    expect(screen.getByText("Reversed by Deepa Owner: Wrong account")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Reverse the payment/ })).toBeNull();
  });

  it("names 'someone' when the reverser is unknown", () => {
    mocks.ledger.mockReturnValue(ledger([payment({ reversedAt: "2026-10-06T00:00:00Z", reversedBy: null, reversalReason: "x" })], []));
    open();
    expect(screen.getByText("Reversed by someone: x")).toBeTruthy();
  });

  it("offers Reverse only to writers and passes the payout and payment", async () => {
    const user = userEvent.setup();
    const onReversePayment = vi.fn();
    const p = payout();
    open(p, true, onReversePayment);
    await user.click(screen.getByRole("button", { name: "Reverse the payment of ₹4,000" }));
    expect(onReversePayment).toHaveBeenCalledWith(expect.objectContaining({ id: "po1" }), { id: "pay1", amountPaise: 400000 });
    cleanup();
    open(p, false);
    expect(screen.queryByRole("button", { name: /Reverse the payment/ })).toBeNull();
  });

  it("lists adjustments with the sign and the India day (19:00 UTC is already the next day)", () => {
    mocks.ledger.mockReturnValue(ledger([], [adjustment(), adjustment({ id: "a2", amountPaise: 12500, reason: "Bonus" })]));
    open();
    const section = screen.getByRole("region", { name: "Adjustments" });
    expect(within(section).getByText("− ₹500")).toBeTruthy();
    expect(within(section).getByText("+ ₹125")).toBeTruthy();
    expect(within(section).getAllByText("6 Oct 2026").length).toBe(2);
    expect(within(section).getByText(/Replacement fee held back · by Deepa Accounts/)).toBeTruthy();
  });

  it("shows the empty lines, loading and a load error", () => {
    mocks.ledger.mockReturnValue(ledger([], []));
    let view = open();
    expect(screen.getByText("No payment yet.")).toBeTruthy();
    expect(screen.getByText("No adjustment.")).toBeTruthy();
    view.unmount();
    mocks.ledger.mockReturnValue({ data: undefined, isPending: true, error: null });
    view = open();
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0);
    view.unmount();
    mocks.ledger.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(403, ["No access."]) });
    open();
    expect(screen.getByText(/No access/)).toBeTruthy();
  });

  it("adds a deduction as a negative amount in paise and resets the form", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText(/Amount \(₹\)/), "1,000.50");
    await user.type(screen.getByLabelText(/Reason/), "Held back");
    await user.click(screen.getByRole("button", { name: "Save adjustment" }));
    expect(adjust.mutate).toHaveBeenCalledWith({ id: "po1", body: { amountPaise: -100050, reason: "Held back" } }, expect.any(Object));
    (adjust.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({ code: 12, outstandingPaise: 899950 });
    expect(mocks.toast.success).toHaveBeenCalledWith("VPY-0012 adjusted: ₹8,999.50 owed.");
    expect((screen.getByLabelText(/Amount \(₹\)/) as HTMLInputElement).value).toBe("");
  });

  it("adds an upward adjustment after switching to Add", async () => {
    const user = userEvent.setup();
    open();
    expect(screen.getByRole("button", { name: "Deduct" }).getAttribute("aria-pressed")).toBe("true");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByRole("button", { name: "Add" }).getAttribute("aria-pressed")).toBe("true");
    await user.type(screen.getByLabelText(/Amount \(₹\)/), "250");
    await user.type(screen.getByLabelText(/Reason/), "Bonus");
    await user.click(screen.getByRole("button", { name: "Save adjustment" }));
    expect(adjust.mutate).toHaveBeenCalledWith({ id: "po1", body: { amountPaise: 25000, reason: "Bonus" } }, expect.any(Object));
    await user.click(screen.getByRole("button", { name: "Deduct" }));
    expect(screen.getByRole("button", { name: "Deduct" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("asks for an amount and a reason", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText(/Amount \(₹\)/), "0");
    await user.click(screen.getByRole("button", { name: "Save adjustment" }));
    expect(screen.getByText("Enter the amount in rupees.")).toBeTruthy();
    expect(screen.getByText("Give a reason for the adjustment.")).toBeTruthy();
    expect(adjust.mutate).not.toHaveBeenCalled();
  });

  it("hides the adjustment form from a reader and from a payout that is not due", () => {
    open(payout(), false);
    expect(screen.queryByRole("form", { name: "Add an adjustment" })).toBeNull();
    cleanup();
    open(payout({ status: "PAID" }), true);
    expect(screen.queryByText("Add an adjustment")).toBeNull();
  });

  it("shows the API's 409 for an adjustment and a busy button", () => {
    adjust.error = new ApiError(409, ["The payout is paid."]);
    adjust.isPending = true;
    open();
    expect(screen.getByText("The payout is paid.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
  });
});
