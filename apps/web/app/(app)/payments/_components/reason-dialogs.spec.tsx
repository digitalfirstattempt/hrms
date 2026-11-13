// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CancelPayoutDialog } from "./cancel-payout-dialog";
import { ReversePaymentDialog } from "./reverse-payment-dialog";
import { ReversePayoutDialog } from "./reverse-payout-dialog";
import { VoidReceiptDialog } from "./void-receipt-dialog";

type Options = { onSuccess?: (value: unknown) => void };
type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const mocks = vi.hoisted(() => ({
  cancel: undefined as unknown,
  reversePayment: undefined as unknown,
  reversePayout: undefined as unknown,
  voidReceipt: undefined as unknown,
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("./queries", () => ({
  useCancelPayout: () => mocks.cancel,
  useReversePayment: () => mocks.reversePayment,
  useReversePayout: () => mocks.reversePayout,
  useVoidReceipt: () => mocks.voidReceipt,
}));
vi.mock("sonner", () => ({ toast: mocks.toast }));

let cancel: Mutation;
let reversePayment: Mutation;
let reversePayout: Mutation;
let voidReceipt: Mutation;

const payout = { id: "po1", code: 12, amountPaise: 1250050, vendor: { name: "Deepa Staffing" }, candidate: { name: "Deepa Candidate" } };
const payment = {
  id: "p1",
  code: 4,
  amountPaise: 100000,
  tdsPaise: 10000,
  invoice: { number: "INV-0009", client: { name: "Deepa Foods" } },
  receipt: { code: 8 },
};
const receipt = { id: "r1", code: 8, amountPaise: 500000, client: { name: "Deepa Foods" } };

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  cancel = mut();
  reversePayment = mut();
  reversePayout = mut();
  voidReceipt = mut();
  mocks.cancel = cancel;
  mocks.reversePayment = reversePayment;
  mocks.reversePayout = reversePayout;
  mocks.voidReceipt = voidReceipt;
});
afterEach(cleanup);

describe("CancelPayoutDialog", () => {
  const open = (onOpenChange = vi.fn()) => render(<CancelPayoutDialog payout={payout as never} onOpenChange={onOpenChange} />);

  it("renders nothing without a payout", () => {
    render(<CancelPayoutDialog payout={null} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says what is no longer owed, in INR, and that it cannot be undone", () => {
    open();
    expect(screen.getByRole("heading", { name: "Cancel payout VPY-0012?" })).toBeTruthy();
    expect(screen.getByText(/Deepa Staffing will no longer be owed ₹12,500.50 for Deepa Candidate/)).toBeTruthy();
    expect(screen.getByText(/can't be undone/)).toBeTruthy();
  });

  it("will not cancel without a reason", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText(/Reason/), "   ");
    await user.click(screen.getByRole("button", { name: "Cancel payout" }));
    expect(screen.getByText("Give a reason for cancelling.")).toBeTruthy();
    expect(cancel.mutate).not.toHaveBeenCalled();
  });

  it("sends the trimmed reason, toasts and closes on success", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    open(onOpenChange);
    await user.type(screen.getByLabelText(/Reason/), "  Left in week one ");
    await user.click(screen.getByRole("button", { name: "Cancel payout" }));
    expect(cancel.mutate).toHaveBeenCalledWith({ id: "po1", reason: "Left in week one" }, expect.any(Object));
    (cancel.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("VPY-0012 cancelled. Deepa Staffing is no longer owed it.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("Keep payout closes without sending", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    open(onOpenChange);
    await user.click(screen.getByRole("button", { name: "Keep payout" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(cancel.mutate).not.toHaveBeenCalled();
  });

  it("shows a 409 from the API and a busy button", () => {
    cancel.error = new ApiError(409, ["It was paid in the meantime."]);
    cancel.isPending = true;
    open();
    expect(screen.getByText("It was paid in the meantime.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancelling…" }).hasAttribute("disabled")).toBe(true);
  });
});

describe("ReversePaymentDialog", () => {
  const open = (onOpenChange = vi.fn(), value = payment) => render(<ReversePaymentDialog payment={value as never} onOpenChange={onOpenChange} />);

  it("renders nothing without a payment", () => {
    render(<ReversePaymentDialog payment={null} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("describes the amount with the TDS, the invoice and the receipt it goes back to", () => {
    open();
    expect(screen.getByRole("heading", { name: "Reverse payment PMT-0004?" })).toBeTruthy();
    expect(screen.getByText(/₹1,000 and ₹100 TDS from Deepa Foods is taken off INV-0009/)).toBeTruthy();
    expect(screen.getByText(/goes back to RCT-0008 as unallocated/)).toBeTruthy();
  });

  it("leaves TDS out when there is none", () => {
    open(vi.fn(), { ...payment, tdsPaise: 0 });
    expect(screen.queryByText(/TDS/)).toBeNull();
  });

  it("will not reverse without a reason", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: "Reverse payment" }));
    expect(screen.getByText("Give a reason for reversing.")).toBeTruthy();
    expect(reversePayment.mutate).not.toHaveBeenCalled();
  });

  it("sends the id and trimmed reason, then toasts and closes", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    open(onOpenChange);
    await user.type(screen.getByLabelText(/Reason/), " Cheque bounced ");
    await user.click(screen.getByRole("button", { name: "Reverse payment" }));
    expect(reversePayment.mutate).toHaveBeenCalledWith({ id: "p1", reason: "Cheque bounced" }, expect.any(Object));
    (reversePayment.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("PMT-0004 reversed. INV-0009 owes it again; the cash is unallocated on RCT-0008.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("Cancel closes, and an API error shows with the button locked while it runs", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    open(onOpenChange);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    cleanup();
    reversePayment.error = new ApiError(403, ["Only Accounts can reverse."]);
    reversePayment.isPending = true;
    open();
    expect(screen.getByText("Only Accounts can reverse.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reversing…" }).hasAttribute("disabled")).toBe(true);
  });
});

describe("VoidReceiptDialog", () => {
  const open = (onOpenChange = vi.fn()) => render(<VoidReceiptDialog receipt={receipt as never} onOpenChange={onOpenChange} />);

  it("renders nothing without a receipt", () => {
    render(<VoidReceiptDialog receipt={null} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("names the receipt and the amount that leaves the books", () => {
    open();
    expect(screen.getByRole("heading", { name: "Void receipt RCT-0008?" })).toBeTruthy();
    expect(screen.getByText(/₹5,000 from Deepa Foods is taken out of the books/)).toBeTruthy();
  });

  it("needs a reason, then sends it trimmed and toasts", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    open(onOpenChange);
    await user.click(screen.getByRole("button", { name: "Void receipt" }));
    expect(screen.getByText("Give a reason for voiding.")).toBeTruthy();
    expect(voidReceipt.mutate).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/Reason/), " Entered twice ");
    await user.click(screen.getByRole("button", { name: "Void receipt" }));
    expect(voidReceipt.mutate).toHaveBeenCalledWith({ id: "r1", reason: "Entered twice" }, expect.any(Object));
    (voidReceipt.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("RCT-0008 voided.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows a 409 (money already allocated), Cancel closes", async () => {
    const user = userEvent.setup();
    voidReceipt.error = new ApiError(409, ["Reverse its payments first."]);
    voidReceipt.isPending = true;
    const onOpenChange = vi.fn();
    open(onOpenChange);
    expect(screen.getByText("Reverse its payments first.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Voiding…" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("ReversePayoutDialog", () => {
  it("renders nothing without a payout", () => {
    render(<ReversePayoutDialog payout={null} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("reverses the latest payment when none is named, sending no paymentId", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<ReversePayoutDialog payout={payout as never} onOpenChange={onOpenChange} />);
    expect(screen.getByText(/The latest payment to Deepa Staffing for Deepa Candidate/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Reverse payment" }));
    expect(screen.getByText("Give a reason for reversing.")).toBeTruthy();
    await user.type(screen.getByLabelText(/Reason/), "Wrong account");
    await user.click(screen.getByRole("button", { name: "Reverse payment" }));
    expect(reversePayout.mutate).toHaveBeenCalledWith({ id: "po1", reason: "Wrong account", paymentId: undefined }, expect.any(Object));
    (reversePayout.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({ status: "DUE" });
    expect(mocks.toast.success).toHaveBeenCalledWith("VPY-0012: payment reversed. Deepa Staffing is owed it again.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("names the payment amount and sends its id when one is chosen", async () => {
    const user = userEvent.setup();
    render(<ReversePayoutDialog payout={payout as never} payment={{ id: "pay7", amountPaise: 250000 }} onOpenChange={vi.fn()} />);
    expect(screen.getByText(/The payment of ₹2,500 to Deepa Staffing/)).toBeTruthy();
    await user.type(screen.getByLabelText(/Reason/), "Duplicate");
    await user.click(screen.getByRole("button", { name: "Reverse payment" }));
    expect(reversePayout.mutate).toHaveBeenCalledWith({ id: "po1", reason: "Duplicate", paymentId: "pay7" }, expect.any(Object));
  });

  it("says the payout was cancelled when the API cancels it", async () => {
    const user = userEvent.setup();
    render(<ReversePayoutDialog payout={payout as never} onOpenChange={vi.fn()} />);
    await user.type(screen.getByLabelText(/Reason/), "x");
    await user.click(screen.getByRole("button", { name: "Reverse payment" }));
    (reversePayout.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({ status: "CANCELLED" });
    expect(mocks.toast.success).toHaveBeenCalledWith("VPY-0012 reversed and cancelled: the candidate is no longer at Joined.");
  });

  it("Cancel closes; an API error shows while saving", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    reversePayout.error = new ApiError(409, ["Nothing to reverse."]);
    reversePayout.isPending = true;
    render(<ReversePayoutDialog payout={payout as never} onOpenChange={onOpenChange} />);
    expect(screen.getByText("Nothing to reverse.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reversing…" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
