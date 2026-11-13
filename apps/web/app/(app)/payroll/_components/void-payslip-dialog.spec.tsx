// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { Payslip } from "./queries";
import { VoidPayslipDialog } from "./void-payslip-dialog";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useVoidPayslip: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

const payslip = (over: Record<string, unknown> = {}) => ({ id: "p1", code: 12, month: "2026-10", weekStart: null, employee: { name: "Deepa" }, ...over }) as unknown as Payslip;

let voidMut: Mutation;
const onOpenChange = vi.fn();

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  voidMut = { mutate: vi.fn(), isPending: false, error: null };
  q.useVoidPayslip.mockReturnValue(voidMut);
});
afterEach(cleanup);

describe("VoidPayslipDialog", () => {
  it("renders nothing without a payslip", () => {
    render(<VoidPayslipDialog payslip={null} onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("names the payslip code, person and month", () => {
    render(<VoidPayslipDialog payslip={payslip()} onOpenChange={onOpenChange} />);
    expect(screen.getByText("Void payslip PAY-0012?")).toBeTruthy();
    expect(screen.getByText(/Deepa's payslip for October 2026 is hidden/)).toBeTruthy();
  });

  it("asks for a reason and sends nothing when it is blank", async () => {
    const user = userEvent.setup();
    render(<VoidPayslipDialog payslip={payslip()} onOpenChange={onOpenChange} />);
    await user.type(screen.getByLabelText(/^Reason/), "   ");
    await user.click(screen.getByRole("button", { name: "Void payslip" }));
    expect(screen.getByText("Give a reason for voiding.")).toBeTruthy();
    expect(voidMut.mutate).not.toHaveBeenCalled();
  });

  it("voids with the trimmed reason, toasts and closes", async () => {
    const user = userEvent.setup();
    render(<VoidPayslipDialog payslip={payslip()} onOpenChange={onOpenChange} />);
    await user.type(screen.getByLabelText(/^Reason/), "  Wrong salary ");
    await user.click(screen.getByRole("button", { name: "Void payslip" }));
    const [body, opts] = voidMut.mutate.mock.calls[0];
    expect(body).toEqual({ id: "p1", reason: "Wrong salary" });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("PAY-0012 voided. Run payroll for October 2026 to issue it again.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("clears the reason error on a valid retry", async () => {
    const user = userEvent.setup();
    render(<VoidPayslipDialog payslip={payslip()} onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: "Void payslip" }));
    expect(screen.getByLabelText(/^Reason/).getAttribute("aria-invalid")).toBe("true");
    await user.type(screen.getByLabelText(/^Reason/), "Dup");
    await user.click(screen.getByRole("button", { name: "Void payslip" }));
    expect(screen.queryByText("Give a reason for voiding.")).toBeNull();
  });

  it("words a weekly payslip by its week", () => {
    render(<VoidPayslipDialog payslip={payslip({ weekStart: "2026-10-05" })} onOpenChange={onOpenChange} />);
    expect(screen.getByText(/payslip for the week of 5 Oct 2026 is hidden/)).toBeTruthy();
  });

  it("shows Voiding… while pending and the API's error on a 409", () => {
    voidMut.isPending = true;
    voidMut.error = new ApiError(409, ["Already voided."]);
    render(<VoidPayslipDialog payslip={payslip()} onOpenChange={onOpenChange} />);
    expect(screen.getByRole("button", { name: "Voiding…" })).toHaveProperty("disabled", true);
    expect(screen.getByText("Already voided.")).toBeTruthy();
  });

  it("Cancel closes without voiding", async () => {
    const user = userEvent.setup();
    render(<VoidPayslipDialog payslip={payslip()} onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(voidMut.mutate).not.toHaveBeenCalled();
  });
});
