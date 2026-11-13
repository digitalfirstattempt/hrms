// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { ReconciliationRow } from "./disbursement-queries";
import { RecordDisbursementDialog } from "./record-disbursement-dialog";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useRecordDisbursement: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./disbursement-queries", () => q);
vi.mock("sonner", () => ({ toast }));

const row = (over: Record<string, unknown> = {}) =>
  ({ id: "p1", code: 5, month: "2026-10", weekStart: null, netPaise: 4000000, balancePaise: 3000050, employee: { name: "Deepa" }, ...over }) as unknown as ReconciliationRow;
let record: Mutation;
const onOpenChange = vi.fn();
const show = (r: ReconciliationRow | null = row()) => render(<RecordDisbursementDialog row={r} onOpenChange={onOpenChange} />);
const setup = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-13T19:00:00Z") });
  record = { mutate: vi.fn(), isPending: false, error: null };
  q.useRecordDisbursement.mockReturnValue(record);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("RecordDisbursementDialog", () => {
  it("renders nothing without a row", () => {
    show(null);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("prefills what is still owed and today's date in India, and describes the payslip", () => {
    show();
    expect(screen.getByText("Record payment for PAY-0005")).toBeTruthy();
    expect(screen.getByText("Deepa, October 2026. Net pay ₹40,000, still owed ₹30,000.50.")).toBeTruthy();
    expect(screen.getByLabelText(/^Amount/)).toHaveProperty("value", "30000.50");
    expect(screen.getByLabelText(/^Date/)).toHaveProperty("value", "2026-10-14");
    expect(screen.queryByLabelText(/^Bank's reason/)).toBeNull();
  });

  it("asks for a reference when it is empty and sends nothing", async () => {
    const user = setup();
    show();
    await user.click(screen.getByRole("button", { name: "Record" }));
    expect(screen.getByText("Enter the bank reference.")).toBeTruthy();
    expect(record.mutate).not.toHaveBeenCalled();
  });

  it.each([
    ["", "Enter the amount."],
    ["1.234", "Enter the amount in rupees, with at most two decimals."],
    ["0", "The amount must be more than zero."],
    ["30000.51", "The amount is more than this payslip can take."],
  ])("refuses the amount %j with a sentence", async (text, sentence) => {
    const user = setup();
    show();
    fireEvent.change(screen.getByLabelText(/^Amount/), { target: { value: text } });
    await user.type(screen.getByLabelText(/^Bank reference/), "UTR1");
    await user.click(screen.getByRole("button", { name: "Record" }));
    expect(screen.getByText(sentence)).toBeTruthy();
    expect(record.mutate).not.toHaveBeenCalled();
  });

  it("records a part payment with exact paise, trimmed reference and date", async () => {
    const user = setup();
    show();
    fireEvent.change(screen.getByLabelText(/^Amount/), { target: { value: "1,000.5" } });
    await user.type(screen.getByLabelText(/^Bank reference/), "  UTR-9 ");
    fireEvent.change(screen.getByLabelText(/^Date/), { target: { value: "2026-10-12" } });
    await user.click(screen.getByRole("button", { name: "Record" }));
    const [body, opts] = record.mutate.mock.calls[0];
    expect(body).toEqual({ payslipId: "p1", outcome: "PAID", amountPaise: 100050, reference: "UTR-9", paidOn: "2026-10-12", reason: undefined });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Payment of ₹1,000.50 recorded for PAY-0005.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("a refused payment needs the bank's reason, may be up to the net pay and is toasted as failed", async () => {
    const user = setup();
    show();
    await user.click(screen.getByRole("radio", { name: /Refused it/ }));
    fireEvent.change(screen.getByLabelText(/^Amount/), { target: { value: "40000" } });
    await user.type(screen.getByLabelText(/^Bank reference/), "UTR-F");
    await user.click(screen.getByRole("button", { name: "Record" }));
    expect(screen.getByText("Enter the bank's reason for the failure.")).toBeTruthy();
    expect(record.mutate).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/^Bank's reason/), " Account closed ");
    await user.click(screen.getByRole("button", { name: "Record" }));
    const [body, opts] = record.mutate.mock.calls[0];
    expect(body).toMatchObject({ outcome: "FAILED", amountPaise: 4000000, reason: "Account closed" });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Failed payment recorded for PAY-0005.");
  });

  it("going back to Paid it restores the owed amount and hides the reason", async () => {
    const user = setup();
    show();
    await user.click(screen.getByRole("radio", { name: /Refused it/ }));
    fireEvent.change(screen.getByLabelText(/^Amount/), { target: { value: "5" } });
    await user.click(screen.getByRole("radio", { name: /Paid it/ }));
    expect(screen.getByLabelText(/^Amount/)).toHaveProperty("value", "30000.50");
    expect(screen.queryByLabelText(/^Bank's reason/)).toBeNull();
  });

  it("shows the API's sentence for a 409 and Saving… while pending; Cancel closes", async () => {
    const user = setup();
    record.error = new ApiError(409, ["This payslip is already fully paid."]);
    record.isPending = true;
    show();
    expect(screen.getByText("This payslip is already fully paid.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" })).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
