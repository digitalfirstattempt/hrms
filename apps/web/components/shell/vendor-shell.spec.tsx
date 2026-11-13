// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { VendorShell } from "./vendor-shell";

installDomPolyfills();

const mocks = vi.hoisted(() => ({ logout: vi.fn(), pending: false }));
vi.mock("@/lib/vendor-session", () => ({
  useCurrentVendor: () => ({ name: "Deepa Staffing", contactName: "Deepa", email: "deepa@example.com" }),
  useVendorLogout: () => ({ mutate: mocks.logout, isPending: mocks.pending }),
}));
vi.mock("@/components/shell/theme-toggle", () => ({ ThemeToggle: () => <button type="button">Theme</button> }));
vi.mock("@/components/shell/change-vendor-password-dialog", () => ({
  ChangeVendorPasswordDialog: ({ open }: { open: boolean }) => (open ? <div>Password dialog open</div> : null),
}));

beforeEach(() => {
  mocks.logout.mockReset();
  mocks.pending = false;
});
afterEach(cleanup);

describe("VendorShell", () => {
  it("shows the portal frame around the page, with no staff navigation", () => {
    render(<VendorShell>Portal page</VendorShell>);
    expect(screen.getByText("Portal page")).toBeTruthy();
    expect(screen.getByText("Submit candidates and follow where they are.")).toBeTruthy();
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("lists the vendor in the account menu and signs out", async () => {
    render(<VendorShell>Page</VendorShell>);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Account menu/ }));
    expect(await screen.findByText("deepa@example.com")).toBeTruthy();
    await user.click(screen.getByRole("menuitem", { name: /Sign out/ }));
    expect(mocks.logout).toHaveBeenCalled();
  });

  it("opens the change password dialog from the menu", async () => {
    render(<VendorShell>Page</VendorShell>);
    const user = userEvent.setup();
    expect(screen.queryByText("Password dialog open")).toBeNull();
    await user.click(screen.getByRole("button", { name: /Account menu/ }));
    await user.click(await screen.findByRole("menuitem", { name: /Change password/ }));
    expect(await screen.findByText("Password dialog open")).toBeTruthy();
  });

  it("disables Sign out while it runs", async () => {
    mocks.pending = true;
    render(<VendorShell>Page</VendorShell>);
    await userEvent.setup().click(screen.getByRole("button", { name: /Account menu/ }));
    const item = await screen.findByRole("menuitem", { name: /Sign out/ });
    expect(item.getAttribute("aria-disabled")).toBe("true");
  });
});
