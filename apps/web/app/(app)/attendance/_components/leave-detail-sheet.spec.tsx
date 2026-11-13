// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { LeaveDetailSheet } from "./leave-detail-sheet";
import type { Leave } from "./queries";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; isError: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useChangeLeave: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/api/client", () => ({ api: {} }));

let change: Mutation;
const onOpenChange = vi.fn();

const leave = (over: Record<string, unknown> = {}) =>
  ({
    id: "l1",
    code: 12,
    startDate: "2026-11-16",
    endDate: "2026-11-18",
    startHalf: false,
    endHalf: false,
    days: 3,
    reason: "Family function",
    status: "PENDING",
    canDecide: false,
    canCancel: false,
    leaveType: { id: "t1", name: "Casual leave", paid: true },
    person: { id: "p1", name: "Deepa", role: "RECRUITER" },
    history: [
      { id: "h1", fromStatus: null, toStatus: "PENDING", changedBy: { name: "Deepa" }, createdAt: "2026-11-13T04:00:00Z", note: null },
      { id: "h2", fromStatus: "PENDING", toStatus: "APPROVED", changedBy: { name: "Deepa Rao" }, createdAt: "2026-11-13T05:30:00Z", note: "Enjoy" },
    ],
    ...over,
  }) as unknown as Leave;

const show = (l: Leave | null) => render(<LeaveDetailSheet leave={l} onOpenChange={onOpenChange} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  change = { mutate: vi.fn(), isPending: false, isError: false, error: null };
  q.useChangeLeave.mockReturnValue(change);
});
afterEach(cleanup);

describe("LeaveDetailSheet", () => {
  it("renders nothing without a leave", () => {
    show(null);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the code, dates, person, type, days, reason, status and history in India time", () => {
    show(leave());
    expect(screen.getByText("LV-0012")).toBeTruthy();
    expect(screen.getByText("Mon, 16 Nov, 2026 – Wed, 18 Nov, 2026")).toBeTruthy();
    expect(screen.getByText("Deepa · Recruiter · Casual leave · 3 days")).toBeTruthy();
    expect(screen.getByText("Family function")).toBeTruthy();
    expect(screen.getByText("Asked")).toBeTruthy();
    expect(screen.getByText("Approved", { selector: "span.font-medium" })).toBeTruthy();
    expect(screen.getByText(/13 Nov, 9:30 am/)).toBeTruthy();
    expect(screen.getByText(/13 Nov, 11:00 am/)).toBeTruthy();
    expect(screen.getByText("“Enjoy”")).toBeTruthy();
    // Nothing can be done: no note box, no buttons.
    expect(screen.queryByLabelText("Note")).toBeNull();
    expect(screen.queryByRole("button", { name: /Approve|Reject|Cancel leave/ })).toBeNull();
  });

  it("describes a single unpaid half day", () => {
    show(leave({ startDate: "2026-11-16", endDate: "2026-11-16", days: 0.5, startHalf: true, leaveType: { id: "t2", name: "Loss of pay", paid: false } }));
    expect(screen.getByText("Deepa · Recruiter · Loss of pay (unpaid) · 0.5 day (half day)")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Mon, 16 Nov, 2026" })).toBeTruthy();
  });

  it("approves with an optional note, toasts and closes", async () => {
    const user = userEvent.setup();
    show(leave({ canDecide: true }));
    await user.type(screen.getByLabelText("Note"), "  Enjoy  ");
    await user.click(screen.getByRole("button", { name: "Approve" }));
    const [body, opts] = change.mutate.mock.calls[0];
    expect(body).toEqual({ id: "l1", action: "approve", note: "Enjoy" });
    opts.onSuccess({ code: 12, status: "APPROVED" });
    expect(toast.success).toHaveBeenCalledWith("Leave LV-0012 approved.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("refuses to reject without a reason and sends nothing", async () => {
    const user = userEvent.setup();
    show(leave({ canDecide: true }));
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(screen.getByText("Give a reason for rejecting.")).toBeTruthy();
    expect(screen.getByLabelText("Note").getAttribute("aria-invalid")).toBe("true");
    expect(change.mutate).not.toHaveBeenCalled();
  });

  it("rejects with the reason and clears the earlier warning", async () => {
    const user = userEvent.setup();
    show(leave({ canDecide: true }));
    await user.click(screen.getByRole("button", { name: "Reject" }));
    await user.type(screen.getByLabelText("Note"), "Month end");
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(screen.queryByText("Give a reason for rejecting.")).toBeNull();
    const [body, opts] = change.mutate.mock.calls[0];
    expect(body).toEqual({ id: "l1", action: "reject", note: "Month end" });
    opts.onSuccess({ code: 12, status: "REJECTED" });
    expect(toast.success).toHaveBeenCalledWith("Leave LV-0012 rejected.");
  });

  it("lets the owner of a leave cancel it with an optional note", async () => {
    const user = userEvent.setup();
    show(leave({ canCancel: true }));
    expect(screen.getByPlaceholderText("Optional")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Cancel leave" }));
    expect(change.mutate.mock.calls[0][0]).toEqual({ id: "l1", action: "cancel", note: "" });
  });

  it("uses the approver's placeholder when both actions are possible", () => {
    show(leave({ canDecide: true, canCancel: true }));
    expect(screen.getByPlaceholderText("Optional to approve, needed to reject")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel leave" })).toBeTruthy();
  });

  it("shows the API's sentence when the change is refused (409) and disables buttons while sending", () => {
    change.isError = true;
    change.error = new ApiError(409, ["Someone already decided this leave."]);
    change.isPending = true;
    show(leave({ canDecide: true }));
    expect(screen.getByText("Someone already decided this leave.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
