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
    expect(children).not.toContain("invoices/accounting-export");
    expect(children).toContain("invoices/drafts");
    expect(children).toHaveLength(11);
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

  it("keeps the footer and the More flag", () => {
    const nav = shellNav(navForRole("BOSS"), { payslipsOpen: true, platformAdmin: true, can: allowAll });
    expect(nav.footer.map((i) => i.slug)).toEqual(["settings"]);
    expect(nav.sections.find((s) => s.title === "More")?.collapsible).toBe(true);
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
  });
});
