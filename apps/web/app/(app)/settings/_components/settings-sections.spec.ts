import { ROLES, type Role } from "@fa/shared";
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
} from "./settings-sections";

const PERSONAL = ["profile", "password", "two-step", "security", "automation-approvals", "notification-sound"];
const ACCOUNTS_READ = ["branding", "contributions", "payroll-cycle"];
const ids = (role: Role) => visibleSettingsSections(role).map((s) => s.id);
const groupTitles = (role: Role) => visibleSettingsGroups(role).map((g) => g.title);

describe("settings section list (T-2371, spec section 6)", () => {
  it("keeps the 32 sections, each id once, every group used", () => {
    expect(SETTINGS_SECTIONS).toHaveLength(32);
    expect(new Set(SETTINGS_SECTIONS.map((s) => s.id)).size).toBe(32);
    for (const g of SETTINGS_GROUPS) expect(SETTINGS_SECTIONS.some((s) => s.group === g.id)).toBe(true);
  });

  it("lists the groups and their sections in the spec's order", () => {
    expect(visibleSettingsGroups("BOSS").map((g) => [g.title, g.sections.map((s) => s.title)])).toEqual([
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

  it("shows Accounts the personal six plus the three read-only sections, nothing else", () => {
    expect(ids("ACCOUNTS")).toEqual([...PERSONAL, ...ACCOUNTS_READ]);
    expect(groupTitles("ACCOUNTS")).toEqual(["My account", "Company", "Payroll"]);
    expect(visibleSettingsGroups("ACCOUNTS").find((g) => g.id === "company")?.sections.map((s) => s.id)).toEqual(["branding"]);
  });

  it.each(["MANAGER", "TL", "RECRUITER"] as const)("shows %s only the personal six in one group", (role) => {
    expect(ids(role)).toEqual(PERSONAL);
    expect(groupTitles(role)).toEqual(["My account"]);
  });

  it("gives every role the personal sections and only the Owner an owner-only one", () => {
    for (const role of ROLES) {
      expect(ids(role).slice(0, PERSONAL.length)).toEqual(PERSONAL);
      expect(canSeeSettingsSection(role, { audience: "owner" })).toBe(role === "BOSS");
      expect(canSeeSettingsSection(role, { audience: "costs" })).toBe(role === "BOSS" || role === "ACCOUNTS");
      expect(canSeeSettingsSection(role, { audience: "everyone" })).toBe(true);
    }
  });
});

describe("resolveSettingsSection", () => {
  it("opens Your profile by default", () => {
    expect(DEFAULT_SETTINGS_SECTION).toBe("profile");
    expect(resolveSettingsSection("BOSS", null).id).toBe("profile");
    expect(resolveSettingsSection("RECRUITER", undefined).id).toBe("profile");
    expect(resolveSettingsSection("BOSS", "").id).toBe("profile");
  });

  it("opens a section the role sees", () => {
    expect(resolveSettingsSection("BOSS", "shifts").id).toBe("shifts");
    expect(resolveSettingsSection("ACCOUNTS", "payroll-cycle").id).toBe("payroll-cycle");
    expect(resolveSettingsSection("RECRUITER", "two-step").id).toBe("two-step");
  });

  it("falls back to the default for a section the role may not see", () => {
    expect(resolveSettingsSection("ACCOUNTS", "shifts").id).toBe("profile");
    expect(resolveSettingsSection("RECRUITER", "branding").id).toBe("profile");
    expect(resolveSettingsSection("MANAGER", "permissions").id).toBe("profile");
  });

  it("falls back to the default for an unknown id, case and spacing included", () => {
    expect(resolveSettingsSection("BOSS", "nope").id).toBe("profile");
    expect(resolveSettingsSection("BOSS", "Shifts").id).toBe("profile");
    expect(resolveSettingsSection("BOSS", " shifts").id).toBe("profile");
    expect(resolveSettingsSection("BOSS", "settings-shifts").id).toBe("profile");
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
    expect(resolveSettingsSection("RECRUITER", settingsSectionFromHash("#settings-shifts")).id).toBe("profile");
  });
});

describe("custom fields section (T-2424)", () => {
  it("is Owner only and replaces candidate-fields", () => {
    expect(resolveSettingsSection("BOSS", "custom-fields").id).toBe("custom-fields");
    expect(resolveSettingsSection("MANAGER", "custom-fields").id).toBe("profile");
    expect(resolveSettingsSection("BOSS", "candidate-fields").id).toBe("profile");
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
