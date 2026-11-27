// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { navForRole, type NavItem } from "@fa/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
    expect(titles.slice(0, 3)).toEqual(["Invoices", "Invoices: Drafts", "Invoices: Billing due"]);
    expect(titles).toContain("Invoices: Accounting export");
    expect(titles).toContain("Cost sheet: Profitability");
  });

  it("skips only the child that repeats its module's title", () => {
    const titles = paletteEntries(sectionItems("Finance")).map((e) => e.title);
    expect(titles).not.toContain("Invoices: Invoices");
    expect(titles).not.toContain("Cost sheet: Cost sheet");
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
    const entry = paletteEntries(sectionItems("Hiring")).find((e) => e.title === "Lineups: Line-up sheet");
    expect(entry?.item.slug).toBe("interviews?when=LINEUP");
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
    await user.click(await screen.findByText("Lineups: Line-up sheet"));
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
