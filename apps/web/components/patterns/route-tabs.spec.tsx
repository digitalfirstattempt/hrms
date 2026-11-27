// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { navForRole, type NavItem, type Role } from "@fa/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ShellNavContext } from "@/lib/shell-nav";
import { pruneNav } from "@/components/shell/app-shell";
import { RouteTabs } from "./route-tabs";

const route = vi.hoisted(() => ({ pathname: "/invoices" }));
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname }));
// app-shell.tsx pulls in the whole shell; only its pure `pruneNav` is used here.
vi.mock("@/components/shell/agency-access-gate", () => ({ AgencyAccessGate: () => null }));
vi.mock("@/components/shell/attendance-autopilot", () => ({ AttendanceAutopilot: () => null }));
vi.mock("@/components/shell/app-sidebar", () => ({ AppSidebar: () => null }));
vi.mock("@/components/shell/staff-reminder-popup", () => ({ StaffReminderPopup: () => null }));
vi.mock("@/components/shell/topbar", () => ({ Topbar: () => null }));
vi.mock("@/lib/my-payslips", () => ({ useMyPayslipsOpen: () => ({ data: undefined }) }));
vi.mock("@/lib/permissions", () => ({ useCanCheck: () => () => true }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: "BOSS" }) }));

const itemsFor = (role: Role): NavItem[] => {
  const nav = navForRole(role);
  return [...nav.sections.flatMap((s) => s.items), ...nav.footer];
};

function show(pathname: string, items: NavItem[] | null) {
  route.pathname = pathname;
  return render(
    <ShellNavContext value={items}>
      <RouteTabs />
    </ShellNavContext>,
  );
}

const row = () => screen.queryByRole("navigation", { name: "Pages of this section" });
const tabs = () => within(row()!).getAllByRole("link");
const titles = () => tabs().map((a) => a.textContent);
const current = () => tabs().filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.textContent);

beforeEach(installDomPolyfills);
afterEach(cleanup);

describe("RouteTabs", () => {
  it("draws the tabs of the sub-area as links to their routes", () => {
    show("/invoices", itemsFor("BOSS"));
    expect(titles()).toEqual(["All", "Drafts", "Billing due"]);
    expect(tabs().map((a) => a.getAttribute("href"))).toEqual(["/invoices", "/invoices/drafts", "/invoices/billing-due"]);
  });

  it("marks only the open tab with aria-current and the underline", () => {
    show("/invoices/drafts", itemsFor("BOSS"));
    expect(current()).toEqual(["Drafts"]);
    const [all, drafts] = tabs();
    expect(drafts!.className).toContain("border-primary");
    expect(all!.className).not.toContain("border-primary");
  });

  it.each([
    ["/invoices/billing-due", ["All", "Drafts", "Billing due"], "Billing due"],
    ["/invoices/collections", ["Collections", "Receivables aging", "Disputes", "Write-offs"], "Collections"],
    ["/invoices/receivables-aging", ["Collections", "Receivables aging", "Disputes", "Write-offs"], "Receivables aging"],
    ["/invoices/disputes", ["Collections", "Receivables aging", "Disputes", "Write-offs"], "Disputes"],
    ["/invoices/write-offs", ["Collections", "Receivables aging", "Disputes", "Write-offs"], "Write-offs"],
    ["/invoices/notes", ["Credit & debit notes", "Deposits"], "Credit & debit notes"],
    ["/invoices/deposits", ["Credit & debit notes", "Deposits"], "Deposits"],
    ["/invoices/staffing", ["One client", "All clients"], "One client"],
    ["/invoices/staffing/bulk", ["One client", "All clients"], "All clients"],
  ])("shows the row of %s", (pathname, expected, open) => {
    show(pathname, itemsFor("BOSS"));
    expect(titles()).toEqual(expected);
    expect(current()).toEqual([open]);
  });

  it("renders nothing on a page without tabs", () => {
    for (const pathname of ["/invoices/accounting-export", "/dashboard", "/joinings", "/cost-sheet", "/nowhere", "/"]) {
      show(pathname, itemsFor("BOSS"));
      expect(row()).toBeNull();
      cleanup();
    }
  });

  it("renders nothing below a tab page that is not a tab itself", () => {
    show("/invoices/drafts/abc", itemsFor("BOSS"));
    expect(row()).toBeNull();
  });

  it("renders nothing outside the staff shell or with an empty nav", () => {
    show("/invoices", null);
    expect(row()).toBeNull();
    cleanup();
    show("/invoices", []);
    expect(row()).toBeNull();
  });

  it("gives each role only the rows of the sub-areas it may open", () => {
    show("/invoices/staffing/bulk", itemsFor("ACCOUNTS"));
    expect(titles()).toEqual(["One client", "All clients"]);
    cleanup();
    // A Manager writes no invoices: no Staffing sub-area, so no row on its pages.
    show("/invoices/staffing/bulk", itemsFor("MANAGER"));
    expect(row()).toBeNull();
    cleanup();
    show("/invoices/drafts", itemsFor("MANAGER"));
    expect(titles()).toEqual(["All", "Drafts", "Billing due"]);
    cleanup();
    for (const role of ["TL", "RECRUITER"] as const) {
      show("/invoices/drafts", itemsFor(role));
      expect(row()).toBeNull();
      cleanup();
    }
  });

  it("leaves out a tab the shell pruned, and the whole row when one tab is left", () => {
    const nav = { sections: navForRole("BOSS").sections, footer: [] };
    const without = (...slugs: string[]) => pruneNav(nav, (i) => !slugs.includes(i.slug)).sections.flatMap((s) => s.items);
    show("/invoices/collections", without("invoices/disputes"));
    expect(titles()).toEqual(["Collections", "Receivables aging", "Write-offs"]);
    cleanup();
    show("/invoices/notes", without("invoices/deposits"));
    expect(row()).toBeNull();
  });

  it("moves focus between the tabs with the arrow keys, Home and End", async () => {
    const user = userEvent.setup();
    show("/invoices/collections", itemsFor("BOSS"));
    const [first, second, , last] = tabs();
    first!.focus();
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(second);
    await user.keyboard("{End}");
    expect(document.activeElement).toBe(last);
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(first);
    await user.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(last);
    await user.keyboard("{Home}");
    expect(document.activeElement).toBe(first);
  });
});
