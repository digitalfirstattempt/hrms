// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { navForRole, type NavItem } from "@fa/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLeaveGuard } from "@/lib/leave-guard";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CommandMenu, paletteEntries, searchButtonLabel } from "./command-menu";

const mocks = vi.hoisted(() => ({ push: vi.fn(), searchEnabled: [] as boolean[] }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/lib/candidate-search", () => ({
  CANDIDATE_SEARCH_MIN_LENGTH: 2,
  useCandidateSearch: (_q: string, enabled: boolean) => {
    mocks.searchEnabled.push(enabled);
    return { data: undefined, isFetching: false };
  },
}));

const sectionItems = (title: string) => navForRole("BOSS").sections.find((s) => s.title === title)?.items ?? [];

beforeEach(() => {
  installDomPolyfills();
  mocks.push.mockReset();
  mocks.searchEnabled = [];
});
afterEach(cleanup);

describe("paletteEntries", () => {
  it("lists each child as its own entry after its module, titled '<Module>: <Child>'", () => {
    const titles = paletteEntries(sectionItems("Finance")).map((e) => e.title);
    expect(titles.slice(0, 4)).toEqual(["Invoices", "Invoices: All", "Invoices: Drafts", "Invoices: Billing due"]);
    expect(titles).toContain("Invoices: Accounting export");
    expect(titles).toContain("Invoices: Collections");
    expect(titles).toContain("Payroll: Profitability");
    expect(titles).toContain("Payroll: Cost sheet");
  });

  it("keeps every tab page findable, titled '<Sub-area>: <Tab>' after its sub-area (R-13)", () => {
    const titles = paletteEntries(sectionItems("Finance")).map((e) => e.title);
    expect(titles).toEqual(expect.arrayContaining([
      "Invoices: Drafts", "Invoices: Billing due",
      "Collections: Receivables aging", "Collections: Disputes", "Collections: Write-offs",
      "Notes & deposits: Credit & debit notes", "Notes & deposits: Deposits",
      "Staffing: One client", "Staffing: All clients",
    ]));
    expect(titles.indexOf("Collections: Receivables aging")).toBe(titles.indexOf("Invoices: Collections") + 1);
    expect(new Set(titles).size).toBe(titles.length);
    const entries = paletteEntries(sectionItems("Finance"));
    expect(entries.find((e) => e.title === "Collections: Receivables aging")?.item.slug).toBe("invoices/receivables-aging");
    expect(entries.find((e) => e.title === "Staffing: All clients")?.item.slug).toBe("invoices/staffing/bulk");
    expect(entries.find((e) => e.title === "Notes & deposits: Credit & debit notes")?.item.slug).toBe("invoices/notes");
  });

  it("skips the tab that repeats its sub-area's title", () => {
    const titles = paletteEntries(sectionItems("Finance")).map((e) => e.title);
    expect(titles).not.toContain("Collections: Collections");
  });

  it("lists only the tabs the role may open", () => {
    const manager = paletteEntries(navForRole("MANAGER").sections.find((s) => s.title === "Finance")?.items ?? []).map((e) => e.title);
    expect(manager).toContain("Collections: Receivables aging");
    expect(manager.some((t) => t.startsWith("Staffing"))).toBe(false);
    expect(manager).toEqual(expect.arrayContaining(["Cost sheet", "Cost sheet: Profitability", "Cost sheet: Funding"]));
    expect(manager).not.toContain("Cost sheet: Cost sheet");
  });

  it("lists the tabs of an entry that has no children", () => {
    const tab = (slug: string, title: string): NavItem => ({ slug, title, icon: "FileText", purpose: "Test." });
    const item: NavItem = { ...tab("area", "Area"), tabs: [tab("area", "All"), tab("area/two", "Two")] };
    expect(paletteEntries([item]).map((e) => [e.title, e.item.slug])).toEqual([["Area", "area"], ["Area: All", "area"], ["Area: Two", "area/two"]]);
  });

  it("lists the pages that moved in T-2393 under their new module", () => {
    const titles = paletteEntries([...sectionItems("Hiring"), ...sectionItems("People")]).map((e) => e.title);
    expect(titles).toEqual(expect.arrayContaining(["Lineups: Selected", "Lineups: Joinings", "Attendance: Timesheets", "Performance: Incentives"]));
  });

  it("skips only the child that repeats its module's title", () => {
    const titles = paletteEntries(sectionItems("Finance")).map((e) => e.title);
    expect(titles).not.toContain("Invoices: Invoices");
    expect(titles).not.toContain("Payroll: Payroll");
  });

  it("keeps a first child whose title differs from its module, though it shares the slug", () => {
    const entries = paletteEntries([...sectionItems("Business"), ...sectionItems("Hiring")]);
    const titles = entries.map((e) => e.title);
    expect(titles).toEqual(expect.arrayContaining(["Lineups: Interviews", "Clients: All clients", "Vendors: All vendors", "Sourcing: Leads"]));
    expect(entries.find((e) => e.title === "Lineups: Interviews")?.item.slug).toBe("interviews");
    expect(new Set(titles).size).toBe(titles.length);
  });

  it("keeps entries without children as they are", () => {
    const item: NavItem = { slug: "dashboard", title: "Dashboard", icon: "LayoutDashboard", purpose: "Test." };
    expect(paletteEntries([item])).toEqual([{ item, title: "Dashboard" }]);
    expect(paletteEntries([])).toEqual([]);
  });

  it("keeps a query child's slug for its link", () => {
    const entry = paletteEntries(sectionItems("Hiring")).find((e) => e.title === "Lineups: Day sheet");
    expect(entry?.item.slug).toBe("interviews?when=LINEUP");
  });

  it("lists the Lineups page (T-2471), a child with the module's title but its own page", () => {
    const entry = paletteEntries(sectionItems("Hiring")).find((e) => e.item.slug === "lineups");
    expect(entry?.title).toBe("Lineups: Lineups");
  });
});

describe("searchButtonLabel", () => {
  it("names what it searches for a role that searches candidates", () => {
    expect(searchButtonLabel(true)).toBe("Search candidates, jobs, clients or jump to…");
  });

  it("names only modules for a role that cannot search candidates", () => {
    expect(searchButtonLabel(false)).toBe("Search modules or jump to…");
  });
});

describe("CommandMenu", () => {
  it("shows what the topbar search finds on its button (PT-2)", () => {
    render(<CommandMenu sections={navForRole("RECRUITER").sections} />);
    expect(screen.getByRole("button", { name: "Search" }).textContent).toContain("Search candidates, jobs, clients or jump to…");
  });

  it("shows the modules-only words for Accounts, who cannot open Candidates", () => {
    render(<CommandMenu sections={navForRole("ACCOUNTS").sections} />);
    expect(screen.getByRole("button", { name: "Search" }).textContent).toContain("Search modules or jump to…");
  });

  it("lists 'Invoices: Drafts' and goes to its page", async () => {
    const user = userEvent.setup();
    render(<CommandMenu sections={navForRole("BOSS").sections} />);
    await user.click(screen.getByRole("button", { name: "Search" }));
    await user.click(await screen.findByText("Invoices: Drafts"));
    expect(mocks.push).toHaveBeenCalledWith("/invoices/drafts");
  });

  it("hands the jump to a dirty full-page form, which asks first, instead of navigating (T-2395)", async () => {
    function DirtyForm() {
      const guard = useLeaveGuard(true);
      return <p>{guard.dialog.open ? "asking to discard" : "editing"}</p>;
    }
    const user = userEvent.setup();
    render(
      <>
        <DirtyForm />
        <CommandMenu sections={navForRole("BOSS").sections} />
      </>,
    );
    await user.click(screen.getByRole("button", { name: "Search" }));
    await user.click(await screen.findByText("Invoices: Drafts"));
    expect(mocks.push).not.toHaveBeenCalled();
    expect(screen.getByText("asking to discard")).toBeTruthy();
  });

  it("finds the interviews page by typing 'Interviews'", async () => {
    const user = userEvent.setup();
    render(<CommandMenu sections={navForRole("RECRUITER").sections} />);
    await user.click(screen.getByRole("button", { name: "Search" }));
    await user.type(screen.getByRole("combobox"), "Interviews");
    await user.click(await screen.findByText("Lineups: Interviews"));
    expect(mocks.push).toHaveBeenCalledWith("/interviews");
  });

  it("goes to the line-up sheet with its query", async () => {
    const user = userEvent.setup();
    render(<CommandMenu sections={navForRole("RECRUITER").sections} />);
    await user.click(screen.getByRole("button", { name: "Search" }));
    await user.click(await screen.findByText("Lineups: Day sheet"));
    expect(mocks.push).toHaveBeenCalledWith("/interviews?when=LINEUP");
  });

  it("still searches candidates only for roles with Candidates", async () => {
    const user = userEvent.setup();
    render(<CommandMenu sections={navForRole("ACCOUNTS").sections} />);
    await user.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByText("Dashboard");
    expect(mocks.searchEnabled.every((e) => e === false)).toBe(true);
    cleanup();
    mocks.searchEnabled = [];
    render(<CommandMenu sections={navForRole("RECRUITER").sections} />);
    await user.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByText("Dashboard");
    expect(mocks.searchEnabled.at(-1)).toBe(true);
  });
});
