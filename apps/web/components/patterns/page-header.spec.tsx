// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { navForRole, type NavItem, type Role } from "@fa/shared";
import { ShellNavContext } from "@/lib/shell-nav";
import { PageHeader } from "./page-header";

const route = vi.hoisted(() => ({ pathname: "/clients" }));
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname }));

const itemsFor = (role: Role): NavItem[] => navForRole(role).sections.flatMap((s) => s.items);

afterEach(cleanup);

describe("PageHeader", () => {
  it("keeps the old API: title, description and actions, no breadcrumb", () => {
    render(<PageHeader title="Clients" description="Every client." actions={<button type="button">Add client</button>} />);
    expect(screen.getByRole("heading", { level: 1, name: "Clients" })).toBeTruthy();
    expect(screen.getByText("Every client.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add client" })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "breadcrumb" })).toBeNull();
  });

  it("renders no action row when no slot is filled", () => {
    const { container } = render(<PageHeader title="Clients" />);
    expect(container.querySelector('[data-slot="page-actions"]')).toBeNull();
  });

  it("shows Home, linked steps and the page last without a link", () => {
    render(<PageHeader title="Selected" breadcrumb={[{ title: "Candidates", href: "/candidates" }, { title: "Selected", href: "/candidates/selected" }]} />);
    const nav = screen.getByRole("navigation", { name: "breadcrumb" });
    expect(nav.textContent).toContain("Home");
    expect(screen.getByRole("link", { name: "Home" }).getAttribute("href")).toBe("/dashboard");
    expect(screen.getByRole("link", { name: "Candidates" }).getAttribute("href")).toBe("/candidates");
    // The page step is the primitive's `BreadcrumbPage`: current, and no `href` to follow.
    const page = nav.querySelector('[aria-current="page"]')!;
    expect(page.textContent).toBe("Selected");
    expect(page.hasAttribute("href")).toBe(false);
    expect(nav.querySelectorAll("a[href]")).toHaveLength(2);
  });

  it("shows no breadcrumb for an empty list", () => {
    render(<PageHeader title="Selected" breadcrumb={[]} />);
    expect(screen.queryByRole("navigation", { name: "breadcrumb" })).toBeNull();
  });

  it("puts the actions in the fixed order: filters, period, export, actions, primary", () => {
    const { container } = render(
      <PageHeader
        title="Lineups"
        primaryAction={<button type="button">Primary</button>}
        actions={<button type="button">Other</button>}
        exportMenu={<button type="button">Export</button>}
        period={<button type="button">Period</button>}
        filters={<button type="button">Filters</button>}
      />,
    );
    const row = container.querySelector('[data-slot="page-actions"]')!;
    expect([...row.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Filters", "Period", "Export", "Other", "Primary"]);
  });

  it("shows no tab row outside the staff shell", () => {
    route.pathname = "/invoices/drafts";
    render(<PageHeader title="Drafts" />);
    expect(screen.queryByRole("navigation", { name: "Pages of this section" })).toBeNull();
  });

  it("shows the sub-area's tab row under the title on a tab page (R-13)", () => {
    route.pathname = "/invoices/drafts";
    const { container } = render(
      <ShellNavContext value={itemsFor("BOSS")}>
        <PageHeader title="Drafts" primaryAction={<button type="button">Add</button>} />
      </ShellNavContext>,
    );
    const row = screen.getByRole("navigation", { name: "Pages of this section" });
    expect([...row.querySelectorAll("a")].map((a) => a.textContent)).toEqual(["All", "Drafts", "Billing due"]);
    // The row comes after the title and the actions.
    const order = container.querySelector("h1")!.compareDocumentPosition(row);
    expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector('[data-slot="page-actions"]')!.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows no tab row on a page the nav gives none", () => {
    route.pathname = "/clients";
    render(
      <ShellNavContext value={itemsFor("BOSS")}>
        <PageHeader title="Clients" />
      </ShellNavContext>,
    );
    expect(screen.queryByRole("navigation", { name: "Pages of this section" })).toBeNull();
  });

  it("skips empty slots", () => {
    const { container } = render(<PageHeader title="Lineups" filters={null} period={false} primaryAction={<button type="button">Add</button>} />);
    const row = container.querySelector('[data-slot="page-actions"]')!;
    expect(row.children).toHaveLength(1);
  });

  it("cannot be widened by a wide action row: its one column is minmax(0, 1fr) (T-2388)", () => {
    const { container } = render(<PageHeader title="Candidates" actions={<nav aria-label="Views">List Board Requests Not interested Re-engage</nav>} />);
    const header = container.firstElementChild!;
    expect(header.className.split(" ")).toEqual(expect.arrayContaining(["grid", "grid-cols-1"]));
    const row = container.querySelector('[data-slot="page-actions"]')!;
    expect(row.className.split(" ")).toEqual(expect.arrayContaining(["min-w-0", "max-w-full"]));
  });
});
