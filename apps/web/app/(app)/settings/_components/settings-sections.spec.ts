import { ROLES, defaultPermission, type Role } from "@fa/shared";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS_SECTION,
  SETTINGS_GROUPS,
  SETTINGS_SECTIONS,
  canSeeSettingsSection,
  renamedSectionFromHash,
  renamedSectionHref,
  resolveSettingsSection,
  settingsSectionFromHash,
  settingsSectionHref,
  visibleSettingsGroups,
  visibleSettingsSections,
  type SettingsViewer,
} from "./settings-sections";

const PERSONAL = ["profile", "password", "two-step", "security", "automation-approvals", "notification-sound"];
const ACCOUNTS_READ = ["company", "branding", "contributions", "payroll-cycle"];
/** What `useCan("payroll_settings", "view")` answers for the role when the Owner set no override. */
const viewer = (role: Role, seesPayroll = defaultPermission(role, "payroll_settings", "view")): SettingsViewer => ({ role, seesPayroll });
const ids = (role: Role) => visibleSettingsSections(viewer(role)).map((s) => s.id);
const groupTitles = (role: Role) => visibleSettingsGroups(viewer(role)).map((g) => g.title);

describe("settings section list (T-2371, spec section 6)", () => {
  it("keeps the 32 sections, each id once, every group used", () => {
    expect(SETTINGS_SECTIONS).toHaveLength(32);
    expect(new Set(SETTINGS_SECTIONS.map((s) => s.id)).size).toBe(32);
    for (const g of SETTINGS_GROUPS) expect(SETTINGS_SECTIONS.some((s) => s.group === g.id)).toBe(true);
  });

  it("lists the groups and their sections in the spec's order", () => {
    expect(visibleSettingsGroups(viewer("BOSS")).map((g) => [g.title, g.sections.map((s) => s.title)])).toEqual([
      ["My account", ["Your profile", "Change password", "Two-step verification", "Devices and sign-ins", "Approvals for you", "Notification sound"]],
      ["Company", ["Company details", "Agency branding", "Configuration"]],
      ["Attendance & leave", ["Leave policy", "Shifts", "Attendance rules"]],
      ["Hiring", ["Pipeline stages", "Rejection reasons", "Onboarding owner", "Custom fields"]],
      ["Payroll", ["Payroll earnings", "Payroll deductions", "Deduction exceptions", "TDS on salary", "Employer contributions", "Payroll cycle"]],
      ["Access & notifications", ["Permissions", "Notification events", "Email send log"]],
      ["Data", ["Data retention", "Candidate privacy", "Integrations and webhooks", "Workflow automation", "Data export and recovery", "Data migration", "Managed elsewhere"]],
    ]);
  });
});

describe("visible sections per role", () => {
  it("shows the Owner every section", () => {
    expect(ids("BOSS")).toEqual(SETTINGS_SECTIONS.map((s) => s.id));
  });

  it("shows Accounts the personal six plus the four read-only sections, nothing else", () => {
    expect(ids("ACCOUNTS")).toEqual([...PERSONAL, ...ACCOUNTS_READ]);
    expect(groupTitles("ACCOUNTS")).toEqual(["My account", "Company", "Payroll"]);
    expect(visibleSettingsGroups(viewer("ACCOUNTS")).find((g) => g.id === "company")?.sections.map((s) => s.id)).toEqual(["company", "branding"]);
  });

  it.each(["MANAGER", "TL", "RECRUITER"] as const)("shows %s only the personal six in one group", (role) => {
    expect(ids(role)).toEqual(PERSONAL);
    expect(groupTitles(role)).toEqual(["My account"]);
  });

  it("gives every role the personal sections and only the Owner an owner-only one", () => {
    for (const role of ROLES) {
      expect(ids(role).slice(0, PERSONAL.length)).toEqual(PERSONAL);
      expect(canSeeSettingsSection(viewer(role), { audience: "owner" })).toBe(role === "BOSS");
      expect(canSeeSettingsSection(viewer(role), { audience: "company" })).toBe(role === "BOSS" || role === "ACCOUNTS");
      expect(canSeeSettingsSection(viewer(role), { audience: "everyone" })).toBe(true);
    }
  });
});

describe("payroll sections follow payroll_settings.view (T-2135)", () => {
  it("hides both from Accounts when the Owner blocks it, and keeps the company sections", () => {
    const blocked = viewer("ACCOUNTS", false);
    expect(visibleSettingsSections(blocked).map((s) => s.id)).toEqual([...PERSONAL, "company", "branding"]);
    expect(visibleSettingsGroups(blocked).map((g) => g.title)).toEqual(["My account", "Company"]);
    for (const id of ["contributions", "payroll-cycle"]) expect(resolveSettingsSection(blocked, id).id).toBe("profile");
    expect(resolveSettingsSection(blocked, "company").id).toBe("company");
  });

  it("gives the company sections by role, not by the payroll permission", () => {
    expect(canSeeSettingsSection(viewer("MANAGER", true), { audience: "company" })).toBe(false);
    expect(canSeeSettingsSection(viewer("MANAGER", true), { audience: "payroll" })).toBe(true);
    for (const role of ROLES) expect(canSeeSettingsSection(viewer(role), { audience: "payroll" })).toBe(role === "BOSS" || role === "ACCOUNTS");
  });
});

describe("resolveSettingsSection", () => {
  it("opens Your profile by default", () => {
    expect(DEFAULT_SETTINGS_SECTION).toBe("profile");
    expect(resolveSettingsSection(viewer("BOSS"), null).id).toBe("profile");
    expect(resolveSettingsSection(viewer("RECRUITER"), undefined).id).toBe("profile");
    expect(resolveSettingsSection(viewer("BOSS"), "").id).toBe("profile");
  });

  it("opens a section the role sees", () => {
    expect(resolveSettingsSection(viewer("BOSS"), "shifts").id).toBe("shifts");
    expect(resolveSettingsSection(viewer("ACCOUNTS"), "payroll-cycle").id).toBe("payroll-cycle");
    expect(resolveSettingsSection(viewer("RECRUITER"), "two-step").id).toBe("two-step");
  });

  it("falls back to the default for a section the role may not see", () => {
    expect(resolveSettingsSection(viewer("ACCOUNTS"), "shifts").id).toBe("profile");
    expect(resolveSettingsSection(viewer("RECRUITER"), "branding").id).toBe("profile");
    expect(resolveSettingsSection(viewer("MANAGER"), "permissions").id).toBe("profile");
  });

  it("falls back to the default for an unknown id, case and spacing included", () => {
    expect(resolveSettingsSection(viewer("BOSS"), "nope").id).toBe("profile");
    expect(resolveSettingsSection(viewer("BOSS"), "Shifts").id).toBe("profile");
    expect(resolveSettingsSection(viewer("BOSS"), " shifts").id).toBe("profile");
    expect(resolveSettingsSection(viewer("BOSS"), "settings-shifts").id).toBe("profile");
  });
});

describe("old anchors", () => {
  it("maps #settings-<id> to the section id", () => {
    expect(settingsSectionFromHash("#settings-shifts")).toBe("shifts");
    expect(settingsSectionFromHash("#settings-automation-approvals")).toBe("automation-approvals");
    expect(settingsSectionFromHash("#settings-automation")).toBe("automation");
  });

  it("maps every section's old anchor", () => {
    for (const s of SETTINGS_SECTIONS) expect(settingsSectionFromHash(`#settings-${s.id}`)).toBe(s.id);
  });

  it("ignores an empty, foreign or unknown hash", () => {
    expect(settingsSectionFromHash("")).toBeNull();
    expect(settingsSectionFromHash("#")).toBeNull();
    expect(settingsSectionFromHash("#settings-")).toBeNull();
    expect(settingsSectionFromHash("#settings-nope")).toBeNull();
    expect(settingsSectionFromHash("#shifts")).toBeNull();
    expect(settingsSectionFromHash("settings-shifts")).toBeNull();
  });

  it("keeps the role check after the mapping: a forbidden anchor still opens the default", () => {
    expect(resolveSettingsSection(viewer("RECRUITER"), settingsSectionFromHash("#settings-shifts")).id).toBe("profile");
  });
});

describe("custom fields section (T-2424)", () => {
  it("is Owner only and replaces candidate-fields", () => {
    expect(resolveSettingsSection(viewer("BOSS"), "custom-fields").id).toBe("custom-fields");
    expect(resolveSettingsSection(viewer("MANAGER"), "custom-fields").id).toBe("profile");
    expect(resolveSettingsSection(viewer("BOSS"), "candidate-fields").id).toBe("profile");
    expect(settingsSectionFromHash("#settings-candidate-fields")).toBeNull();
  });

  it("redirects the old section and anchor to custom fields for candidates", () => {
    const href = "/settings?section=custom-fields&entity=CANDIDATE";
    expect(renamedSectionHref("candidate-fields")).toBe(href);
    expect(renamedSectionFromHash("#settings-candidate-fields")).toBe(href);
  });

  it("does not redirect other sections", () => {
    for (const v of ["shifts", "", null, undefined]) expect(renamedSectionHref(v)).toBeNull();
    expect(renamedSectionFromHash("#settings-shifts")).toBeNull();
    expect(renamedSectionFromHash("#other")).toBeNull();
  });
});

describe("settingsSectionHref", () => {
  it("links a section by ?section", () => {
    expect(settingsSectionHref("shifts")).toBe("/settings?section=shifts");
    expect(settingsSectionHref("profile")).toBe("/settings?section=profile");
  });
});
