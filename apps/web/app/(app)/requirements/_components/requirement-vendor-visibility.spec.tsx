// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import type { Requirement } from "./queries";
import { RequirementVendorVisibility } from "./requirement-vendor-visibility";

const queries = vi.hoisted(() => ({ useSetVendorPublication: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => queries);
vi.mock("sonner", () => ({ toast }));

const mutate = vi.fn();
type Cbs = { onSuccess?: (saved: { publishedToVendors: boolean }) => void; onError?: (e: unknown) => void };

function setup(over: { published?: boolean; approvalStatus?: Requirement["approvalStatus"]; canEdit?: boolean; pending?: boolean } = {}) {
  queries.useSetVendorPublication.mockReturnValue({ mutate, isPending: over.pending ?? false });
  // The component reads only these fields of a requirement.
  const requirement: Pick<Requirement, "id" | "publishedToVendors" | "approvalStatus"> = {
    id: "r1",
    publishedToVendors: over.published ?? false,
    approvalStatus: over.approvalStatus ?? "APPROVED",
  };
  render(<RequirementVendorVisibility requirement={requirement as Requirement} canEdit={over.canEdit ?? true} />);
  return userEvent.setup();
}

beforeEach(() => {
  mutate.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
});
afterEach(cleanup);

describe("Vendor visibility", () => {
  it("lets an editor publish an approved job to all vendors", async () => {
    mutate.mockImplementation((_next: boolean, cbs: Cbs) => cbs.onSuccess?.({ publishedToVendors: true }));
    const user = setup();
    expect(screen.getByText(/Only vendors this job is shared with see it/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Publish to all vendors" }));
    expect(mutate.mock.calls[0]?.[0]).toBe(true);
    expect(toast.success).toHaveBeenCalledWith("Published to all vendors.");
  });

  it("withdraws a published job", async () => {
    mutate.mockImplementation((_next: boolean, cbs: Cbs) => cbs.onSuccess?.({ publishedToVendors: false }));
    const user = setup({ published: true, approvalStatus: "PENDING" });
    expect(screen.getByText(/every active vendor sees this job while it is open/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Withdraw from all vendors" }));
    expect(mutate.mock.calls[0]?.[0]).toBe(false);
    expect(toast.success).toHaveBeenCalledWith("Withdrawn. Only assigned vendors see it.");
  });

  it("blocks publishing a job that is not approved yet", () => {
    setup({ approvalStatus: "PENDING" });
    expect(screen.getByText("Get it approved before you publish it to all vendors.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Publish to all vendors" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("disables the button while saving", () => {
    setup({ pending: true });
    expect((screen.getByRole("button", { name: "Publish to all vendors" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows an API error as a toast", async () => {
    mutate.mockImplementation((_next: boolean, cbs: Cbs) => cbs.onError?.(new ApiError(409, ["Approve it first."])));
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Publish to all vendors" }));
    expect(toast.error).toHaveBeenCalledWith("Approve it first.");
  });

  it("gives a reader the status only, no button and no hint", () => {
    setup({ canEdit: false, approvalStatus: "PENDING" });
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/Get it approved/)).toBeNull();
  });
});
