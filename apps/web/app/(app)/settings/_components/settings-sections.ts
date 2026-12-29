import { COMPANY_SETTINGS_READ_ROLES, canManageAppSettings, type Role } from "@fa/shared";

/**
 * Who sees a section (the API enforces it; this only hides): `everyone` is the personal set (T-787, T-788), `owner` the Owner's
 * agency settings, `company` the Owner plus Accounts, who reads the company details and branding (T-1532), `payroll` the
 * Owner plus whoever may view the `payroll_settings` permission module (employer costs and the pay cycle, T-900, T-2135).
 */
export type SettingsAudience = "everyone" | "owner" | "company" | "payroll";

export const SETTINGS_GROUPS = [
  { id: "account", title: "My account" },
  { id: "company", title: "Company" },
  { id: "attendance", title: "Attendance & leave" },
  { id: "hiring", title: "Hiring" },
  { id: "payroll", title: "Payroll" },
  { id: "access", title: "Access & notifications" },
  { id: "data", title: "Data" },
] as const;

export type SettingsGroupId = (typeof SETTINGS_GROUPS)[number]["id"];

/** Every Settings section in sub-menu order (spec `docs/specs/ui-simplification.md` section 6, T-2371, D-22371). The id is the `?section` value. */
export const SETTINGS_SECTIONS = [
  { id: "profile", title: "Your profile", group: "account", audience: "everyone" },
  { id: "password", title: "Change password", group: "account", audience: "everyone" },
  { id: "two-step", title: "Two-step verification", group: "account", audience: "everyone" },
  { id: "security", title: "Devices and sign-ins", group: "account", audience: "everyone" },
  { id: "automation-approvals", title: "Approvals for you", group: "account", audience: "everyone" },
  { id: "notification-sound", title: "Notification sound", group: "account", audience: "everyone" },
  { id: "company", title: "Company details", group: "company", audience: "company" },
  { id: "branding", title: "Agency branding", group: "company", audience: "company" },
  { id: "configuration", title: "Configuration", group: "company", audience: "owner" },
  { id: "leave", title: "Leave policy", group: "attendance", audience: "owner" },
  { id: "shifts", title: "Shifts", group: "attendance", audience: "owner" },
  { id: "attendance-rules", title: "Attendance rules", group: "attendance", audience: "owner" },
  { id: "pipeline-stages", title: "Pipeline stages", group: "hiring", audience: "owner" },
  { id: "rejection-reasons", title: "Rejection reasons", group: "hiring", audience: "owner" },
  { id: "onboarding-owner", title: "Onboarding owner", group: "hiring", audience: "owner" },
  { id: "custom-fields", title: "Custom fields", group: "hiring", audience: "owner" },
  { id: "earnings", title: "Payroll earnings", group: "payroll", audience: "owner" },
  { id: "deductions", title: "Payroll deductions", group: "payroll", audience: "owner" },
  { id: "exceptions", title: "Deduction exceptions", group: "payroll", audience: "owner" },
  { id: "tax", title: "TDS on salary", group: "payroll", audience: "owner" },
  { id: "contributions", title: "Employer contributions", group: "payroll", audience: "payroll" },
  { id: "payroll-cycle", title: "Payroll cycle", group: "payroll", audience: "payroll" },
  { id: "permissions", title: "Permissions", group: "access", audience: "owner" },
  { id: "notification-events", title: "Notification events", group: "access", audience: "owner" },
  { id: "email-log", title: "Email send log", group: "access", audience: "owner" },
  { id: "retention", title: "Data retention", group: "data", audience: "owner" },
  { id: "privacy", title: "Candidate privacy", group: "data", audience: "owner" },
  { id: "integrations", title: "Integrations and webhooks", group: "data", audience: "owner" },
  { id: "automation", title: "Workflow automation", group: "data", audience: "owner" },
  { id: "recovery", title: "Data export and recovery", group: "data", audience: "owner" },
  { id: "migration", title: "Data migration", group: "data", audience: "owner" },
  { id: "elsewhere", title: "Managed elsewhere", group: "data", audience: "owner" },
] as const satisfies readonly { id: string; title: string; group: SettingsGroupId; audience: SettingsAudience }[];

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];
export type SettingsSectionId = SettingsSection["id"];

/** The section `/settings` opens with no `?section`, or with one the role may not see. */
const DEFAULT: SettingsSection = SETTINGS_SECTIONS[0];
export const DEFAULT_SETTINGS_SECTION: SettingsSectionId = DEFAULT.id;

const HASH_PREFIX = "#settings-";

/** Who is looking: the role, and `useCan("payroll_settings", "view")`, which the Owner can take away from Accounts. */
export type SettingsViewer = { role: Role; seesPayroll: boolean };

export function canSeeSettingsSection({ role, seesPayroll }: SettingsViewer, section: { audience: SettingsAudience }): boolean {
  if (section.audience === "everyone" || canManageAppSettings(role)) return true;
  if (section.audience === "payroll") return seesPayroll;
  return section.audience === "company" && COMPANY_SETTINGS_READ_ROLES.some((r) => r === role);
}

export function visibleSettingsSections(viewer: SettingsViewer): SettingsSection[] {
  return SETTINGS_SECTIONS.filter((s) => canSeeSettingsSection(viewer, s));
}

/** The sub-menu: each group with the sections the person sees, in order; a group with none is left out. */
export function visibleSettingsGroups(viewer: SettingsViewer): { id: SettingsGroupId; title: string; sections: SettingsSection[] }[] {
  const sections = visibleSettingsSections(viewer);
  return SETTINGS_GROUPS.map((g) => ({ id: g.id, title: g.title, sections: sections.filter((s) => s.group === g.id) })).filter((g) => g.sections.length > 0);
}

/** The section to show for a `?section` value: the value when the person may see it, else the default (unknown, forbidden or absent). */
export function resolveSettingsSection(viewer: SettingsViewer, value: string | null | undefined): SettingsSection {
  const found = visibleSettingsSections(viewer).find((s) => s.id === value);
  return found ?? DEFAULT;
}

/** An old anchor (`#settings-shifts`) as its section id, or null when the hash is not a known section's anchor. */
export function settingsSectionFromHash(hash: string): SettingsSectionId | null {
  if (!hash.startsWith(HASH_PREFIX)) return null;
  const id = hash.slice(HASH_PREFIX.length);
  return SETTINGS_SECTIONS.find((s) => s.id === id)?.id ?? null;
}

export function settingsSectionHref(id: SettingsSectionId): string {
  return `/settings?section=${id}`;
}

/** Sections that were renamed: the old `?section` value or `#settings-` anchor and where it goes now (T-2424). */
const RENAMED_SECTIONS: Record<string, string> = { "candidate-fields": "/settings?section=custom-fields&entity=CANDIDATE" };

/** Where an old section id now lives, or null when it was not renamed. */
export function renamedSectionHref(id: string | null | undefined): string | null {
  return (id && RENAMED_SECTIONS[id]) || null;
}

/** The `#settings-<id>` anchor of a renamed section as its new href, or null. */
export function renamedSectionFromHash(hash: string): string | null {
  return hash.startsWith(HASH_PREFIX) ? renamedSectionHref(hash.slice(HASH_PREFIX.length)) : null;
}
