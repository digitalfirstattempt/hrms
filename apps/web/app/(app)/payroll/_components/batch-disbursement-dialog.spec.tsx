// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { BatchDisbursementDialog } from "./batch-disbursement-dialog";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useBatchDisbursement: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./disbursement-queries", () => q);
vi.mock("sonner", () => ({ toast }));

let batch: Mutation;
const onOpenChange = vi.fn();
const onDone = vi.fn();
const show = (open = true) => render(<BatchDisbursementDialog open={open} payslipIds={["a", "b"]} owedPaise={7500050} onOpenChange={onOpenChange} onDone={onDone} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-13T19:00:00Z") });
  batch = { mutate: vi.fn(), isPending: false, error: null };
  q.useBatchDisbursement.mockReturnValue(batch);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("BatchDisbursementDialog", () => {
  it("renders nothing while closed", () => {
    show(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("states how many payslips and how much is owed, and defaults the date to today in India", () => {
    show();
    expect(screen.getByText(/2 payslips, ₹75,000.50 in all/)).toBeTruthy();
    expect(screen.getByLabelText(/^Date/)).toHaveProperty("value", "2026-10-14");
  });

  it("asks for the bank reference and sends nothing without one", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    show();
    await user.click(screen.getByRole("button", { name: "Record" }));
    expect(screen.getByText("Enter the bank reference.")).toBeTruthy();
    expect(batch.mutate).not.toHaveBeenCalled();
  });

  it("records the batch with the trimmed reference and date, then reports the count", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    show();
    await user.type(screen.getByLabelText(/^Bank reference/), "  UTR-77 ");
    fireEvent.change(screen.getByLabelText(/^Date/), { target: { value: "2026-10-12" } });
    await user.click(screen.getByRole("button", { name: "Record" }));
    const [body, opts] = batch.mutate.mock.calls[0];
    expect(body).toEqual({ payslipIds: ["a", "b"], reference: "UTR-77", paidOn: "2026-10-12" });
    opts.onSuccess({ items: [{}, {}] });
    expect(toast.success).toHaveBeenCalledWith("Recorded 2 payments under UTR-77.");
    expect(onDone).toHaveBeenCalled();
  });

  it("clears the reference error after a valid retry", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    show();
    await user.click(screen.getByRole("button", { name: "Record" }));
    await user.type(screen.getByLabelText(/^Bank reference/), "R1");
    await user.click(screen.getByRole("button", { name: "Record" }));
    expect(screen.queryByText("Enter the bank reference.")).toBeNull();
  });

  it("shows the API's sentence when one payslip cannot be paid (422) and Saving… while pending", () => {
    batch.error = new ApiError(422, ["PAY-0002 is not approved for payment."]);
    batch.isPending = true;
    show();
    expect(screen.getByText("PAY-0002 is not approved for payment.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" })).toHaveProperty("disabled", true);
  });

  it("Cancel closes the dialog", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    show();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
