import { navForRole, type NavItem, type NavSection } from "@fa/shared";
import { describe, expect, it, vi } from "vitest";
import { pruneNav, shellNav } from "./app-shell";

// app-shell.tsx pulls in the whole shell; only its pure nav filters are tested here.
vi.mock("@/components/shell/agency-access-gate", () => ({ AgencyAccessGate: () => null }));
vi.mock("@/components/shell/attendance-autopilot", () => ({ AttendanceAutopilot: () => null }));
vi.mock("@/components/shell/app-sidebar", () => ({ AppSidebar: () => null }));
vi.mock("@/components/shell/staff-reminder-popup", () => ({ StaffReminderPopup: () => null }));
vi.mock("@/components/shell/topbar", () => ({ Topbar: () => null }));
vi.mock("@/lib/my-payslips", () => ({ useMyPayslipsOpen: () => ({ data: undefined }) }));
vi.mock("@/lib/permissions", () => ({ useCanCheck: () => () => true }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: "BOSS" }) }));

const allowAll = () => true;
const entries = (nav: { sections: NavSection[] }) => nav.sections.flatMap((s) => s.items);
const childSlugs = (nav: { sections: NavSection[] }, slug: string) => entries(nav).find((i) => i.slug === slug)?.children?.map((c) => c.slug);

describe("shellNav", () => {
  it("shows the Accounting export child when useCan('accounting', 'export') allows it", () => {
    const can = vi.fn(allowAll);
    const nav = shellNav(navForRole("ACCOUNTS"), { payslipsOpen: true, platformAdmin: false, can });
    expect(childSlugs(nav, "invoices")).toContain("invoices/accounting-export");
    expect(can).toHaveBeenCalledWith("accounting", "export");
  });

  it("hides the Accounting export child when useCan('accounting', 'export') refuses it, and keeps the rest", () => {
    const can = (module: string, action: string) => !(module === "accounting" && action === "export");
    const nav = shellNav(navForRole("ACCOUNTS"), { payslipsOpen: true, platformAdmin: false, can });
    const children = childSlugs(nav, "invoices");
    expect(children).toEqual(["invoices", "invoices/collections", "invoices/notes", "invoices/staffing"]);
  });

  it("keeps the tab rows of the Invoices sub-areas when every tab is allowed", () => {
    const nav = shellNav(navForRole("ACCOUNTS"), { payslipsOpen: true, platformAdmin: false, can: allowAll });
    const invoices = entries(nav).find((i) => i.slug === "invoices");
    expect(invoices?.children?.map((c) => c.tabs?.map((t) => t.slug))).toEqual([
      ["invoices", "invoices/drafts", "invoices/billing-due"],
      ["invoices/collections", "invoices/receivables-aging", "invoices/disputes", "invoices/write-offs"],
      ["invoices/notes", "invoices/deposits"],
      ["invoices/staffing", "invoices/staffing/bulk"],
      undefined,
    ]);
  });

  const without = (...blocked: string[]) =>
    shellNav(navForRole("ACCOUNTS"), { payslipsOpen: true, platformAdmin: false, can: (module, action) => !blocked.includes(`${module}.${action}`) });
  const invoicePages = (nav: { sections: NavSection[] }) =>
    entries(nav).find((i) => i.slug === "invoices")?.children?.slice(1, 3).map((c) => [c.title, c.slug, c.tabs?.map((t) => t.slug)]);

  it("opens a sub-area on its next page when its first one is blocked (T-2135)", () => {
    expect(invoicePages(without("collections.view", "invoice_notes.view"))).toEqual([
      ["Collections", "invoices/receivables-aging", ["invoices/receivables-aging", "invoices/disputes", "invoices/write-offs"]],
      // One page left: the entry is that page.
      ["Deposits", "invoices/deposits", undefined],
    ]);
  });

  it("drops a sub-area with no page left", () => {
    expect(childSlugs(without("invoice_notes.view", "client_deposits.view"), "invoices")).toEqual(["invoices", "invoices/collections", "invoices/staffing", "invoices/accounting-export"]);
  });

  it("keeps Renewals while one of its two modules is allowed", () => {
    expect(childSlugs(without("client_agreements.view"), "clients")).toContain("clients/renewals");
    expect(childSlugs(without("client_rate_escalations.view"), "clients")).toContain("clients/renewals");
    expect(childSlugs(without("client_agreements.view", "client_rate_escalations.view"), "clients")).not.toContain("clients/renewals");
  });

  it("hides Daily feedback without feedback.view", () => {
    const slugs = (allowed: boolean) =>
      entries(shellNav(navForRole("RECRUITER"), { payslipsOpen: true, platformAdmin: false, can: (module) => allowed || module !== "feedback" })).map((i) => i.slug);
    expect(slugs(true)).toContain("feedback");
    expect(slugs(false)).not.toContain("feedback");
  });

  it("hides My payslips until the setting is known to be on", () => {
    expect(entries(shellNav(navForRole("RECRUITER"), { payslipsOpen: false, platformAdmin: false, can: allowAll })).map((i) => i.slug)).not.toContain("my-payslips");
    expect(entries(shellNav(navForRole("RECRUITER"), { payslipsOpen: true, platformAdmin: false, can: allowAll })).map((i) => i.slug)).toContain("my-payslips");
  });

  it("hides the Platform section outside the platform agency", () => {
    const titles = (platformAdmin: boolean) => shellNav(navForRole("BOSS"), { payslipsOpen: true, platformAdmin, can: allowAll }).sections.map((s) => s.title);
    expect(titles(false)).not.toContain("Platform");
    expect(titles(true)).toContain("Platform");
  });

  it("keeps the footer and each section's toggle flag", () => {
    const nav = shellNav(navForRole("BOSS"), { payslipsOpen: true, platformAdmin: true, can: allowAll });
    expect(nav.footer.map((i) => i.slug)).toEqual(["settings"]);
    expect(nav.sections.filter((s) => !s.collapsible).map((s) => s.title)).toEqual(["Overview"]);
    expect(nav.sections.find((s) => s.title === "More")?.collapsible).toBe(true);
  });

  it("finds My payslips in More, where it moved (T-2393)", () => {
    const nav = shellNav(navForRole("TL"), { payslipsOpen: true, platformAdmin: false, can: allowAll });
    expect(nav.sections.find((s) => s.title === "More")?.items.map((i) => i.slug)).toContain("my-payslips");
    expect(nav.sections.find((s) => s.title === "People")?.items.map((i) => i.slug)).not.toContain("my-payslips");
  });
});

describe("pruneNav", () => {
  const child = (slug: string): NavItem => ({ slug, title: slug, icon: "Settings", purpose: "Test." });
  const nav = {
    sections: [
      { title: "A", items: [{ ...child("m"), children: [child("m"), child("m/x"), child("m/y")] }] },
      { title: "B", items: [child("gone")] },
    ],
    footer: [],
  };

  it("drops a module's sub-menu when one child or none is left", () => {
    const pruned = pruneNav(nav, (i) => i.slug !== "m/x" && i.slug !== "m/y");
    expect(pruned.sections[0]?.items[0]).toEqual(child("m"));
  });

  it("keeps a sub-menu with two children or more", () => {
    expect(childSlugs(pruneNav(nav, (i) => i.slug !== "m/y"), "m")).toEqual(["m", "m/x"]);
  });

  it("drops a section left empty", () => {
    expect(pruneNav(nav, (i) => i.slug !== "gone").sections.map((s) => s.title)).toEqual(["A"]);
  });

  it("leaves the input as it was", () => {
    const before = JSON.stringify(nav);
    pruneNav(nav, () => false);
    expect(JSON.stringify(nav)).toBe(before);
    const beforeTabs = JSON.stringify(tabbed);
    pruneNav(tabbed, () => false);
    pruneNav(tabbed, (i) => i.slug !== "t/b");
    expect(JSON.stringify(tabbed)).toBe(beforeTabs);
  });

  // An entry with a tab row, a module whose two sub-areas have tab rows, and a tab gated by a permission.
  const tabbed = {
    sections: [
      {
        title: "A",
        items: [
          { ...child("t"), tabs: [child("t"), child("t/b"), child("t/c")] },
          {
            ...child("m"),
            children: [
              { ...child("m"), tabs: [child("m"), child("m/drafts")] },
              { ...child("m/x"), tabs: [child("m/x"), { ...child("m/x/secret"), permission: ["accounting", "export"] as const }] },
            ],
          },
        ],
      },
    ],
    footer: [],
  };
  const tabSlugs = (item: NavItem | undefined) => item?.tabs?.map((t) => t.slug);

  it("keeps every tab keep accepts", () => {
    const pruned = pruneNav(tabbed, allowAll);
    expect(tabSlugs(pruned.sections[0]?.items[0])).toEqual(["t", "t/b", "t/c"]);
    expect(pruned.sections[0]?.items[1]?.children?.map(tabSlugs)).toEqual([["m", "m/drafts"], ["m/x", "m/x/secret"]]);
  });

  it("drops a tab keep refuses and keeps the row while two are left", () => {
    const pruned = pruneNav(tabbed, (i) => i.slug !== "t/b");
    expect(tabSlugs(pruned.sections[0]?.items[0])).toEqual(["t", "t/c"]);
  });

  it("drops the tab row when one tab or none is left, and keeps the entry", () => {
    const one = pruneNav(tabbed, (i) => i.slug !== "t/b" && i.slug !== "t/c");
    expect(one.sections[0]?.items[0]).toEqual(child("t"));
    const none = pruneNav(tabbed, (i) => !i.slug.startsWith("t/"));
    expect(none.sections[0]?.items[0]?.tabs).toBeUndefined();
  });

  it("drops a tab without its permission through shellNav, and with it the row of two", () => {
    const can = (module: string, action: string) => !(module === "accounting" && action === "export");
    const pruned = shellNav(tabbed, { payslipsOpen: true, platformAdmin: true, can });
    const area = pruned.sections[0]?.items[1]?.children?.[1];
    expect(area?.slug).toBe("m/x");
    expect(area?.tabs).toBeUndefined();
    expect(tabSlugs(pruned.sections[0]?.items[1]?.children?.[0])).toEqual(["m", "m/drafts"]);
    const allowed = shellNav(tabbed, { payslipsOpen: true, platformAdmin: true, can: allowAll });
    expect(tabSlugs(allowed.sections[0]?.items[1]?.children?.[1])).toEqual(["m/x", "m/x/secret"]);
  });

  it("lets a module left with its first page alone carry that page's tabs", () => {
    const pruned = pruneNav(tabbed, (i) => i.slug !== "m/x");
    const left = pruned.sections[0]?.items[1];
    expect(left?.children).toBeUndefined();
    expect(tabSlugs(left)).toEqual(["m", "m/drafts"]);
  });

  it("gives a module left with another page alone no tabs", () => {
    const only = {
      sections: [{ title: "A", items: [{ ...child("m"), children: [{ ...child("m/x"), tabs: [child("m/x"), child("m/x/y")] }, child("m/z")] }] }],
      footer: [],
    };
    const pruned = pruneNav(only, (i) => i.slug !== "m/z");
    expect(pruned.sections[0]?.items[0]).toEqual(child("m"));
  });
});
