import { describe, expect, it } from "vitest";
import { ALL_NAV_ITEMS, canAccess, findNavItem, NAV, NAV_FOOTER, navForRole, type NavItem } from "./nav.js";
import { ROLES, type Role } from "./roles.js";

const slugsFor = (role: Role) => navForRole(role).sections.flatMap((s) => s.items.map((i) => i.slug));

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
  // Who opens which module. A change here must be a deliberate access change (nav.ts and the API together).
  const expected: Record<Role, string[]> = {
    BOSS: [
      "dashboard", "clients", "requirements", "candidates", "interviews", "sla", "joinings", "leads", "vendors",
      "employees", "attendance", "timesheets", "tasks", "performance", "incentives", "invoices", "payments", "expenses", "payroll", "cost-sheet", "subscription", "plan-billing",
      "announcements", "policies", "feedback", "support", "chat", "reports", "audit", "usage-analytics", "ai", "platform-dashboard", "agency-registrations", "platform-billing", "platform-usage", "platform-admins", "platform-notifications", "platform-vendor-agreement",
    ],
    MANAGER: [
      "dashboard", "clients", "requirements", "candidates", "interviews", "sla", "joinings", "leads", "vendors",
      "employees", "attendance", "timesheets", "tasks", "performance", "my-performance", "incentives", "my-payslips", "invoices", "payments", "expenses", "cost-sheet",
      "announcements", "policies", "feedback", "support", "chat", "reports", "ai",
    ],
    TL: [
      "dashboard", "clients", "requirements", "candidates", "interviews", "sla", "joinings", "leads",
      "employees", "attendance", "tasks", "performance", "my-performance", "incentives", "my-payslips", "announcements", "policies", "feedback", "chat", "reports", "ai",
    ],
    RECRUITER: [
      "dashboard", "requirements", "candidates", "interviews", "sla", "follow-ups", "mapped-vendors", "clients/prospects",
      "employees", "attendance", "tasks", "performance", "my-performance", "incentives", "my-payslips", "announcements", "policies", "feedback", "chat",
    ],
    ACCOUNTS: [
      "dashboard", "clients", "joinings", "vendors", "employees", "attendance", "timesheets", "incentives",
      "invoices", "payments", "expenses", "payroll", "cost-sheet", "announcements", "policies", "support", "chat", "reports",
    ],
  };

  it.each(ROLES)("gives %s exactly its modules, in sidebar order", (role) => {
    expect(slugsFor(role)).toEqual(expected[role]);
  });

  it.each(ROLES)("never gives %s an item canAccess refuses", (role) => {
    for (const slug of slugsFor(role)) {
      const item = findNavItem(slug);
      expect(item && canAccess(role, item)).toBe(true);
    }
  });

  it("drops sections the role has nothing in", () => {
    expect(navForRole("RECRUITER").sections.map((s) => s.title)).toEqual(["Overview", "Recruitment", "People", "Engage"]);
    expect(navForRole("TL").sections.map((s) => s.title)).toEqual(["Overview", "Recruitment", "People", "Engage", "Insights"]);
    for (const role of ROLES) {
      for (const section of navForRole(role).sections) expect(section.items.length).toBeGreaterThan(0);
    }
  });

  it("keeps Settings in every role's footer", () => {
    for (const role of ROLES) expect(navForRole(role).footer.map((i) => i.slug)).toEqual(["settings"]);
  });

  it("uses the role's own title where one is set", () => {
    const titleOf = (role: Role, slug: string) =>
      navForRole(role).sections.flatMap((s) => s.items).find((i) => i.slug === slug)?.title;
    expect(titleOf("RECRUITER", "requirements")).toBe("My requirements");
    expect(titleOf("TL", "employees")).toBe("My team");
    expect(titleOf("TL", "leads")).toBe("Leads & data log");
    expect(titleOf("BOSS", "employees")).toBe("Employees");
    expect(titleOf("MANAGER", "requirements")).toBe("Requirements");
  });

  it("does not change NAV", () => {
    const before = JSON.stringify([NAV, NAV_FOOTER]);
    for (const role of ROLES) navForRole(role);
    expect(JSON.stringify([NAV, NAV_FOOTER])).toBe(before);
  });
});

describe("findNavItem", () => {
  it("finds sidebar and footer items by slug", () => {
    expect(findNavItem("clients")?.title).toBe("Clients");
    expect(findNavItem("settings")?.title).toBe("Settings");
  });

  it("returns undefined for an unknown slug", () => {
    expect(findNavItem("nope")).toBeUndefined();
    expect(findNavItem("nope", "BOSS")).toBeUndefined();
  });

  it("gives the role's title only when a role is passed", () => {
    expect(findNavItem("employees")?.title).toBe("Employees");
    expect(findNavItem("employees", "TL")?.title).toBe("My team");
    expect(findNavItem("employees", "RECRUITER")?.title).toBe("Employees");
  });

  it("does not check access", () => {
    expect(findNavItem("payroll", "RECRUITER")?.slug).toBe("payroll");
  });
});

describe("ALL_NAV_ITEMS", () => {
  it("has unique slugs", () => {
    const slugs = ALL_NAV_ITEMS.map((i) => i.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });
});
