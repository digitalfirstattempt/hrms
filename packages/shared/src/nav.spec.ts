import { describe, expect, it } from "vitest";
import { ALL_NAV_ITEMS, canAccess, findNavItem, NAV, NAV_FOOTER, navForRole, navHref, navTrail, type NavItem } from "./nav.js";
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
  joinings: ["BOSS", "MANAGER", "TL", "ACCOUNTS"],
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
  const LINEUPS = "interviews[interviews interviews?when=LINEUP]";
  const SOURCING = "leads[leads leads/channels leads/data-log]";
  const VENDORS_ALL = "vendors[vendors vendors/onboarding vendors/registration-links vendors/performance vendors/statement vendors/tickets vendors/broadcasts]";
  const VENDORS_ACCOUNTS = "vendors[vendors vendors/performance vendors/statement vendors/tickets]";
  const INVOICES_READ =
    "invoices/drafts invoices/billing-due invoices/collections invoices/receivables-aging invoices/disputes invoices/write-offs invoices/notes invoices/deposits";
  const INVOICES_ALL = `invoices[invoices ${INVOICES_READ} invoices/staffing invoices/staffing/bulk invoices/accounting-export]`;
  const INVOICES_MANAGER = `invoices[invoices ${INVOICES_READ} invoices/accounting-export]`;
  const COST_SHEET = "cost-sheet[cost-sheet cost-sheet/profitability cost-sheet/funding]";
  const HIRING_STEPS = ["candidates", "candidates/applications", "candidates/partner-applications", LINEUPS, "candidates/selected"];

  // Who opens which entry and child. A change here must be a deliberate access change (nav.ts and the API together).
  const expected: Record<Role, string[]> = {
    BOSS: [
      "dashboard", CLIENTS_ALL, "requirements",
      ...HIRING_STEPS, "joinings", SOURCING, VENDORS_ALL,
      "employees", "attendance", "timesheets", "tasks", "performance", "incentives",
      INVOICES_ALL, "payments", "expenses", "payroll", COST_SHEET,
      "announcements", "policies", "feedback", "chat", "support", "reports", "sla", "audit", "usage-analytics", "ai", "subscription", "plan-billing",
      "platform-dashboard", "agency-registrations", "platform-billing", "platform-usage", "platform-admins", "platform-notifications", "platform-vendor-agreement",
    ],
    MANAGER: [
      "dashboard", CLIENTS_ALL, "requirements",
      ...HIRING_STEPS, "joinings", SOURCING, VENDORS_ALL,
      "employees", "attendance", "timesheets", "tasks", "performance", "my-performance", "incentives", "my-payslips",
      INVOICES_MANAGER, "payments", "expenses", COST_SHEET,
      "announcements", "policies", "feedback", "chat", "support", "reports", "sla", "ai",
    ],
    TL: [
      "dashboard", CLIENTS_READ, "requirements",
      ...HIRING_STEPS, "joinings", SOURCING,
      "employees", "attendance", "tasks", "performance", "my-performance", "incentives", "my-payslips",
      "announcements", "policies", "feedback", "chat", "reports", "sla", "ai",
    ],
    RECRUITER: [
      "dashboard", "clients/prospects", "requirements",
      "follow-ups", ...HIRING_STEPS, "mapped-vendors",
      "employees", "attendance", "tasks", "performance", "my-performance", "incentives", "my-payslips",
      "announcements", "policies", "feedback", "chat", "sla",
    ],
    ACCOUNTS: [
      "dashboard", CLIENTS_READ,
      "joinings", VENDORS_ACCOUNTS,
      "employees", "attendance", "timesheets", "incentives",
      INVOICES_ALL, "payments", "expenses", "payroll", COST_SHEET,
      "announcements", "policies", "chat", "support", "reports",
    ],
  };

  it.each(ROLES)("gives %s exactly its entries and children, in sidebar order", (role) => {
    expect(entriesFor(role)).toEqual(expected[role]);
  });

  it.each(ROLES)("never gives %s an entry or child canAccess refuses", (role) => {
    for (const item of itemsFor(role)) {
      for (const one of [item, ...(item.children ?? [])]) {
        const known = findNavItem(one.slug);
        expect(known && canAccess(role, known)).toBe(true);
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

  it("marks only More as collapsible", () => {
    expect(NAV.filter((s) => s.collapsible).map((s) => s.title)).toEqual(["More"]);
  });

  it("keeps a Recruiter's day to at most 12 entries outside People and More", () => {
    const day = navForRole("RECRUITER").sections.filter((s) => s.title !== "People" && s.title !== "More").flatMap((s) => s.items);
    expect(day.length).toBeLessThanOrEqual(12);
    expect(day.map((i) => i.title)).toEqual([
      "Dashboard", "Client leads", "My requirements", "Follow-ups", "Candidates", "Applications", "Partner applications", "Lineups", "Selected", "Mapped vendors",
    ]);
  });

  it("promotes Client leads to its own Business entry for a Recruiter, who cannot open Clients", () => {
    const business = navForRole("RECRUITER").sections.find((s) => s.title === "Business");
    expect(business?.items.map((i) => [i.slug, i.title, i.children])).toEqual([
      ["clients/prospects", "Client leads", undefined],
      ["requirements", "My requirements", undefined],
    ]);
  });

  it("never offers Broadcasts to Accounts, whose page refuses them", () => {
    const vendors = itemsFor("ACCOUNTS").find((i) => i.slug === "vendors");
    expect(vendors?.children?.map((c) => c.slug)).not.toContain("vendors/broadcasts");
    expect(itemsFor("MANAGER").find((i) => i.slug === "vendors")?.children?.map((c) => c.slug)).toContain("vendors/broadcasts");
  });

  it("offers the staffing invoices only to the roles that write invoices", () => {
    const staffing = (role: Role) =>
      itemsFor(role).find((i) => i.slug === "invoices")?.children?.filter((c) => c.slug.startsWith("invoices/staffing")).map((c) => c.slug) ?? [];
    expect(staffing("BOSS")).toEqual(["invoices/staffing", "invoices/staffing/bulk"]);
    expect(staffing("ACCOUNTS")).toEqual(["invoices/staffing", "invoices/staffing/bulk"]);
    expect(staffing("MANAGER")).toEqual([]);
  });

  it("keeps the permission on the Accounting export child for the web shell to apply", () => {
    const exportChild = itemsFor("ACCOUNTS").find((i) => i.slug === "invoices")?.children?.find((c) => c.slug === "invoices/accounting-export");
    expect(exportChild?.permission).toEqual(["accounting", "export"]);
    expect(ALL_NAV_ITEMS.filter((i) => i.permission).map((i) => i.slug)).toEqual(["invoices/accounting-export"]);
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
    expect(titleOf("BOSS", "cost-sheet")).toBe("Cost sheet");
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
    expect(findNavItem("interviews?when=LINEUP")?.title).toBe("Line-up sheet");
  });

  it("returns the module, not its first child, for a slug they share", () => {
    expect(findNavItem("invoices")?.children).toHaveLength(12);
    expect(findNavItem("interviews")?.title).toBe("Lineups");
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
    expect(titles("/invoices/drafts")).toEqual(["Invoices", "Drafts"]);
    expect(titles("/invoices/staffing/bulk")).toEqual(["Invoices", "Staffing (all clients)"]);
    expect(titles("/invoices/staffing")).toEqual(["Invoices", "Staffing"]);
    expect(titles("/clients/prospects")).toEqual(["Clients", "Client leads"]);
  });

  it("matches the child that repeats its parent's slug on the module's first page", () => {
    expect(titles("/invoices")).toEqual(["Invoices", "Invoices"]);
    expect(titles("/clients")).toEqual(["Clients", "All clients"]);
  });

  it("matches a query child only when its query is present", () => {
    expect(titles("/interviews")).toEqual(["Lineups", "Interviews"]);
    expect(titles("/interviews", "when=LINEUP")).toEqual(["Lineups", "Line-up sheet"]);
    expect(titles("/interviews", "when=LINEUP&from=2026-11-01")).toEqual(["Lineups", "Line-up sheet"]);
    expect(titles("/interviews", "when=WEEK")).toEqual(["Lineups", "Interviews"]);
  });

  it("matches a detail page below an entry and keeps sibling slugs apart", () => {
    expect(titles("/candidates/applications")).toEqual(["Applications"]);
    expect(titles("/candidates/pipeline")).toEqual(["Candidates"]);
    expect(titles("/requirements/abc")).toEqual(["Requirements"]);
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

describe("navHref", () => {
  it("links to the slug, keeping a child's query", () => {
    expect(navHref({ slug: "invoices/drafts", title: "Drafts", icon: "FileText", purpose: "Test." })).toBe("/invoices/drafts");
    expect(navHref({ slug: "interviews?when=LINEUP", title: "Line-up sheet", icon: "CalendarDays", purpose: "Test." })).toBe("/interviews?when=LINEUP");
  });
});
