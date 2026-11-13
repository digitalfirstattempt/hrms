// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { ReconciliationRow } from "./disbursement-queries";
import { RevokeApprovalDialog } from "./revoke-approval-dialog";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useRevokePayslipApproval: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./disbursement-queries", () => q);
vi.mock("sonner", () => ({ toast }));

const row = { id: "p9", code: 9, employee: { name: "Deepa" } } as unknown as ReconciliationRow;
let revoke: Mutation;
const onOpenChange = vi.fn();

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  revoke = { mutate: vi.fn(), isPending: false, error: null };
  q.useRevokePayslipApproval.mockReturnValue(revoke);
});
afterEach(cleanup);

describe("RevokeApprovalDialog", () => {
  it("renders nothing without a row", () => {
    render(<RevokeApprovalDialog row={null} onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("requires a reason", async () => {
    const user = userEvent.setup();
    render(<RevokeApprovalDialog row={row} onOpenChange={onOpenChange} />);
    expect(screen.getByText("Revoke approval of PAY-0009?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Revoke approval" }));
    expect(screen.getByText("Give a reason for revoking the approval.")).toBeTruthy();
    expect(revoke.mutate).not.toHaveBeenCalled();
  });

  it("sends the one payslip id with the trimmed reason, toasts and closes", async () => {
    const user = userEvent.setup();
    render(<RevokeApprovalDialog row={row} onOpenChange={onOpenChange} />);
    await user.type(screen.getByLabelText(/^Reason/), " Wrong account ");
    await user.click(screen.getByRole("button", { name: "Revoke approval" }));
    const [body, opts] = revoke.mutate.mock.calls[0];
    expect(body).toEqual({ payslipIds: ["p9"], reason: "Wrong account" });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Approval of PAY-0009 revoked.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows the API's refusal once money is recorded (409) and Revoking… while pending", () => {
    revoke.isPending = true;
    revoke.error = new ApiError(409, ["A bank payment is already recorded."]);
    render(<RevokeApprovalDialog row={row} onOpenChange={onOpenChange} />);
    expect(screen.getByText("A bank payment is already recorded.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Revoking…" })).toHaveProperty("disabled", true);
  });

  it("clears the reason error after a valid retry and Cancel closes", async () => {
    const user = userEvent.setup();
    render(<RevokeApprovalDialog row={row} onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: "Revoke approval" }));
    await user.type(screen.getByLabelText(/^Reason/), "x");
    await user.click(screen.getByRole("button", { name: "Revoke approval" }));
    expect(screen.queryByText("Give a reason for revoking the approval.")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
