// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VENDOR_PORTAL_LINKS } from "@/lib/vendor-portal-links";
import { TooltipProvider } from "@/components/ui/tooltip";
import { VendorShell } from "./vendor-shell";

const renderShell = () => render(<TooltipProvider><VendorShell defaultOpen><p>page</p></VendorShell></TooltipProvider>);

const mocks = vi.hoisted(() => ({ isMain: true, pathname: "/vendor" }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/lib/vendor-session", () => ({
  useCurrentVendor: () => ({ agencyName: "Kumar Staffing", name: "Deepa Agency", contactName: "Deepa", email: "deepa@agency.example", isMain: mocks.isMain }),
  useVendorLogout: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/components/shell/change-vendor-password-dialog", () => ({ ChangeVendorPasswordDialog: () => null }));
vi.mock("@/components/shell/theme-toggle", () => ({ ThemeToggle: () => <button type="button">Theme</button> }));

beforeEach(() => {
  mocks.isMain = true;
  mocks.pathname = "/vendor";
});
afterEach(cleanup);

/** The portal links the sidebar renders, by href (the logo links home too, so only the menu's links). */
function menuHrefs() {
  const nav = document.querySelector('[data-sidebar="content"]');
  if (!(nav instanceof HTMLElement)) throw new Error("no sidebar content");
  return within(nav).getAllByRole("link").map((link) => link.getAttribute("href"));
}

describe("VendorShell sidebar (T-2372)", () => {
  it("gives the main login every portal page, in list order", () => {
    renderShell();
    expect(menuHrefs()).toEqual(VENDOR_PORTAL_LINKS.map((link) => link.href));
    expect(screen.getByText("page")).toBeTruthy();
  });

  it("gives a recruiter seat only the dashboard, jobs, submit, its submissions and its lineups", () => {
    mocks.isMain = false;
    renderShell();
    expect(menuHrefs()).toEqual(["/vendor", "/vendor/jobs", "/vendor/submit", "/vendor/submissions", "/vendor/lineups"]);
  });

  it("marks the current page and names it in the top bar", () => {
    mocks.pathname = "/vendor/payouts";
    renderShell();
    const nav = document.querySelector('[data-sidebar="content"]') as HTMLElement;
    const active = within(nav).getByRole("link", { name: "Payouts" });
    expect(active.getAttribute("data-active")).toBe("true");
    expect(within(nav).getByRole("link", { name: "Dashboard" }).getAttribute("data-active")).not.toBe("true");
    expect(document.querySelector("header")?.textContent).toContain("Payouts");
  });

  it("names the portal when the path is no portal page", () => {
    mocks.pathname = "/vendor/unknown";
    renderShell();
    expect(document.querySelector("header")?.textContent).toContain("Vendor portal");
  });

  it("keeps the account menu and the theme toggle", () => {
    renderShell();
    expect(screen.getByText("Account menu")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Theme" })).toBeTruthy();
  });
});
