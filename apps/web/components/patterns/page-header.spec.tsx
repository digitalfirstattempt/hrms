// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PageHeader } from "./page-header";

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

  it("skips empty slots", () => {
    const { container } = render(<PageHeader title="Lineups" filters={null} period={false} primaryAction={<button type="button">Add</button>} />);
    const row = container.querySelector('[data-slot="page-actions"]')!;
    expect(row.children).toHaveLength(1);
  });
});
