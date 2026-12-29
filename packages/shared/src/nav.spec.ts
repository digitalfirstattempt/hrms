import { describe, expect, it } from "vitest";
import {
  ALL_NAV_ITEMS, canAccess, DEFAULT_OPEN_SECTIONS, findNavItem, NAV, NAV_FOOTER, navForRole, navHref, navTabs, navTrail, sectionOpenByDefault, type NavItem,
} from "./nav.js";
import { defaultPermission } from "./permissions.js";
import { ROLES, type Role } from "./roles.js";

/** An entry as `slug`, or `slug[child child …]` when it has children. */
const entry = (i: NavItem) => (i.children ? `${i.slug}[${i.children.map((c) => c.slug).join(" ")}]` : i.slug);
const entriesFor = (role: Role) => navForRole(role).sections.flatMap((s) => s.items.map(entry));
const itemsFor = (role: Role) => navForRole(role).sections.flatMap((s) => s.items);
const params = (query = "") => new URLSearchParams(query);

/**
 * Every slug the sidebar had before T-2370, with the roles that could open it then (undefined = every role). Pages
 * check access with findNavItem(slug) + canAccess, so these must not change (R-8, R-9).
 */
const OLD_SLUG_ROLES: Record<string, Role[] | undefined> = {
  dashboard: undefined,
  clients: ["BOSS", "MANAGER", "TL", "ACCOUNTS"],
  requirements: ["BOSS", "MANAGER", "TL", "RECRUITER"],
  candidates: ["BOSS", "MANAGER", "TL", "RECRUITER"],
  interviews: ["BOSS", "MANAGER", "TL", "RECRUITER"],
  sla: ["BOSS", "MANAGER", "TL", "RECRUITER"],
  joinings: ["BOSS", "MANAGER", "TL"],
  "follow-ups": ["RECRUITER"],
  leads: ["BOSS", "MANAGER", "TL"],
  vendors: ["BOSS", "MANAGER", "ACCOUNTS"],
  "mapped-vendors": ["RECRUITER"],
  "clients/prospects": ["RECRUITER"],
  employees: undefined,
  attendance: undefined,
  timesheets: ["BOSS", "MANAGER", "ACCOUNTS"],
  tasks: ["BOSS", "MANAGER", "TL", "RECRUITER"],
  performance: ["BOSS", "MANAGER", "TL", "RECRUITER"],
  "my-performance": ["MANAGER", "TL", "RECRUITER"],
  incentives: ["BOSS", "MANAGER", "TL", "RECRUITER", "ACCOUNTS"],
  "my-payslips": ["MANAGER", "TL", "RECRUITER"],
  invoices: ["BOSS", "MANAGER", "ACCOUNTS"],
  payments: ["BOSS", "MANAGER", "ACCOUNTS"],
  expenses: ["BOSS", "MANAGER", "ACCOUNTS"],
  payroll: ["BOSS", "ACCOUNTS"],
  "cost-sheet": ["BOSS", "MANAGER", "ACCOUNTS"],
  subscription: ["BOSS"],
  "plan-billing": ["BOSS"],
  announcements: undefined,
  policies: undefined,
  feedback: ["BOSS", "MANAGER", "TL", "RECRUITER"],
  support: ["BOSS", "MANAGER", "ACCOUNTS"],
  chat: undefined,
  reports: ["BOSS", "MANAGER", "TL", "ACCOUNTS"],
  audit: ["BOSS"],
  "usage-analytics": ["BOSS"],
  ai: ["BOSS", "MANAGER", "TL"],
  "platform-dashboard": ["BOSS"],
  "agency-registrations": ["BOSS"],
  "platform-billing": ["BOSS"],
  "platform-usage": ["BOSS"],
  "platform-admins": ["BOSS"],
  "platform-notifications": ["BOSS"],
  "platform-vendor-agreement": ["BOSS"],
  settings: undefined,
};

/**
 * Every child slug the sidebar had before T-2393 (R-13 turned most Invoices children into tabs, R-12 moved pages under
 * Lineups, Attendance, Performance and Payroll), with the roles that could open it then. They must still resolve with
 * the same roles: a page moved in the tree keeps its gating.
 */
const PRE_2393_SLUG_ROLES: Record<string, Role[]> = {
  "clients/onboarding": ["BOSS", "MANAGER"],
  "clients/renewals": ["BOSS", "MANAGER", "TL", "ACCOUNTS"],
  "candidates/applications": ["BOSS", "MANAGER", "TL", "RECRUITER"],
  "candidates/partner-applications": ["BOSS", "MANAGER", "TL", "RECRUITER"],
  "candidates/selected": ["BOSS", "MANAGER", "TL", "RECRUITER"],
  "interviews?when=LINEUP": ["BOSS", "MANAGER", "TL", "RECRUITER"],
  "leads/channels": ["BOSS", "MANAGER", "TL"],
  "leads/data-log": ["BOSS", "MANAGER", "TL"],
  "vendors/onboarding": ["BOSS", "MANAGER"],
  "vendors/registration-links": ["BOSS", "MANAGER"],
  "vendors/performance": ["BOSS", "MANAGER", "ACCOUNTS"],
  "vendors/statement": ["BOSS", "MANAGER", "ACCOUNTS"],
  "vendors/tickets": ["BOSS", "MANAGER", "ACCOUNTS"],
  "vendors/broadcasts": ["BOSS", "MANAGER"],
  "invoices/drafts": ["BOSS", "MANAGER", "ACCOUNTS"],
  "invoices/billing-due": ["BOSS", "MANAGER", "ACCOUNTS"],
  "invoices/collections": ["BOSS", "MANAGER", "ACCOUNTS"],
  "invoices/receivables-aging": ["BOSS", "MANAGER", "ACCOUNTS"],
  "invoices/disputes": ["BOSS", "MANAGER", "ACCOUNTS"],
  "invoices/write-offs": ["BOSS", "MANAGER", "ACCOUNTS"],
  "invoices/notes": ["BOSS", "MANAGER", "ACCOUNTS"],
  "invoices/deposits": ["BOSS", "MANAGER", "ACCOUNTS"],
  "invoices/staffing": ["BOSS", "ACCOUNTS"],
  "invoices/staffing/bulk": ["BOSS", "ACCOUNTS"],
  "invoices/accounting-export": ["BOSS", "MANAGER", "ACCOUNTS"],
  "cost-sheet/profitability": ["BOSS", "MANAGER", "ACCOUNTS"],
  "cost-sheet/funding": ["BOSS", "MANAGER", "ACCOUNTS"],
};

/**
 * Intended widening (D-22370): Client leads is a child of Clients, so every Clients role sees it beside the Recruiter.
 * No page checks access with this slug, and those roles already reached the page through the Clients view switch.
 */
const WIDENED: Record<string, Role[]> = { "clients/prospects": ["BOSS", "MANAGER", "TL", "ACCOUNTS", "RECRUITER"] };

const sorted = (roles: readonly Role[] | undefined) => (roles ? [...roles].sort() : undefined);

describe("canAccess", () => {
  const open: NavItem = { slug: "open", title: "Open", icon: "Settings", purpose: "For everyone." };
  const limited: NavItem = { ...open, slug: "limited", roles: ["BOSS", "ACCOUNTS"] };

  it("lets every role open an item without roles", () => {
    for (const role of ROLES) expect(canAccess(role, open)).toBe(true);
  });

  it("lets only the listed roles open a limited item", () => {
    expect(ROLES.filter((role) => canAccess(role, limited))).toEqual(["BOSS", "ACCOUNTS"]);
  });

  it("lets no role open an item with an empty role list", () => {
    for (const role of ROLES) expect(canAccess(role, { ...open, roles: [] })).toBe(false);
  });
});

describe("navForRole", () => {
  const CLIENTS_ALL = "clients[clients clients/prospects clients/onboarding clients/renewals]";
  const CLIENTS_READ = "clients[clients clients/prospects clients/renewals]";
  const LINEUPS = "interviews[interviews interviews?when=LINEUP lineups candidates/selected joinings]";
  const LINEUPS_RECRUITER = "interviews[interviews interviews?when=LINEUP lineups candidates/selected]";
  const SOURCING = "leads[leads leads/channels leads/data-log]";
  const VENDORS_ALL = "vendors[vendors vendors/onboarding vendors/registration-links vendors/performance vendors/statement vendors/tickets vendors/broadcasts]";
  const VENDORS_ACCOUNTS = "vendors[vendors vendors/performance vendors/statement vendors/tickets]";
  const INVOICES_ALL = "invoices[invoices invoices/collections invoices/notes invoices/staffing invoices/accounting-export]";
  const INVOICES_MANAGER = "invoices[invoices invoices/collections invoices/notes invoices/accounting-export]";
  const ATTENDANCE = "attendance[attendance timesheets]";
  const PERFORMANCE = "performance[performance my-performance incentives]";
  const PERFORMANCE_OWNER = "performance[performance incentives]";
  const PAYROLL = "payroll[payroll cost-sheet cost-sheet/profitability cost-sheet/funding]";
  const COST_SHEET = "cost-sheet[cost-sheet cost-sheet/profitability cost-sheet/funding]";
  const REQUIREMENTS = "requirements[requirements requirements/client-tracker]";
  const INBOX = ["candidates", "candidates/applications", "candidates/partner-applications"];

  // Who opens which entry and child. A change here must be a deliberate access change (nav.ts and the API together).
  const expected: Record<Role, string[]> = {
    BOSS: [
      "dashboard", CLIENTS_ALL, REQUIREMENTS,
      ...INBOX, LINEUPS, SOURCING, VENDORS_ALL,
      "employees", ATTENDANCE, "tasks", PERFORMANCE_OWNER,
      INVOICES_ALL, "payments", "expenses", PAYROLL,
      "announcements", "policies", "feedback", "chat", "support", "reports", "sla", "audit", "usage-analytics", "ai", "subscription", "plan-billing",
      "platform-dashboard", "agency-registrations", "platform-billing", "platform-usage", "platform-admins", "platform-notifications", "platform-vendor-agreement",
    ],
    MANAGER: [
      "dashboard", CLIENTS_ALL, REQUIREMENTS,
      ...INBOX, LINEUPS, SOURCING, VENDORS_ALL,
      "employees", ATTENDANCE, "tasks", PERFORMANCE,
      INVOICES_MANAGER, "payments", "expenses", COST_SHEET,
      "announcements", "policies", "feedback", "chat", "my-payslips", "support", "reports", "sla", "ai",
    ],
    TL: [
      "dashboard", CLIENTS_READ, REQUIREMENTS,
      ...INBOX, LINEUPS, SOURCING,
      "employees", "attendance", "tasks", PERFORMANCE,
      "announcements", "policies", "feedback", "chat", "my-payslips", "reports", "sla", "ai",
    ],
    RECRUITER: [
      "dashboard", "clients/prospects", REQUIREMENTS,
      "follow-ups", ...INBOX, LINEUPS_RECRUITER, "mapped-vendors",
      "employees", "attendance", "tasks", PERFORMANCE,
      "announcements", "policies", "feedback", "chat", "my-payslips", "sla",
    ],
    ACCOUNTS: [
      "dashboard", CLIENTS_READ,
      VENDORS_ACCOUNTS,
      "employees", ATTENDANCE, "incentives",
      INVOICES_ALL, "payments", "expenses", PAYROLL,
      "announcements", "policies", "chat", "support", "reports",
    ],
  };

  it.each(ROLES)("gives %s exactly its entries and children, in sidebar order", (role) => {
    expect(entriesFor(role)).toEqual(expected[role]);
  });

  it.each(ROLES)("never gives %s an entry or child canAccess refuses", (role) => {
    for (const item of itemsFor(role)) {
      for (const one of [item, ...(item.children ?? [])]) {
        for (const page of [one, ...(one.tabs ?? [])]) {
          const known = findNavItem(page.slug);
          expect(known && canAccess(role, known)).toBe(true);
          // A tab that repeats its sub-area's slug resolves to the sub-area; its own roles must let the role in too.
          expect(canAccess(role, page)).toBe(true);
        }
      }
    }
  });

  it("orders the sections as the steps of the work and drops empty ones", () => {
    expect(navForRole("BOSS").sections.map((s) => s.title)).toEqual(["Overview", "Business", "Hiring", "People", "Finance", "More", "Platform"]);
    expect(navForRole("RECRUITER").sections.map((s) => s.title)).toEqual(["Overview", "Business", "Hiring", "People", "More"]);
    expect(navForRole("TL").sections.map((s) => s.title)).toEqual(["Overview", "Business", "Hiring", "People", "More"]);
    expect(navForRole("ACCOUNTS").sections.map((s) => s.title)).toEqual(["Overview", "Business", "Hiring", "People", "Finance", "More"]);
    for (const role of ROLES) {
      for (const section of navForRole(role).sections) expect(section.items.length).toBeGreaterThan(0);
    }
  });

  it("lets every section except Overview be closed (R-11)", () => {
    expect(NAV.filter((s) => !s.collapsible).map((s) => s.title)).toEqual(["Overview"]);
    for (const role of ROLES) {
      expect(navForRole(role).sections.filter((s) => !s.collapsible).map((s) => s.title)).toEqual(["Overview"]);
    }
  });

  it("opens Business and Hiring by default, plus People for TL and Recruiter and Finance for Accounts", () => {
    expect(DEFAULT_OPEN_SECTIONS).toEqual({
      BOSS: ["Business", "Hiring"],
      MANAGER: ["Business", "Hiring"],
      TL: ["Business", "Hiring", "People"],
      RECRUITER: ["Business", "Hiring", "People"],
      ACCOUNTS: ["Business", "Hiring", "Finance"],
    });
    const titles = NAV.map((s) => s.title);
    for (const role of ROLES) {
      for (const title of DEFAULT_OPEN_SECTIONS[role]) expect(titles).toContain(title);
    }
  });

  it.each(ROLES)("keeps Overview open and More and Platform closed by default for %s", (role) => {
    expect(sectionOpenByDefault(role, "Overview")).toBe(true);
    expect(sectionOpenByDefault(role, "More")).toBe(false);
    expect(sectionOpenByDefault(role, "Platform")).toBe(false);
    expect(sectionOpenByDefault(role, "Business")).toBe(true);
    expect(sectionOpenByDefault(role, "Hiring")).toBe(true);
  });

  it("opens People and Finance by default only for the roles that work there", () => {
    expect(ROLES.filter((role) => sectionOpenByDefault(role, "People"))).toEqual(["TL", "RECRUITER"]);
    expect(ROLES.filter((role) => sectionOpenByDefault(role, "Finance"))).toEqual(["ACCOUNTS"]);
  });

  it("treats a section it does not know as one without a toggle: open", () => {
    expect(sectionOpenByDefault("BOSS", "General")).toBe(true);
    expect(sectionOpenByDefault("BOSS", "")).toBe(true);
  });

  // Overview plus the sections open by default, top-level entries only (spec section 12.1, "Result on first load").
  const firstLoad = (role: Role) =>
    navForRole(role).sections.filter((s) => sectionOpenByDefault(role, s.title)).flatMap((s) => s.items.map((i) => i.title));

  it("shows the Owner and a Manager 9 entries on first load", () => {
    const nine = ["Dashboard", "Clients", "Requirements", "Candidates", "Applications", "Partner applications", "Lineups", "Sourcing", "Vendors"];
    expect(firstLoad("BOSS")).toEqual(nine);
    expect(firstLoad("MANAGER")).toEqual(nine);
  });

  it("shows a TL 12 entries and a Recruiter 13 on first load", () => {
    expect(firstLoad("TL")).toEqual([
      "Dashboard", "Clients", "Requirements", "Candidates", "Applications", "Partner applications", "Lineups", "Leads & data log",
      "My team", "Attendance", "Tasks & meetings", "Performance",
    ]);
    expect(firstLoad("RECRUITER")).toEqual([
      "Dashboard", "Client leads", "My requirements", "Follow-ups", "Candidates", "Applications", "Partner applications", "Lineups", "Mapped vendors",
      "Employees", "Attendance", "Tasks", "Targets & rewards",
    ]);
  });

  it("shows Accounts 7 entries on first load, inside the spec's limit of 9", () => {
    // The spec counts 9 (D-22393); Joinings left the list in T-2507. The limit is what matters.
    expect(firstLoad("ACCOUNTS")).toEqual(["Dashboard", "Clients", "Vendors", "Invoices", "Payments", "Expenses", "Payroll"]);
    expect(firstLoad("ACCOUNTS").length).toBeLessThanOrEqual(9);
  });

  it.each(ROLES)("gives %s no sub-menu longer than 7 and no tab row longer than 7", (role) => {
    for (const item of itemsFor(role)) {
      expect(item.children?.length ?? 0).toBeLessThanOrEqual(7);
      for (const one of [item, ...(item.children ?? [])]) expect(one.tabs?.length ?? 0).toBeLessThanOrEqual(7);
    }
  });

  it("promotes Client leads to its own Business entry for a Recruiter, who cannot open Clients", () => {
    const business = navForRole("RECRUITER").sections.find((s) => s.title === "Business");
    expect(business?.items.map((i) => [i.slug, i.title, i.children?.map((c) => c.slug)])).toEqual([
      ["clients/prospects", "Client leads", undefined],
      ["requirements", "My requirements", ["requirements", "requirements/client-tracker"]],
    ]);
  });

  it("offers the Client tracker under Requirements to the recruiting roles only (T-2465)", () => {
    const tracker = findNavItem("requirements/client-tracker");
    expect(tracker?.title).toBe("Client tracker");
    for (const role of ROLES) {
      expect(tracker && canAccess(role, tracker)).toBe(role !== "ACCOUNTS");
      const reqs = itemsFor(role).find((i) => i.slug === "requirements");
      expect(reqs?.children?.map((c) => c.slug) ?? []).toEqual(
        role === "ACCOUNTS" ? [] : ["requirements", "requirements/client-tracker"],
      );
    }
  });

  it("never offers Broadcasts to Accounts, whose page refuses them", () => {
    const vendors = itemsFor("ACCOUNTS").find((i) => i.slug === "vendors");
    expect(vendors?.children?.map((c) => c.slug)).not.toContain("vendors/broadcasts");
    expect(itemsFor("MANAGER").find((i) => i.slug === "vendors")?.children?.map((c) => c.slug)).toContain("vendors/broadcasts");
  });

  it("gives Accounts Incentives as an entry of its own, and no Joinings, which was always empty for it (T-2487)", () => {
    const hiring = navForRole("ACCOUNTS").sections.find((s) => s.title === "Hiring");
    expect(hiring?.items.map((i) => [i.slug, i.title])).toEqual([["vendors", "Vendors"]]);
    expect(itemsFor("ACCOUNTS").some((i) => i.slug === "joinings")).toBe(false);
    const people = navForRole("ACCOUNTS").sections.find((s) => s.title === "People");
    expect(people?.items.map((i) => i.slug)).toEqual(["employees", "attendance", "incentives"]);
    expect(people?.items[2]?.children).toBeUndefined();
    expect(itemsFor("ACCOUNTS").some((i) => i.slug === "interviews" || i.slug === "performance")).toBe(false);
  });

  it("gives a Manager, who cannot open Payroll, one Cost sheet entry with its pages", () => {
    const finance = navForRole("MANAGER").sections.find((s) => s.title === "Finance");
    expect(finance?.items.map((i) => i.slug)).toEqual(["invoices", "payments", "expenses", "cost-sheet"]);
    const costSheet = finance?.items[3];
    expect(costSheet?.title).toBe("Cost sheet");
    expect(costSheet?.children?.map((c) => [c.slug, c.title])).toEqual([
      ["cost-sheet", "Cost sheet"], ["cost-sheet/profitability", "Profitability"], ["cost-sheet/funding", "Funding"],
    ]);
    expect(itemsFor("MANAGER").some((i) => i.slug === "payroll")).toBe(false);
  });

  it("heads a promoted group with its first page, one level deep", () => {
    const parent: NavItem = {
      slug: "closed", title: "Closed", icon: "Settings", purpose: "Test.", roles: ["BOSS"],
      children: [
        { slug: "closed", title: "Closed", icon: "Settings", purpose: "Test.", roles: ["BOSS"] },
        { slug: "closed/a", title: "A", icon: "Settings", purpose: "Test.", roles: ["BOSS", "TL", "RECRUITER"] },
        { slug: "closed/b", title: "B", icon: "Settings", purpose: "Test.", roles: ["BOSS", "TL"] },
      ],
    };
    NAV[0]!.items.push(parent);
    try {
      const of = (role: Role) => itemsFor(role).filter((i) => i.slug.startsWith("closed")).map(entry);
      expect(of("BOSS")).toEqual(["closed[closed closed/a closed/b]"]);
      expect(of("TL")).toEqual(["closed/a[closed/a closed/b]"]);
      expect(of("RECRUITER")).toEqual(["closed/a"]);
      expect(of("ACCOUNTS")).toEqual([]);
      for (const child of itemsFor("TL").find((i) => i.slug === "closed/a")?.children ?? []) expect(child.children).toBeUndefined();
    } finally {
      NAV[0]!.items.pop();
    }
  });

  it("keeps Timesheets under Attendance only for the roles that read timesheets", () => {
    const children = (role: Role) => itemsFor(role).find((i) => i.slug === "attendance")?.children?.map((c) => c.slug);
    expect(children("BOSS")).toEqual(["attendance", "timesheets"]);
    expect(children("ACCOUNTS")).toEqual(["attendance", "timesheets"]);
    expect(children("TL")).toBeUndefined();
    expect(children("RECRUITER")).toBeUndefined();
  });

  it("keeps the role labels on the pages under Performance", () => {
    const titles = (role: Role) => itemsFor(role).find((i) => i.slug === "performance")?.children?.map((c) => c.title);
    expect(titles("BOSS")).toEqual(["Performance", "Incentives"]);
    expect(titles("MANAGER")).toEqual(["Performance", "My performance", "Incentives"]);
    expect(titles("TL")).toEqual(["Performance", "My performance", "Team incentives"]);
    expect(titles("RECRUITER")).toEqual(["Targets & rewards", "My performance", "My incentives"]);
  });

  it("moves My payslips to More, for the same roles", () => {
    for (const role of ROLES) {
      const section = navForRole(role).sections.find((s) => s.items.some((i) => i.slug === "my-payslips"));
      expect(section?.title).toBe(["MANAGER", "TL", "RECRUITER"].includes(role) ? "More" : undefined);
    }
  });

  it("offers the staffing invoices only to the roles that write invoices", () => {
    const staffing = (role: Role) => itemsFor(role).find((i) => i.slug === "invoices")?.children?.find((c) => c.slug === "invoices/staffing");
    expect(staffing("BOSS")?.tabs?.map((t) => t.slug)).toEqual(["invoices/staffing", "invoices/staffing/bulk"]);
    expect(staffing("ACCOUNTS")?.tabs?.map((t) => t.slug)).toEqual(["invoices/staffing", "invoices/staffing/bulk"]);
    expect(staffing("MANAGER")).toBeUndefined();
  });

  it("cuts the Invoices children to 5 sub-areas and puts their pages in tabs (R-13)", () => {
    const invoices = itemsFor("BOSS").find((i) => i.slug === "invoices");
    expect(invoices?.children?.map((c) => [c.title, c.tabs?.map((t) => t.title)])).toEqual([
      ["Invoices", ["All", "Drafts", "Billing due"]],
      ["Collections", ["Collections", "Receivables aging", "Disputes", "Write-offs"]],
      ["Notes & deposits", ["Credit & debit notes", "Deposits"]],
      ["Staffing", ["One client", "All clients"]],
      ["Accounting export", undefined],
    ]);
    expect(invoices?.tabs).toBeUndefined();
  });

  it("gives the first tab its sub-area's slug and never nests tabs or children inside a tab", () => {
    for (const item of [...NAV.flatMap((s) => s.items), ...NAV.flatMap((s) => s.items).flatMap((i) => i.children ?? [])]) {
      if (!item.tabs) continue;
      expect(item.tabs[0]?.slug).toBe(item.slug);
      expect(item.tabs.length).toBeGreaterThan(1);
      for (const tab of item.tabs) {
        expect(tab.tabs).toBeUndefined();
        expect(tab.children).toBeUndefined();
        expect(tab.slug).not.toContain("?");
      }
    }
  });

  it("drops a tab the role may not open, and the row when one tab or none is left", () => {
    const area: NavItem = {
      slug: "area", title: "Area", icon: "Settings", purpose: "Test.",
      tabs: [
        { slug: "area", title: "One", icon: "Settings", purpose: "Test." },
        { slug: "area/two", title: "Two", icon: "Settings", purpose: "Test.", roles: ["BOSS", "TL"], labels: { TL: "My two" } },
        { slug: "area/three", title: "Three", icon: "Settings", purpose: "Test.", roles: ["BOSS"] },
      ],
    };
    NAV[0]!.items.push(area);
    try {
      const tabs = (role: Role) => itemsFor(role).find((i) => i.slug === "area")?.tabs?.map((t) => t.title);
      expect(tabs("BOSS")).toEqual(["One", "Two", "Three"]);
      expect(tabs("TL")).toEqual(["One", "My two"]);
      expect(tabs("RECRUITER")).toBeUndefined();
      expect(itemsFor("RECRUITER").find((i) => i.slug === "area")).toEqual({ slug: "area", title: "Area", icon: "Settings", purpose: "Test." });
    } finally {
      NAV[0]!.items.pop();
    }
  });

  it("lets a module left with one page carry that page's tabs", () => {
    const parent: NavItem = {
      slug: "mod", title: "Mod", icon: "Settings", purpose: "Test.",
      children: [
        {
          slug: "mod", title: "Mod", icon: "Settings", purpose: "Test.",
          tabs: [{ slug: "mod", title: "All", icon: "Settings", purpose: "Test." }, { slug: "mod/drafts", title: "Drafts", icon: "Settings", purpose: "Test." }],
        },
        { slug: "mod/x", title: "X", icon: "Settings", purpose: "Test.", roles: ["BOSS"] },
      ],
    };
    NAV[0]!.items.push(parent);
    try {
      const tl = itemsFor("TL").find((i) => i.slug === "mod");
      expect(tl?.children).toBeUndefined();
      expect(tl?.tabs?.map((t) => t.slug)).toEqual(["mod", "mod/drafts"]);
      const boss = itemsFor("BOSS").find((i) => i.slug === "mod");
      expect(boss?.tabs).toBeUndefined();
      expect(boss?.children?.[0]?.tabs?.map((t) => t.slug)).toEqual(["mod", "mod/drafts"]);
    } finally {
      NAV[0]!.items.pop();
    }
  });

  it("keeps the permission on the Accounting export child for the web shell to apply", () => {
    const exportChild = itemsFor("ACCOUNTS").find((i) => i.slug === "invoices")?.children?.find((c) => c.slug === "invoices/accounting-export");
    expect(exportChild?.permission).toEqual(["accounting", "export"]);
    expect(ALL_NAV_ITEMS.filter((i) => i.permission).map((i) => i.slug)).toEqual([
      "feedback", "requirements/client-tracker", "vendors/onboarding", "vendors/registration-links", "vendors/statement", "vendors/tickets", "vendors/broadcasts", "timesheets", "incentives",
      "invoices/accounting-export", "invoices/drafts", "invoices/disputes", "invoices/write-offs", "invoices/deposits",
    ]);
    // With no override a permission takes no page away from a role the item lists (T-2135).
    for (const item of ALL_NAV_ITEMS) {
      // The export page tells a Manager who may export; it was so before the builder (T-864c).
      if (!item.permission || item.slug === "invoices/accounting-export") continue;
      const [module, action] = item.permission;
      expect((item.roles ?? ROLES).filter((r) => !defaultPermission(r, module, action)), item.slug).toEqual([]);
    }
    // The first page of a sub-area carries its permission on the tab, so the sub-area stays while another tab is left.
    const firstTab = (slug: string) => findNavItem(slug)?.tabs?.[0];
    expect(firstTab("invoices/collections")).toMatchObject({ slug: "invoices/collections", permission: ["collections", "view"] });
    expect(firstTab("invoices/notes")).toMatchObject({ slug: "invoices/notes", permission: ["invoice_notes", "view"] });
    // Renewals shows two modules, so either one keeps it.
    expect(ALL_NAV_ITEMS.filter((i) => i.anyPermission).map((i) => i.slug)).toEqual(["clients/renewals"]);
    const renewals = findNavItem("clients/renewals");
    expect(renewals?.anyPermission).toEqual([["client_agreements", "view"], ["client_rate_escalations", "view"]]);
    for (const [module, action] of renewals?.anyPermission ?? []) for (const role of renewals?.roles ?? []) expect(defaultPermission(role, module, action)).toBe(true);
    // The tracker's API routes ask for the same permission (T-2512).
    expect(findNavItem("requirements/client-tracker")?.permission).toEqual(["requirements", "view"]);
  });

  it("drops the children of a module when one or none is left for the role", () => {
    const parent: NavItem = {
      slug: "solo", title: "Solo", icon: "Settings", purpose: "Test.",
      children: [{ slug: "solo", title: "Solo", icon: "Settings", purpose: "Test." }, { slug: "solo/x", title: "X", icon: "Settings", purpose: "Test.", roles: ["BOSS"] }],
    };
    NAV[0]!.items.push(parent);
    try {
      expect(itemsFor("BOSS").find((i) => i.slug === "solo")?.children?.map((c) => c.slug)).toEqual(["solo", "solo/x"]);
      expect(itemsFor("TL").find((i) => i.slug === "solo")).toEqual({ slug: "solo", title: "Solo", icon: "Settings", purpose: "Test." });
    } finally {
      NAV[0]!.items.pop();
    }
  });

  it("keeps Settings in every role's footer", () => {
    for (const role of ROLES) expect(navForRole(role).footer.map((i) => i.slug)).toEqual(["settings"]);
  });

  it("uses the role's own title where one is set", () => {
    const titleOf = (role: Role, slug: string) => itemsFor(role).find((i) => i.slug === slug)?.title;
    expect(titleOf("RECRUITER", "requirements")).toBe("My requirements");
    expect(titleOf("TL", "employees")).toBe("My team");
    expect(titleOf("TL", "leads")).toBe("Leads & data log");
    expect(titleOf("BOSS", "leads")).toBe("Sourcing");
    expect(titleOf("BOSS", "employees")).toBe("Employees");
    expect(titleOf("MANAGER", "requirements")).toBe("Requirements");
    expect(titleOf("BOSS", "interviews")).toBe("Lineups");
    expect(titleOf("MANAGER", "cost-sheet")).toBe("Cost sheet");
    expect(titleOf("RECRUITER", "performance")).toBe("Targets & rewards");
    expect(titleOf("ACCOUNTS", "incentives")).toBe("Incentives");
  });

  it("does not change NAV", () => {
    const before = JSON.stringify([NAV, NAV_FOOTER]);
    for (const role of ROLES) navForRole(role);
    expect(JSON.stringify([NAV, NAV_FOOTER])).toBe(before);
  });
});

describe("findNavItem", () => {
  it("finds sidebar, child and footer items by slug", () => {
    expect(findNavItem("clients")?.title).toBe("Clients");
    expect(findNavItem("settings")?.title).toBe("Settings");
    expect(findNavItem("invoices/drafts")?.title).toBe("Drafts");
    expect(findNavItem("invoices/staffing/bulk")?.title).toBe("All clients");
    expect(findNavItem("joinings")?.title).toBe("Joinings");
    expect(findNavItem("interviews?when=LINEUP")?.title).toBe("Day sheet");
    expect(findNavItem("lineups")?.title).toBe("Lineups");
    expect(findNavItem("lineups")?.roles).toEqual(["BOSS", "MANAGER", "TL", "RECRUITER"]);
  });

  it("returns the module, not its first child, for a slug they share", () => {
    expect(findNavItem("invoices")?.children).toHaveLength(5);
    expect(findNavItem("interviews")?.title).toBe("Lineups");
    expect(findNavItem("payroll")?.children).toHaveLength(4);
  });

  it("returns the sub-area, not its first tab, for a slug they share", () => {
    expect(findNavItem("invoices/collections")?.tabs).toHaveLength(4);
    expect(findNavItem("invoices/notes")?.title).toBe("Notes & deposits");
    expect(findNavItem("invoices/staffing")?.title).toBe("Staffing");
  });

  it("returns undefined for an unknown slug", () => {
    expect(findNavItem("nope")).toBeUndefined();
    expect(findNavItem("nope", "BOSS")).toBeUndefined();
    expect(findNavItem("")).toBeUndefined();
  });

  it("gives the role's title only when a role is passed", () => {
    expect(findNavItem("employees")?.title).toBe("Employees");
    expect(findNavItem("employees", "TL")?.title).toBe("My team");
    expect(findNavItem("employees", "RECRUITER")?.title).toBe("Employees");
  });

  it("does not check access", () => {
    expect(findNavItem("payroll", "RECRUITER")?.slug).toBe("payroll");
  });

  it.each(Object.keys(OLD_SLUG_ROLES))("still resolves the old slug %s with the same roles", (slug) => {
    const item = findNavItem(slug);
    expect(item).toBeDefined();
    expect(sorted(item?.roles)).toEqual(sorted(WIDENED[slug] ?? OLD_SLUG_ROLES[slug]));
  });

  it.each(Object.keys(PRE_2393_SLUG_ROLES))("still resolves the child slug %s with the roles it had before T-2393", (slug) => {
    const item = findNavItem(slug);
    expect(item).toBeDefined();
    expect(sorted(item?.roles)).toEqual(sorted(PRE_2393_SLUG_ROLES[slug]));
    for (const role of ROLES) expect(canAccess(role, item!)).toBe(PRE_2393_SLUG_ROLES[slug]!.includes(role));
  });

  it("widens only Client leads, and only by the roles that already reach it", () => {
    expect(Object.keys(WIDENED)).toEqual(["clients/prospects"]);
    expect(findNavItem("clients/prospects")?.roles).toEqual(expect.arrayContaining(OLD_SLUG_ROLES["clients/prospects"] ?? []));
  });
});

describe("ALL_NAV_ITEMS", () => {
  it("has unique slugs", () => {
    const slugs = ALL_NAV_ITEMS.map((i) => i.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it("lists every child, and no child repeats a slug other than its own parent's", () => {
    const top = NAV.flatMap((s) => s.items);
    for (const parent of top) {
      for (const child of parent.children ?? []) {
        if (child.slug === parent.slug) continue;
        expect(top.some((i) => i.slug === child.slug)).toBe(false);
        expect(ALL_NAV_ITEMS).toContain(child);
      }
    }
    const children = top.flatMap((i) => i.children ?? []).map((c) => c.slug);
    expect(new Set(children).size).toBe(children.length);
  });

  it("lists every tab page, and no tab repeats a slug other than its own sub-area's", () => {
    const top = NAV.flatMap((s) => s.items);
    const entries = [...top, ...top.flatMap((i) => i.children ?? [])];
    for (const owner of entries) {
      for (const tab of owner.tabs ?? []) {
        if (tab.slug === owner.slug) continue;
        expect(entries.some((i) => i.slug === tab.slug)).toBe(false);
        expect(ALL_NAV_ITEMS).toContain(tab);
      }
    }
    const tabs = entries.flatMap((i) => i.tabs ?? []).map((t) => t.slug);
    expect(new Set(tabs).size).toBe(tabs.length);
  });

  it("gives each module with children its own slug as the first child, and nests one level only", () => {
    for (const parent of NAV.flatMap((s) => s.items).filter((i) => i.children)) {
      expect(parent.children?.[0]?.slug).toBe(parent.slug);
      for (const child of parent.children ?? []) expect(child.children).toBeUndefined();
    }
  });
});

describe("navTrail", () => {
  const boss = itemsFor("BOSS");
  const titles = (pathname: string, query = "", items = boss) => navTrail(items, pathname, params(query)).map((i) => i.title);

  it("picks the most specific child", () => {
    expect(titles("/invoices/collections")).toEqual(["Invoices", "Collections"]);
    expect(titles("/invoices/accounting-export")).toEqual(["Invoices", "Accounting export"]);
    expect(titles("/invoices/staffing")).toEqual(["Invoices", "Staffing"]);
    expect(titles("/clients/prospects")).toEqual(["Clients", "Client leads"]);
  });

  it("puts a tab page under its sub-area", () => {
    expect(titles("/invoices/drafts")).toEqual(["Invoices", "Invoices"]);
    expect(titles("/invoices/billing-due")).toEqual(["Invoices", "Invoices"]);
    expect(titles("/invoices/receivables-aging")).toEqual(["Invoices", "Collections"]);
    expect(titles("/invoices/disputes")).toEqual(["Invoices", "Collections"]);
    expect(titles("/invoices/write-offs")).toEqual(["Invoices", "Collections"]);
    expect(titles("/invoices/deposits")).toEqual(["Invoices", "Notes & deposits"]);
    expect(titles("/invoices/staffing/bulk")).toEqual(["Invoices", "Staffing"]);
  });

  it("falls back to the module's first page for a tab the role has no sub-area for", () => {
    // A Manager has no Staffing child; the page itself refuses the role.
    expect(titles("/invoices/staffing/bulk", "", itemsFor("MANAGER"))).toEqual(["Invoices", "Invoices"]);
  });

  it("finds every page that moved in T-2393 under its new module", () => {
    expect(titles("/candidates/selected")).toEqual(["Lineups", "Selected"]);
    expect(titles("/joinings")).toEqual(["Lineups", "Joinings"]);
    expect(titles("/timesheets")).toEqual(["Attendance", "Timesheets"]);
    expect(titles("/attendance")).toEqual(["Attendance", "Attendance"]);
    expect(titles("/incentives")).toEqual(["Performance", "Incentives"]);
    expect(titles("/my-performance", "", itemsFor("MANAGER"))).toEqual(["Performance", "My performance"]);
    expect(titles("/cost-sheet")).toEqual(["Payroll", "Cost sheet"]);
    expect(titles("/cost-sheet/profitability")).toEqual(["Payroll", "Profitability"]);
    expect(titles("/cost-sheet/funding")).toEqual(["Payroll", "Funding"]);
    expect(titles("/payroll")).toEqual(["Payroll", "Payroll"]);
    expect(titles("/my-payslips", "", itemsFor("TL"))).toEqual(["My payslips"]);
  });

  it("finds a moved page for the roles that get it as their own entry", () => {
    expect(titles("/joinings", "", itemsFor("ACCOUNTS"))).toEqual([]);
    expect(titles("/incentives", "", itemsFor("ACCOUNTS"))).toEqual(["Incentives"]);
    expect(titles("/cost-sheet", "", itemsFor("MANAGER"))).toEqual(["Cost sheet", "Cost sheet"]);
    expect(titles("/cost-sheet/funding", "", itemsFor("MANAGER"))).toEqual(["Cost sheet", "Funding"]);
    expect(titles("/timesheets", "", itemsFor("ACCOUNTS"))).toEqual(["Attendance", "Timesheets"]);
    expect(titles("/candidates/selected", "", itemsFor("RECRUITER"))).toEqual(["Lineups", "Selected"]);
    // A page the role has no entry for sits under the nearest one it has.
    expect(titles("/timesheets", "", itemsFor("TL"))).toEqual([]);
    expect(titles("/joinings", "", itemsFor("RECRUITER"))).toEqual([]);
  });

  it("matches the child that repeats its parent's slug on the module's first page", () => {
    expect(titles("/invoices")).toEqual(["Invoices", "Invoices"]);
    expect(titles("/clients")).toEqual(["Clients", "All clients"]);
  });

  it("matches a query child only when its query is present", () => {
    expect(titles("/interviews")).toEqual(["Lineups", "Interviews"]);
    expect(titles("/interviews", "when=LINEUP")).toEqual(["Lineups", "Day sheet"]);
    expect(titles("/interviews", "when=LINEUP&from=2026-11-01")).toEqual(["Lineups", "Day sheet"]);
    expect(titles("/interviews", "when=WEEK")).toEqual(["Lineups", "Interviews"]);
    expect(titles("/lineups")).toEqual(["Lineups", "Lineups"]);
  });

  it("matches a detail page below an entry and keeps sibling slugs apart", () => {
    expect(titles("/candidates/applications")).toEqual(["Applications"]);
    expect(titles("/candidates/pipeline")).toEqual(["Candidates"]);
    expect(titles("/requirements/abc")).toEqual(["Requirements", "All requirements"]);
    expect(titles("/requirements/client-tracker")).toEqual(["Requirements", "Client tracker"]);
    expect(titles("/dashboard")).toEqual(["Dashboard"]);
  });

  it("does not match a slug that is only a prefix of the path segment", () => {
    expect(titles("/invoicesx")).toEqual([]);
    expect(titles("/")).toEqual([]);
    expect(titles("/design")).toEqual([]);
  });

  it("finds a promoted child as a top-level entry", () => {
    expect(titles("/clients/prospects", "", itemsFor("RECRUITER"))).toEqual(["Client leads"]);
  });

  it("returns nothing for no items", () => {
    expect(navTrail([], "/invoices", params())).toEqual([]);
  });
});

describe("navTabs", () => {
  const boss = itemsFor("BOSS");
  const row = (pathname: string, items = boss, query = "") => {
    const found = navTabs(items, pathname, params(query));
    return found && { tabs: found.tabs.map((t) => t.title), current: found.current.title };
  };

  it("gives the sub-area's tabs and the tab that is the page", () => {
    expect(row("/invoices")).toEqual({ tabs: ["All", "Drafts", "Billing due"], current: "All" });
    expect(row("/invoices/drafts")).toEqual({ tabs: ["All", "Drafts", "Billing due"], current: "Drafts" });
    expect(row("/invoices/billing-due")?.current).toBe("Billing due");
    expect(row("/invoices/collections")).toEqual({ tabs: ["Collections", "Receivables aging", "Disputes", "Write-offs"], current: "Collections" });
    expect(row("/invoices/receivables-aging")?.current).toBe("Receivables aging");
    expect(row("/invoices/disputes")?.current).toBe("Disputes");
    expect(row("/invoices/write-offs")?.current).toBe("Write-offs");
    expect(row("/invoices/notes")).toEqual({ tabs: ["Credit & debit notes", "Deposits"], current: "Credit & debit notes" });
    expect(row("/invoices/deposits")?.current).toBe("Deposits");
    expect(row("/invoices/staffing")).toEqual({ tabs: ["One client", "All clients"], current: "One client" });
    expect(row("/invoices/staffing/bulk")?.current).toBe("All clients");
  });

  it("keeps the query of the page out of the match", () => {
    expect(row("/invoices/drafts", boss, "page=2&q=deepa")?.current).toBe("Drafts");
  });

  it("gives no row on a page without tabs", () => {
    expect(row("/invoices/accounting-export")).toBeUndefined();
    expect(row("/dashboard")).toBeUndefined();
    expect(row("/joinings")).toBeUndefined();
    expect(row("/cost-sheet/funding")).toBeUndefined();
    expect(row("/nowhere")).toBeUndefined();
    expect(navTabs([], "/invoices", params())).toBeUndefined();
  });

  it("gives no row on a page below a tab that is not a tab itself", () => {
    expect(row("/invoices/drafts/abc")).toBeUndefined();
    expect(row("/invoices/abc")).toBeUndefined();
  });

  it("gives each role the tabs it may open", () => {
    expect(row("/invoices/drafts", itemsFor("MANAGER"))?.tabs).toEqual(["All", "Drafts", "Billing due"]);
    expect(row("/invoices/drafts", itemsFor("ACCOUNTS"))?.tabs).toEqual(["All", "Drafts", "Billing due"]);
    expect(row("/invoices/staffing/bulk", itemsFor("ACCOUNTS"))?.tabs).toEqual(["One client", "All clients"]);
    // No Staffing sub-area for a Manager, and no Invoices at all for a TL or a Recruiter.
    expect(row("/invoices/staffing", itemsFor("MANAGER"))).toBeUndefined();
    expect(row("/invoices/staffing/bulk", itemsFor("MANAGER"))).toBeUndefined();
    expect(row("/invoices/drafts", itemsFor("TL"))).toBeUndefined();
    expect(row("/invoices", itemsFor("RECRUITER"))).toBeUndefined();
  });
});

describe("navHref", () => {
  it("links to the slug, keeping a child's query", () => {
    expect(navHref({ slug: "invoices/drafts", title: "Drafts", icon: "FileText", purpose: "Test." })).toBe("/invoices/drafts");
    expect(navHref({ slug: "interviews?when=LINEUP", title: "Day sheet", icon: "CalendarDays", purpose: "Test." })).toBe("/interviews?when=LINEUP");
  });
});
