// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { Requirement } from "./queries";
import { RequirementApproval } from "./requirement-approval";

const queries = vi.hoisted(() => ({ useRequirementApproval: vi.fn() }));
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./queries", () => queries);
vi.mock("@/lib/session", () => session);
vi.mock("sonner", () => ({ toast }));

const mutate = vi.fn();
type Cbs = { onSuccess?: () => void; onError?: (e: unknown) => void };

type Over = {
  role?: string;
  status?: Requirement["approvalStatus"];
  note?: string | null;
  canSubmit?: boolean;
  archived?: boolean;
  pending?: boolean;
  error?: unknown;
};

function setup(over: Over = {}) {
  session.useCurrentUser.mockReturnValue({ id: "me", role: over.role ?? "BOSS" });
  queries.useRequirementApproval.mockReturnValue({
    mutate,
    isPending: over.pending ?? false,
    isError: over.error !== undefined,
    error: over.error ?? null,
  });
  // The component reads only these fields of a requirement.
  const requirement: Pick<Requirement, "id" | "title" | "approvalStatus" | "approvalNote"> = {
    id: "r1",
    title: "Deepa Warehouse Lead",
    approvalStatus: over.status ?? "NOT_SUBMITTED",
    approvalNote: over.note ?? null,
  };
  render(<RequirementApproval requirement={requirement as Requirement} canSubmit={over.canSubmit ?? true} archived={over.archived ?? false} />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  mutate.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
});
afterEach(cleanup);

describe("Requirement approval", () => {
  it("lets a submitter send an unsubmitted requirement for approval", async () => {
    mutate.mockImplementation((_body: unknown, cbs: Cbs) => cbs.onSuccess?.());
    const user = setup({ role: "MANAGER" });
    expect(screen.getByText(/Not released yet/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Submit for approval" }));
    expect(mutate.mock.calls[0]?.[0]).toEqual({ action: "submit-for-approval" });
    expect(toast.success).toHaveBeenCalledWith("Submitted for approval.");
  });

  it("shows the rejection reason and lets the submitter submit again", () => {
    setup({ status: "REJECTED", note: "Fee is missing." });
    expect(screen.getByText(/Rejected\. Fix what the reason says/)).toBeTruthy();
    expect(screen.getByText("Reason: Fee is missing.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Submit for approval" })).toBeTruthy();
  });

  it("omits the reason line when a rejection has no note", () => {
    setup({ status: "REJECTED", note: null });
    expect(screen.queryByText(/^Reason:/)).toBeNull();
  });

  it("gives someone who cannot submit no Submit button", () => {
    setup({ canSubmit: false });
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("gives an archived requirement no actions", () => {
    setup({ archived: true });
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("lets the Owner approve a pending requirement", async () => {
    mutate.mockImplementation((_body: unknown, cbs: Cbs) => cbs.onSuccess?.());
    const user = setup({ status: "PENDING" });
    expect(screen.getByText(/Waiting for the Owner/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Submit for approval" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(mutate.mock.calls[0]?.[0]).toEqual({ action: "approve" });
    expect(toast.success).toHaveBeenCalledWith("Approved.");
  });

  it("shows an approved requirement with no actions", () => {
    setup({ status: "APPROVED" });
    expect(screen.getByText(/Approved\. It can be published/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("does not offer approval to a Recruiter or a Team Lead", () => {
    setup({ role: "TL", status: "PENDING" });
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  });

  it("shows the API's message as a toast when approving is refused", async () => {
    mutate.mockImplementation((_body: unknown, cbs: Cbs) => cbs.onError?.(new ApiError(403, ["You cannot approve your own requirement."])));
    const user = setup({ status: "PENDING" });
    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(toast.error).toHaveBeenCalledWith("You cannot approve your own requirement.");
  });

  it("disables the buttons while a request runs", () => {
    setup({ status: "PENDING", pending: true });
    expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Reject" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("asks for a reason before rejecting and does not send an empty one", async () => {
    const user = setup({ status: "PENDING" });
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(screen.getByRole("heading", { name: "Reject Deepa Warehouse Lead" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^Reject$/ }));
    expect(screen.getByText("Give a reason for rejecting.")).toBeTruthy();
    expect(mutate).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/Reason/), "   ");
    await user.click(screen.getByRole("button", { name: /^Reject$/ }));
    expect(mutate).not.toHaveBeenCalled();
  });

  it("sends the trimmed reason and closes the dialog on success", async () => {
    mutate.mockImplementation((_body: unknown, cbs: Cbs) => cbs.onSuccess?.());
    const user = setup({ status: "PENDING" });
    await user.click(screen.getByRole("button", { name: "Reject" }));
    await user.type(screen.getByLabelText(/Reason/), "  Fee is missing.  ");
    await user.click(screen.getByRole("button", { name: /^Reject$/ }));
    expect(mutate.mock.calls[0]?.[0]).toEqual({ action: "reject", reason: "Fee is missing." });
    expect(toast.success).toHaveBeenCalledWith("Rejected.");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("clears the reason error once a reason is given", async () => {
    const user = setup({ status: "PENDING" });
    await user.click(screen.getByRole("button", { name: "Reject" }));
    await user.click(screen.getByRole("button", { name: /^Reject$/ }));
    await user.type(screen.getByLabelText(/Reason/), "No budget.");
    await user.click(screen.getByRole("button", { name: /^Reject$/ }));
    expect(screen.queryByText("Give a reason for rejecting.")).toBeNull();
  });

  it("closes the reject dialog with Close", async () => {
    const user = setup({ status: "PENDING" });
    await user.click(screen.getByRole("button", { name: "Reject" }));
    await user.click(screen.getAllByRole("button", { name: "Close" })[0]!);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the API's error inside the reject dialog", async () => {
    const user = setup({ status: "PENDING", error: new ApiError(409, ["Already decided."]) });
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(screen.getByText("Already decided.")).toBeTruthy();
  });

  it("labels the submit button Rejecting while the request runs", async () => {
    session.useCurrentUser.mockReturnValue({ id: "me", role: "BOSS" });
    queries.useRequirementApproval.mockReturnValue({ mutate, isPending: false, isError: false, error: null });
    const requirement = { id: "r1", title: "Deepa Warehouse Lead", approvalStatus: "PENDING", approvalNote: null } as Requirement;
    const view = render(<RequirementApproval requirement={requirement} canSubmit archived={false} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Reject" }));
    queries.useRequirementApproval.mockReturnValue({ mutate, isPending: true, isError: false, error: null });
    view.rerender(<RequirementApproval requirement={requirement} canSubmit archived={false} />);
    const busy = screen.getByRole("button", { name: "Rejecting…" }) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
  });
});
