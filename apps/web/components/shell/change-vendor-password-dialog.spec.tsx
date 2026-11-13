// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ChangeVendorPasswordDialog } from "./change-vendor-password-dialog";

installDomPolyfills();

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  state: { error: null as unknown, isPending: false },
  toastSuccess: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: mocks.toastSuccess } }));
vi.mock("@/lib/vendor-session", () => ({
  useChangeVendorPassword: () => ({ mutate: mocks.mutate, error: mocks.state.error, isPending: mocks.state.isPending }),
}));

beforeEach(() => {
  mocks.mutate.mockReset();
  mocks.toastSuccess.mockReset();
  mocks.state = { error: null, isPending: false };
});
afterEach(cleanup);

async function fill(user: ReturnType<typeof userEvent.setup>, current: string, next: string, again: string) {
  await user.type(screen.getByLabelText(/^Current password/), current);
  await user.type(screen.getByLabelText(/^New password/), next);
  await user.type(screen.getByLabelText(/^Repeat new password/), again);
}

describe("ChangeVendorPasswordDialog", () => {
  it("renders nothing while closed", () => {
    render(<ChangeVendorPasswordDialog open={false} onOpenChange={vi.fn()} />);
    expect(screen.queryByText("Change password")).toBeNull();
  });

  it("refuses two different new passwords without calling the API", async () => {
    render(<ChangeVendorPasswordDialog open onOpenChange={vi.fn()} />);
    const user = userEvent.setup();
    await fill(user, "old-password", "new-password-1", "new-password-2");
    await user.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByText("The two new passwords do not match.")).toBeTruthy();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("sends the current and new password, then toasts and closes on success", async () => {
    const onOpenChange = vi.fn();
    mocks.mutate.mockImplementation((_body: unknown, options: { onSuccess: () => void }) => options.onSuccess());
    render(<ChangeVendorPasswordDialog open onOpenChange={onOpenChange} />);
    const user = userEvent.setup();
    await fill(user, "old-password", "new-password-1", "new-password-1");
    await user.click(screen.getByRole("button", { name: "Change password" }));
    expect(mocks.mutate).toHaveBeenCalledWith({ currentPassword: "old-password", newPassword: "new-password-1" }, expect.any(Object));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Password changed. Other devices are signed out.");
  });

  it("clears an earlier mismatch once the passwords agree", async () => {
    render(<ChangeVendorPasswordDialog open onOpenChange={vi.fn()} />);
    const user = userEvent.setup();
    await fill(user, "old-password", "new-password-1", "different-1");
    await user.click(screen.getByRole("button", { name: "Change password" }));
    await screen.findByText("The two new passwords do not match.");
    await user.clear(screen.getByLabelText(/^Repeat new password/));
    await user.type(screen.getByLabelText(/^Repeat new password/), "new-password-1");
    await user.click(screen.getByRole("button", { name: "Change password" }));
    expect(screen.queryByText("The two new passwords do not match.")).toBeNull();
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
  });

  it("shows the API's sentence for a wrong current password", () => {
    mocks.state.error = new ApiError(400, ["Current password is wrong."]);
    render(<ChangeVendorPasswordDialog open onOpenChange={vi.fn()} />);
    expect(screen.getByText("Current password is wrong.")).toBeTruthy();
  });

  it("disables the button and says Saving while the request runs", () => {
    mocks.state.isPending = true;
    render(<ChangeVendorPasswordDialog open onOpenChange={vi.fn()} />);
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("closes on Cancel", async () => {
    const onOpenChange = vi.fn();
    render(<ChangeVendorPasswordDialog open onOpenChange={onOpenChange} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
