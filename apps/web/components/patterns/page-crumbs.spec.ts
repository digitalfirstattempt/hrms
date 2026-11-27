import { describe, expect, it } from "vitest";
import { pageCrumbs } from "./page-crumbs";

describe("pageCrumbs", () => {
  it("puts the module before a page whose slug sits under it, the page last and unlinked", () => {
    expect(pageCrumbs("/candidates/applications")).toEqual([{ title: "Candidates", href: "/candidates" }, { title: "Applications" }]);
    expect(pageCrumbs("/candidates/partner-applications")).toEqual([{ title: "Candidates", href: "/candidates" }, { title: "Partner applications" }]);
  });

  it("puts each page that moved in T-2393 under its new module", () => {
    expect(pageCrumbs("/candidates/selected")).toEqual([{ title: "Lineups", href: "/interviews" }, { title: "Selected" }]);
    expect(pageCrumbs("/joinings")).toEqual([{ title: "Lineups", href: "/interviews" }, { title: "Joinings" }]);
    expect(pageCrumbs("/timesheets")).toEqual([{ title: "Attendance", href: "/attendance" }, { title: "Timesheets" }]);
    expect(pageCrumbs("/my-performance")).toEqual([{ title: "Performance", href: "/performance" }, { title: "My performance" }]);
    expect(pageCrumbs("/incentives")).toEqual([{ title: "Performance", href: "/performance" }, { title: "Incentives" }]);
    expect(pageCrumbs("/cost-sheet")).toEqual([{ title: "Payroll", href: "/payroll" }, { title: "Cost sheet" }]);
    expect(pageCrumbs("/cost-sheet/profitability")).toEqual([{ title: "Payroll", href: "/payroll" }, { title: "Profitability" }]);
    expect(pageCrumbs("/cost-sheet/funding")).toEqual([{ title: "Payroll", href: "/payroll" }, { title: "Funding" }]);
    expect(pageCrumbs("/my-payslips")).toEqual([{ title: "My payslips" }]);
  });

  it("follows the role's own tree for a moved page", () => {
    expect(pageCrumbs("/joinings", { role: "ACCOUNTS" })).toEqual([{ title: "Joinings" }]);
    expect(pageCrumbs("/incentives", { role: "ACCOUNTS" })).toEqual([{ title: "Incentives" }]);
    expect(pageCrumbs("/incentives", { role: "RECRUITER" })).toEqual([{ title: "Targets & rewards", href: "/performance" }, { title: "My incentives" }]);
    expect(pageCrumbs("/cost-sheet", { role: "MANAGER" })).toEqual([{ title: "Cost sheet" }]);
    expect(pageCrumbs("/cost-sheet/funding", { role: "MANAGER" })).toEqual([{ title: "Cost sheet", href: "/cost-sheet" }, { title: "Funding" }]);
    expect(pageCrumbs("/candidates/selected", { role: "RECRUITER" })).toEqual([{ title: "Lineups", href: "/interviews" }, { title: "Selected" }]);
  });

  it("adds the tab on a tab page: three steps under a sub-area, two under the module's first page (R-13)", () => {
    expect(pageCrumbs("/invoices/receivables-aging")).toEqual([
      { title: "Invoices", href: "/invoices" }, { title: "Collections", href: "/invoices/collections" }, { title: "Receivables aging" },
    ]);
    expect(pageCrumbs("/invoices/disputes").map((c) => c.title)).toEqual(["Invoices", "Collections", "Disputes"]);
    expect(pageCrumbs("/invoices/write-offs").map((c) => c.title)).toEqual(["Invoices", "Collections", "Write-offs"]);
    expect(pageCrumbs("/invoices/deposits")).toEqual([
      { title: "Invoices", href: "/invoices" }, { title: "Notes & deposits", href: "/invoices/notes" }, { title: "Deposits" },
    ]);
    expect(pageCrumbs("/invoices/staffing/bulk").map((c) => c.title)).toEqual(["Invoices", "Staffing", "All clients"]);
    expect(pageCrumbs("/invoices/drafts")).toEqual([{ title: "Invoices", href: "/invoices" }, { title: "Drafts" }]);
    expect(pageCrumbs("/invoices/billing-due")).toEqual([{ title: "Invoices", href: "/invoices" }, { title: "Billing due" }]);
  });

  it("leaves the first tab out and keeps the sub-area", () => {
    expect(pageCrumbs("/invoices")).toEqual([{ title: "Invoices" }]);
    expect(pageCrumbs("/invoices/collections")).toEqual([{ title: "Invoices", href: "/invoices" }, { title: "Collections" }]);
    expect(pageCrumbs("/invoices/notes")).toEqual([{ title: "Invoices", href: "/invoices" }, { title: "Notes & deposits" }]);
    expect(pageCrumbs("/invoices/staffing")).toEqual([{ title: "Invoices", href: "/invoices" }, { title: "Staffing" }]);
  });

  it("gives a Manager no Staffing step: the role has no such sub-area", () => {
    expect(pageCrumbs("/invoices/staffing/bulk", { role: "MANAGER" })).toEqual([{ title: "Invoices" }]);
  });

  it("links the tab when a detail page follows it", () => {
    expect(pageCrumbs("/invoices/receivables-aging", { page: "Deepa" })).toEqual([
      { title: "Invoices", href: "/invoices" },
      { title: "Collections", href: "/invoices/collections" },
      { title: "Receivables aging", href: "/invoices/receivables-aging" },
      { title: "Deepa" },
    ]);
  });

  it("gives just the module on a module page", () => {
    expect(pageCrumbs("/candidates")).toEqual([{ title: "Candidates" }]);
  });

  it("follows a query child only with its query", () => {
    expect(pageCrumbs("/interviews", { search: new URLSearchParams("when=LINEUP") })).toEqual([
      { title: "Lineups", href: "/interviews" },
      { title: "Line-up sheet" },
    ]);
    // The module's first page reads as the module alone.
    expect(pageCrumbs("/interviews")).toEqual([{ title: "Lineups" }]);
  });

  it("links every step but the last and adds a detail page title", () => {
    expect(pageCrumbs("/candidates/selected", { page: "Deepa" })).toEqual([
      { title: "Lineups", href: "/interviews" },
      { title: "Selected", href: "/candidates/selected" },
      { title: "Deepa" },
    ]);
  });

  it("uses the titles the role sees", () => {
    expect(pageCrumbs("/leads", { role: "TL" })[0]?.title).toBe("Leads & data log");
    expect(pageCrumbs("/leads")[0]?.title).toBe("Sourcing");
  });

  it("finds the footer's Settings", () => {
    expect(pageCrumbs("/settings")).toEqual([{ title: "Settings" }]);
  });

  it("is empty for a path outside the nav, or only the page title", () => {
    expect(pageCrumbs("/nowhere")).toEqual([]);
    expect(pageCrumbs("/nowhere", { page: "Deepa" })).toEqual([{ title: "Deepa" }]);
  });
});
