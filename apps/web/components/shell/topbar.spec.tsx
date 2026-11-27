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
    expect(crumbs("RECRUITER", "/interviews", "when=LINEUP")).toEqual([{ title: "Lineups", href: "/interviews" }, { title: "Line-up sheet" }]);
    expect(crumbs("BOSS", "/clients/renewals")).toEqual([{ title: "Clients", href: "/clients" }, { title: "Renewals" }]);
  });

  it("gives the module alone on its first page, whatever the first child is called", () => {
    expect(crumbs("RECRUITER", "/interviews")).toEqual([{ title: "Lineups" }]);
    expect(crumbs("BOSS", "/clients")).toEqual([{ title: "Clients" }]);
    expect(crumbs("BOSS", "/vendors")).toEqual([{ title: "Vendors" }]);
  });

  it("gives one crumb when the child repeats its module's title", () => {
    expect(crumbs("BOSS", "/invoices")).toEqual([{ title: "Invoices" }]);
    expect(crumbs("BOSS", "/cost-sheet")).toEqual([{ title: "Cost sheet" }]);
  });

  it("gives one crumb on a page without children, including a promoted child", () => {
    expect(crumbs("BOSS", "/dashboard")).toEqual([{ title: "Dashboard" }]);
    expect(crumbs("RECRUITER", "/clients/prospects")).toEqual([{ title: "Client leads" }]);
    expect(crumbs("BOSS", "/settings")).toEqual([{ title: "Settings" }]);
  });

  it("falls back to the slug's item, the design page, or nothing", () => {
    expect(crumbs("RECRUITER", "/payroll")).toEqual([{ title: "Payroll" }]);
    expect(crumbs("BOSS", "/design")).toEqual([{ title: "Design system" }]);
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

  it("shows 'Lineups › Line-up sheet' on the line-up sheet", () => {
    show("TL", "/interviews", "when=LINEUP");
    expect(screen.getByRole("link", { name: "Lineups" }).getAttribute("href")).toBe("/interviews");
    expect(screen.getByText("Line-up sheet")).toBeTruthy();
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
