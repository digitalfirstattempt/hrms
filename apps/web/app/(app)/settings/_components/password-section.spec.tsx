// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PasswordSection } from "./password-section";

const hooks = vi.hoisted(() => ({ useChangePassword: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/session", () => hooks);
vi.mock("sonner", () => ({ toast }));

const mutate = vi.fn();

function setup(error: unknown = null) {
  hooks.useChangePassword.mockReturnValue({ mutate, isPending: false, error });
  render(<PasswordSection />);
  return userEvent.setup();
}

async function fill(user: ReturnType<typeof userEvent.setup>, current: string, next: string, again: string) {
  await user.type(screen.getByLabelText(/Current password/), current);
  await user.type(screen.getByLabelText(/^New password/), next);
  await user.type(screen.getByLabelText(/Repeat new password/), again);
}

beforeEach(() => {
  installDomPolyfills();
  mutate.mockReset();
  toast.success.mockReset();
});
afterEach(cleanup);

describe("PasswordSection", () => {
  it("sends the current and new password, and clears the form when the API accepts them", async () => {
    mutate.mockImplementation((_body: unknown, options: { onSuccess: () => void }) => options.onSuccess());
    const user = setup();
    await fill(user, "old-password", "new-password-1", "new-password-1");
    await user.click(screen.getByRole("button", { name: "Change password" }));
    expect(mutate).toHaveBeenCalledWith({ currentPassword: "old-password", newPassword: "new-password-1" }, expect.anything());
    expect(toast.success).toHaveBeenCalledWith("Password changed. Other devices are signed out.");
    expect((screen.getByLabelText(/Current password/) as HTMLInputElement).value).toBe("");
  });

  it("does not call the API when the two new passwords differ", async () => {
    const user = setup();
    await fill(user, "old-password", "new-password-1", "new-password-2");
    await user.click(screen.getByRole("button", { name: "Change password" }));
    expect(mutate).not.toHaveBeenCalled();
    expect(screen.getByText("The two new passwords do not match.")).toBeTruthy();
  });
});
