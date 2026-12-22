// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ApprovePayslipsDialog } from "./approve-payslips-dialog";

const approve = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false, error: null as unknown }));
vi.mock("./disbursement-queries", () => ({ useApprovePayslips: () => approve }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

beforeEach(installDomPolyfills);
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  approve.error = null;
});

const open = (awaiting = { count: 12, netPaise: 31_178_241, needOtherApprover: 0 }) => {
  const onOpenChange = vi.fn();
  render(<ApprovePayslipsDialog month="2026-12" awaiting={awaiting} open onOpenChange={onOpenChange} />);
  return { user: userEvent.setup(), onOpenChange };
};

describe("ApprovePayslipsDialog (T-2508, D-22508b)", () => {
  it("names the month, the count and the amount, and approves nothing before the answer", () => {
    open();
    expect(screen.getByRole("heading", { name: "Approve 12 payslips for December 2026?" })).toBeTruthy();
    expect(screen.getByText(/Net pay ₹3,11,782\.41\./)).toBeTruthy();
    expect(screen.queryByText(/another approver/)).toBeNull();
    expect(approve.mutate).not.toHaveBeenCalled();
  });

  it("sends the month with the set the person confirmed, then says what was approved and closes", async () => {
    const { user, onOpenChange } = open();
    await user.click(screen.getByRole("button", { name: "Approve for payment" }));
    const [body, { onSuccess }] = approve.mutate.mock.calls[0];
    expect(body).toEqual({ month: "2026-12", expected: { count: 12, netPaise: 31_178_241 } });
    onSuccess({ approved: 12, needOtherApprover: 1 });
    expect(toast.success).toHaveBeenCalledWith("12 payslips approved for payment. 1 payslip you ran yourself needs another approver.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("says how many need another approver", () => {
    open({ count: 1, netPaise: 100, needOtherApprover: 2 });
    expect(screen.getByRole("heading", { name: "Approve 1 payslip for December 2026?" })).toBeTruthy();
    expect(screen.getByText(/2 payslips you ran yourself need another approver\./)).toBeTruthy();
  });

  it("approves nothing on Cancel", async () => {
    const { user, onOpenChange } = open();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(approve.mutate).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows why the API refused", () => {
    approve.error = new ApiError(409, ["The payslips waiting for approval changed since you opened this page. Check them and approve again."]);
    open();
    expect(screen.getByText(/changed since you opened this page/)).toBeTruthy();
  });

  it("offers nothing to approve when the set became empty", () => {
    open({ count: 0, netPaise: 0, needOtherApprover: 0 });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Approve for payment" }).disabled).toBe(true);
  });
});
