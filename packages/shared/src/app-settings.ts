import type { Role } from "./roles.js";

/** Who reads and changes the admin-configurable settings (T-740, D-072): the Owner only. */
export const APP_SETTINGS_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canManageAppSettings(role: Role): boolean {
  return APP_SETTINGS_ROLES.some((r) => r === role);
}

/** What one setting is: its kind, default and the words the Configuration screen shows. */
export type SettingDefinition = {
  label: string;
  description: string;
} & (
  | { type: "boolean"; default: boolean }
  | { type: "integer"; default: number; min: number; max: number }
  | {
      type: "choice";
      default: string;
      options: readonly { value: string; label: string }[];
    });

/**
 * The admin-configurable settings (T-740, D-072): the one list of keys, their kind and their default.
 * A key with no row in `app_settings` is at its default here. The API checks every write against its
 * definition and the web app renders the Configuration section from it, so neither copies a key.
 *
 * A task that needs a setting adds ONE entry, in alphabetical order, nothing else in this file:
 *   "payslip.selfService": {
 *     type: "boolean",
 *     default: false,
 *     label: "Staff can open their own payslips",
 *     description: "When off, only the Owner and Accounts see payslips.",
 *   },
 * Keys are `area.name` in camelCase (checked by the spec). Read one in the API with
 * `AppSettingsService.get("payslip.selfService")`: the value's type follows the definition.
 * Never rename or reuse a key: stored values and audit rows are keyed by it.
 */
export const APP_SETTINGS = {
  "assistant.questionsPer10Min": {
    type: "integer",
    default: 20,
    min: 1,
    max: 100,
    label: "AI assistant questions per person per 10 minutes",
    description:
      "How many questions one person may ask the AI assistant in a 10-minute window; the next one is refused with the wait. It resets when the API restarts.",
  },
  "clients.contractAlertDays": {
    type: "integer",
    default: 7,
    min: 1,
    max: 90,
    label: "Contract alert days",
    description:
      "A client contract ending today or within this many days shows \"Contract ends in N days\" on the clients list and in the dashboard alert for the Owner and Managers.",
  },
  "dashboard.revenueChartMonths": {
    type: "integer",
    default: 6,
    min: 3,
    max: 12,
    label: "Revenue chart months",
    description:
      "How many months, this one included, the dashboard revenue chart shows for the Owner and Managers.",
  },
  "interviews.reminderLeadMinutes": {
    type: "integer",
    default: 30,
    min: 5,
    max: 240,
    label: "Interview reminder lead time (minutes)",
    description:
      "A recruiter and their Team Lead get an in-app reminder this many minutes before a scheduled interview starts. Interviews already inside the window when you change it are reminded at their next bell check.",
  },
  "invoices.defaultDueDays": {
    type: "integer",
    default: 30,
    min: 1,
    max: 180,
    label: "Default invoice due days",
    description:
      "An invoice raised with no due date falls due this many days after its invoice date. An invoice already raised keeps the due date it was raised with.",
  },
  "invoices.reminderMinDays": {
    type: "integer",
    default: 3,
    min: 1,
    max: 90,
    label: "Days between invoice reminders",
    description:
      "A reminder for an overdue invoice is refused until this many days have passed since the last one was sent (India calendar days). A failed attempt does not count.",
  },
  "payslip.selfService": {
    type: "boolean",
    default: false,
    label: "Staff can open their own payslips",
    description: "When off, only the Owner and Accounts see payslips.",
  },
  "performance.teamLeadTargets": {
    type: "boolean",
    default: false,
    label: "Team leads get targets, a rank and My performance",
    description:
      "When off, only recruiters have monthly targets and a rank (D-055). When on, the Owner and Managers can set a Team Lead's targets, Team Leads are ranked in their own list (recruiter ranks do not change) and each Team Lead sees their own month.",
  },
  "presence.idleMinutes": {
    type: "integer",
    default: 10,
    min: 1,
    max: 120,
    label: "Idle after (minutes)",
    description:
      "A checked-in person who has sent no request for this many minutes shows as Idle to the Owner, Managers and Team Leads. Someone on a break shows On break instead.",
  },
  "revenue.monthlyTargetRupees": {
    type: "integer",
    default: 0,
    min: 0,
    max: 10_000_000_000,
    label: "Monthly revenue target (₹)",
    description:
      "The Owner's dashboard shows revenue (invoiced, GST included) against this amount in whole rupees. 0 means no target and hides the progress bar.",
  },
  "salary.accountsMayTarget": {
    type: "choice",
    default: "belowManager",
    label: "Whose salary Accounts may set",
    description:
      "The Owner always may, and nobody else sets their own salary. A Manager's scope is unchanged.",
    options: [
      { value: "all", label: "Everyone, the Owner and Managers included" },
      { value: "belowManager", label: "Everyone except the Owner and Managers" },
      { value: "none", label: "No one" },
    ],
  },
} as const satisfies Record<string, SettingDefinition>;

/** `area.name`, camelCase: the shape every registered key has. */
export const APP_SETTING_KEY_PATTERN = /^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$/;

export type AppSettingKey = keyof typeof APP_SETTINGS;

type ValueOf<D extends SettingDefinition> = D extends { type: "boolean" }
  ? boolean
  : D extends { type: "integer" }
    ? number
    : D extends { type: "choice"; options: readonly { value: infer V }[] }
      ? V
      : never;

/** The value type of one key: `boolean`, `number`, or the union of a choice's option values. */
export type AppSettingValue<K extends AppSettingKey = AppSettingKey> = ValueOf<
  (typeof APP_SETTINGS)[K]
>;

export function isAppSettingKey(key: string): key is AppSettingKey {
  return Object.hasOwn(APP_SETTINGS, key);
}

/** `null` when `value` is valid for the definition, else the sentence to show the Owner. */
export function settingValueError(def: SettingDefinition, value: unknown): string | null {
  switch (def.type) {
    case "boolean":
      return typeof value === "boolean" ? null : "Choose on or off.";
    case "integer":
      return typeof value === "number" && Number.isInteger(value) && value >= def.min && value <= def.max
        ? null
        : `Enter a whole number from ${def.min} to ${def.max}.`;
    case "choice":
      return typeof value === "string" && def.options.some((o) => o.value === value)
        ? null
        : `Choose one of: ${def.options.map((o) => o.label).join(", ")}.`;
  }
}
