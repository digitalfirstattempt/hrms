// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { navForRole, type Role } from "@fa/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { installDomPolyfills } from "@/lib/testing/dom";
import { crumbsFor, Topbar } from "./topbar";

const mocks = vi.hoisted(() => ({ pathname: "/dashboard", search: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock("./command-menu", () => ({ CommandMenu: () => null }));
vi.mock("./notification-bell", () => ({ NotificationBell: () => null }));
vi.mock("./theme-toggle", () => ({ ThemeToggle: () => null }));

const itemsFor = (role: Role) => {
  const nav = navForRole(role);
  return [...nav.sections.flatMap((s) => s.items), ...nav.footer];
};
const crumbs = (role: Role, pathname: string, search = "") => crumbsFor(itemsFor(role), pathname, new URLSearchParams(search));

beforeEach(() => {
  installDomPolyfills();
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
});
afterEach(cleanup);

describe("crumbsFor", () => {
  it("names the module and the child on a child page, linking the module to its first page", () => {
    expect(crumbs("BOSS", "/invoices/drafts")).toEqual([{ title: "Invoices", href: "/invoices" }, { title: "Drafts" }]);
    expect(crumbs("RECRUITER", "/interviews", "when=LINEUP")).toEqual([{ title: "Lineups", href: "/interviews" }, { title: "Day sheet" }]);
    expect(crumbs("BOSS", "/clients/renewals")).toEqual([{ title: "Clients", href: "/clients" }, { title: "Renewals" }]);
  });

  it("gives the module alone on its first page, whatever the first child is called", () => {
    expect(crumbs("RECRUITER", "/interviews")).toEqual([{ title: "Lineups" }]);
    expect(crumbs("BOSS", "/clients")).toEqual([{ title: "Clients" }]);
    expect(crumbs("BOSS", "/vendors")).toEqual([{ title: "Vendors" }]);
  });

  it("gives one crumb when the child repeats its module's title", () => {
    expect(crumbs("BOSS", "/invoices")).toEqual([{ title: "Invoices" }]);
    expect(crumbs("BOSS", "/payroll")).toEqual([{ title: "Payroll" }]);
    expect(crumbs("BOSS", "/attendance")).toEqual([{ title: "Attendance" }]);
    expect(crumbs("MANAGER", "/cost-sheet")).toEqual([{ title: "Cost sheet" }]);
    expect(crumbs("RECRUITER", "/performance")).toEqual([{ title: "Targets & rewards" }]);
  });

  it("adds the tab on a tab page, each step before it linked (R-13)", () => {
    expect(crumbs("BOSS", "/invoices/receivables-aging")).toEqual([
      { title: "Invoices", href: "/invoices" }, { title: "Collections", href: "/invoices/collections" }, { title: "Receivables aging" },
    ]);
    expect(crumbs("BOSS", "/invoices/disputes").map((c) => c.title)).toEqual(["Invoices", "Collections", "Disputes"]);
    expect(crumbs("BOSS", "/invoices/write-offs").map((c) => c.title)).toEqual(["Invoices", "Collections", "Write-offs"]);
    expect(crumbs("ACCOUNTS", "/invoices/deposits")).toEqual([
      { title: "Invoices", href: "/invoices" }, { title: "Notes & deposits", href: "/invoices/notes" }, { title: "Deposits" },
    ]);
    expect(crumbs("ACCOUNTS", "/invoices/staffing/bulk")).toEqual([
      { title: "Invoices", href: "/invoices" }, { title: "Staffing", href: "/invoices/staffing" }, { title: "All clients" },
    ]);
    // The tabs of the module's first page hang off the module itself.
    expect(crumbs("MANAGER", "/invoices/billing-due")).toEqual([{ title: "Invoices", href: "/invoices" }, { title: "Billing due" }]);
  });

  it("leaves the first tab out: it is its sub-area's own page", () => {
    expect(crumbs("BOSS", "/invoices/collections")).toEqual([{ title: "Invoices", href: "/invoices" }, { title: "Collections" }]);
    expect(crumbs("BOSS", "/invoices/notes")).toEqual([{ title: "Invoices", href: "/invoices" }, { title: "Notes & deposits" }]);
    expect(crumbs("BOSS", "/invoices/staffing")).toEqual([{ title: "Invoices", href: "/invoices" }, { title: "Staffing" }]);
  });

  it("puts each page that moved in T-2393 under its new module", () => {
    expect(crumbs("TL", "/candidates/selected")).toEqual([{ title: "Lineups", href: "/interviews" }, { title: "Selected" }]);
    // The Lineups page shares the module title, so one crumb names it (T-2471).
    expect(crumbs("RECRUITER", "/lineups")).toEqual([{ title: "Lineups" }]);
    expect(crumbs("TL", "/joinings")).toEqual([{ title: "Lineups", href: "/interviews" }, { title: "Joinings" }]);
    expect(crumbs("BOSS", "/timesheets")).toEqual([{ title: "Attendance", href: "/attendance" }, { title: "Timesheets" }]);
    expect(crumbs("MANAGER", "/my-performance")).toEqual([{ title: "Performance", href: "/performance" }, { title: "My performance" }]);
    expect(crumbs("TL", "/incentives")).toEqual([{ title: "Performance", href: "/performance" }, { title: "Team incentives" }]);
    expect(crumbs("BOSS", "/cost-sheet")).toEqual([{ title: "Payroll", href: "/payroll" }, { title: "Cost sheet" }]);
    expect(crumbs("ACCOUNTS", "/cost-sheet/funding")).toEqual([{ title: "Payroll", href: "/payroll" }, { title: "Funding" }]);
    expect(crumbs("MANAGER", "/cost-sheet/funding")).toEqual([{ title: "Cost sheet", href: "/cost-sheet" }, { title: "Funding" }]);
    expect(crumbs("RECRUITER", "/my-payslips")).toEqual([{ title: "My payslips" }]);
  });

  it("gives one crumb for a moved page a role has as its own entry", () => {
    expect(crumbs("ACCOUNTS", "/joinings")).toEqual([{ title: "Joinings" }]);
    expect(crumbs("ACCOUNTS", "/incentives")).toEqual([{ title: "Incentives" }]);
  });

  it("gives one crumb on a page without children, including a promoted child", () => {
    expect(crumbs("BOSS", "/dashboard")).toEqual([{ title: "Dashboard" }]);
    expect(crumbs("RECRUITER", "/clients/prospects")).toEqual([{ title: "Client leads" }]);
    expect(crumbs("BOSS", "/settings")).toEqual([{ title: "Settings" }]);
  });

  it("falls back to the slug's item, an off-nav page (design, notifications), or nothing", () => {
    expect(crumbs("RECRUITER", "/payroll")).toEqual([{ title: "Payroll" }]);
    expect(crumbs("BOSS", "/design")).toEqual([{ title: "Design system" }]);
    expect(crumbs("RECRUITER", "/notifications")).toEqual([{ title: "Notifications" }]);
    expect(crumbs("BOSS", "/nowhere")).toEqual([{ title: "" }]);
    expect(crumbs("BOSS", "/")).toEqual([{ title: "" }]);
  });
});

describe("Topbar", () => {
  function show(role: Role, pathname: string, search = "") {
    mocks.pathname = pathname;
    mocks.search = search;
    const nav = navForRole(role);
    render(
      <TooltipProvider>
        <SidebarProvider>
          <Topbar sections={nav.sections} footer={nav.footer} />
        </SidebarProvider>
      </TooltipProvider>,
    );
  }

  it("shows 'Invoices › Drafts' with the module crumb linking to /invoices", () => {
    show("BOSS", "/invoices/drafts");
    expect(screen.getByRole("link", { name: "Invoices" }).getAttribute("href")).toBe("/invoices");
    expect(screen.getByText("Drafts").getAttribute("aria-current")).toBe("page");
  });

  it("shows 'Invoices › Collections › Receivables aging' with both steps linked", () => {
    show("BOSS", "/invoices/receivables-aging");
    expect(screen.getByRole("link", { name: "Invoices" }).getAttribute("href")).toBe("/invoices");
    expect(screen.getByRole("link", { name: "Collections" }).getAttribute("href")).toBe("/invoices/collections");
    expect(screen.getByText("Receivables aging").getAttribute("aria-current")).toBe("page");
  });

  it("shows 'Lineups › Day sheet' on the day sheet", () => {
    show("TL", "/interviews", "when=LINEUP");
    expect(screen.getByRole("link", { name: "Lineups" }).getAttribute("href")).toBe("/interviews");
    expect(screen.getByText("Day sheet")).toBeTruthy();
  });

  it("keeps each separator a sibling of the crumbs, never an <li> inside an <li>", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    show("BOSS", "/invoices/drafts");
    const list = document.querySelector("ol");
    expect(Array.from(list?.children ?? []).map((li) => li.getAttribute("data-slot"))).toEqual([
      "breadcrumb-item", "breadcrumb-separator", "breadcrumb-item",
    ]);
    expect(document.querySelectorAll("li li")).toHaveLength(0);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it("shows one crumb and no link on the dashboard", () => {
    show("BOSS", "/dashboard");
    expect(screen.getByText("Dashboard").getAttribute("aria-current")).toBe("page");
    expect(document.querySelectorAll("a")).toHaveLength(0);
  });
});
