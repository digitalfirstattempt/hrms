import {
  OFFER_LETTER_EMAIL_BODY,
  OFFER_LETTER_EMAIL_BODY_MAX,
  OFFER_LETTER_EMAIL_PLACEHOLDERS,
  OFFER_LETTER_EMAIL_SUBJECT,
  OFFER_LETTER_EMAIL_SUBJECT_MAX,
  unknownPlaceholders,
} from "./offer-letters.js";
import { INVOICE_PREFIX_PATTERN } from "./invoices.js";
import { DEFAULT_RECRUITER_JOB_CAPACITY, JOB_CAPACITY_MAX, JOB_CAPACITY_MIN } from "./reports.js";
import type { InterviewStatus } from "./interviews.js";
import type { Role } from "./roles.js";

/** Who reads and changes the admin-configurable settings (T-740, D-072): the Owner only. */
export const APP_SETTINGS_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canManageAppSettings(role: Role): boolean {
  return APP_SETTINGS_ROLES.some((r) => r === role);
}

/**
 * The only settings a Manager may also change (T-2309, D-22309, FLOW-032: "Manager configures; recruiter
 * updates"): the line-up sheet's two keys. Every other setting stays Owner-only (D-072).
 */
export const MANAGER_APP_SETTING_KEYS = [
  "interviews.lineupKeepHistory",
  "interviews.lineupStatuses",
] as const;

/** Whether this role may change this one setting: the Owner any key, a Manager only `MANAGER_APP_SETTING_KEYS`. */
export function canChangeAppSetting(role: Role, key: string): boolean {
  if (canManageAppSettings(role)) return true;
  return role === "MANAGER" && MANAGER_APP_SETTING_KEYS.some((k) => k === key);
}

/** What one setting is:its kind, default and the words the Configuration screen shows. */
export type SettingDefinition = {
  label: string;
  description: string;
} & (
  | { type: "boolean"; default: boolean }
  | { type: "integer"; default: number; min: number; max: number }
  | {
      /** Text with a length cap. `placeholders` lists the `{{keys}}` it may name; any other is refused (T-803). */
      type: "text";
      default: string;
      maxLength: number;
      multiline: boolean;
      /** The whole text must match this (T-857); `patternMessage` is the sentence when it does not. */
      pattern?: RegExp;
      patternMessage?: string;
      placeholders?: readonly { key: string; label: string }[];
    }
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
  "assistant.aiEnabled": {
    type: "boolean",
    default: false,
    label: "Write with AI",
    description:
      "When off (the default), job descriptions come from a template, and the dashboard's Focus today card and the team report are worked out by fixed rules from your own counts. The AI assistant page and candidate matching answer that AI is off. Turn it on to let the AI service word and answer them; it also needs the server's AI key.",
  },
  "assistant.questionsPer10Min": {
    type: "integer",
    default: 20,
    min: 1,
    max: 100,
    label: "AI assistant questions per person per 10 minutes",
    description:
      "How many questions one person may ask the AI assistant in a 10-minute window; the next one is refused with the wait. It resets when the API restarts.",
  },
  "clients.allowBothServiceType": {
    type: "boolean",
    default: false,
    label: "Allow the Both services type on a client",
    description:
      "When off, a client cannot be saved with the service type Both (recruitment and payroll staffing); a client already set to Both keeps it. Turn it on to offer Both on the client form.",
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
  "clients.publicInquiries": {
    type: "boolean",
    default: true,
    label: "Public website inquiry form",
    description:
      "When on (the default), anyone with your agency's inquiry form link can send a client inquiry; it is routed like a Website inquiry and starts a prospect. Turn it off to close the form. The link works only once the Owner has made it on Client prospects > Routing.",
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
  "interviews.lineupKeepHistory": {
    type: "boolean",
    default: true,
    label: "Line-up keeps past days as they were",
    description:
      "When on, the line-up counts for days before today include every interview first scheduled (Fresh) or moved (Rescheduled) on that day, whatever its status is now, so completing or cancelling one later does not change a past day. When off, the line-up statuses apply to every day.",
  },
  "interviews.lineupStatuses": {
    type: "choice",
    default: "openAndCompleted",
    label: "Interview statuses the line-up counts",
    description:
      "Which interview statuses feed the line-up sheet and its Fresh, Rescheduled and Total counts (today and later days; past days follow the setting below). Scheduled, Not attended and Completed is the default: an attended round moves from the Interviews tab to the line-up with its post-interview outcome (D-22469), and a missed round waits for a new date.",
    options: [
      { value: "open", label: "Scheduled and Not attended" },
      { value: "scheduledOnly", label: "Scheduled only" },
      { value: "openAndCompleted", label: "Scheduled, Not attended and Completed" },
      { value: "all", label: "Every status, Cancelled included" },
    ],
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
  "invoices.gstRatePercent": {
    type: "choice",
    default: "18",
    label: "GST rate on invoices",
    description:
      "Charged on the subtotal of every invoice raised from now on: half is CGST and half SGST within First Attempt's state, all of it IGST between states. An invoice already raised keeps the rate it was raised with.",
    options: [
      { value: "0", label: "0% (nil rated)" },
      { value: "5", label: "5%" },
      { value: "12", label: "12%" },
      { value: "18", label: "18%" },
      { value: "28", label: "28%" },
    ],
  },
  "invoices.numberPrefix": {
    type: "text",
    default: "FA",
    maxLength: 4,
    multiline: false,
    pattern: INVOICE_PREFIX_PATTERN,
    patternMessage: "Use 1 to 4 capital letters or digits, such as FA.",
    label: "Invoice number prefix",
    description:
      "The start of every invoice number, as in FA/26-27/0001. The serial keeps counting within the financial year when the prefix changes, so there is no gap. An invoice already raised keeps its number.",
  },
  "invoices.staffingNumberPrefix": {
    type: "text",
    default: "SI",
    maxLength: 4,
    multiline: false,
    pattern: INVOICE_PREFIX_PATTERN,
    patternMessage: "Use 1 to 4 capital letters or digits, such as SI.",
    label: "Staffing invoice number prefix",
    description:
      "The start of every staffing invoice number, as in SI/26-27/0001. Staffing invoices count in their own series, apart from placement invoices. Keep it different from the invoice number prefix, so no two invoices share a number. An invoice already raised keeps its number.",
  },
  "invoices.requireApproval": {
    type: "boolean",
    default: false,
    label: "Invoices need approval before they are issued",
    description:
      "When on, an invoice is raised only from an approved draft (Invoices, Drafts): drafted by the Owner or Accounts, approved by the Owner or the client's Manager. Raising an invoice directly is then refused. When off, both ways work.",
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
  "offerLetters.emailSubject": {
    type: "text",
    default: OFFER_LETTER_EMAIL_SUBJECT,
    maxLength: OFFER_LETTER_EMAIL_SUBJECT_MAX,
    multiline: false,
    placeholders: OFFER_LETTER_EMAIL_PLACEHOLDERS,
    label: "Offer letter email: subject",
    description: "The subject line of the email that carries an offer letter to the candidate.",
  },
  "offerLetters.emailText": {
    type: "text",
    default: OFFER_LETTER_EMAIL_BODY,
    maxLength: OFFER_LETTER_EMAIL_BODY_MAX,
    multiline: true,
    placeholders: OFFER_LETTER_EMAIL_PLACEHOLDERS,
    label: "Offer letter email: message",
    description:
      "The note in the email that carries an offer letter's PDF to the candidate. Applies to the next email sent; mails already sent keep their wording.",
  },
  "payroll.fundingAlertDays": {
    type: "integer",
    default: 5,
    min: 1,
    max: 30,
    label: "Funding shortage alert days",
    description:
      "The Owner and Accounts see a shortage alert for a month's payroll from this many days before its payout day, for each client whose funds and promised funding do not cover it.",
  },
  "payroll.fundingPayoutDay": {
    type: "integer",
    default: 7,
    min: 1,
    max: 28,
    label: "Payroll payout day",
    description:
      "The day of the next month on which a work month's salaries are paid out. Payroll funding compares the money received and promised with the month's need by this day.",
  },
  "payroll.requireSecondApprover": {
    type: "boolean",
    default: false,
    label: "Require a second approver on payroll",
    description:
      "When on, the Owner cannot approve for payment a payslip they ran themselves; Accounts or another Owner approves it. When off, the Owner may approve their own run.",
  },
  "payslip.selfService": {
    type: "boolean",
    default: false,
    label: "Staff can open their own payslips",
    description: "When off, only the Owner and Accounts see payslips.",
  },
  "performance.pointsPerInterview": {
    type: "integer",
    default: 2,
    min: 0,
    max: 1000,
    label: "Points per interview",
    description:
      "Points one interview scheduled in the month adds to a person's monthly score on the leaderboard and My performance (cancelled rounds do not count). 0 means interviews earn nothing. A change applies to the next score shown, for any month.",
  },
  "performance.pointsPerJoining": {
    type: "integer",
    default: 10,
    min: 0,
    max: 1000,
    label: "Points per joining",
    description:
      "Points one joining dated in the month adds to a person's monthly score. 0 means joinings earn nothing. A change applies to the next score shown, for any month.",
  },
  "performance.pointsPerSelection": {
    type: "integer",
    default: 5,
    min: 0,
    max: 1000,
    label: "Points per selection",
    description:
      "Points one submission moved to Selected in the month adds to a person's monthly score. 0 means selections earn nothing. A change applies to the next score shown, for any month.",
  },
  "performance.pointsPerSubmission": {
    type: "integer",
    default: 1,
    min: 0,
    max: 1000,
    label: "Points per submission",
    description:
      "Points one submission put forward in the month adds to a person's monthly score. 0 means submissions earn nothing. A change applies to the next score shown, for any month.",
  },
  "performance.teamLeadTargets": {
    type: "boolean",
    default: false,
    label: "Team leads get targets, a rank and My performance",
    description:
      "When off, only recruiters have monthly targets and a rank (D-055). When on, the Owner and Managers can set a Team Lead's targets, Team Leads are ranked in their own list (recruiter ranks do not change) and each Team Lead sees their own month.",
  },
  "attendance.activeHoursTargetMinutes": {
    type: "integer",
    default: 420,
    min: 0,
    max: 1440,
    label: "Daily active-hours target (minutes)",
    description:
      "Minutes a person should work in a day, breaks taken out (D-156). A checked-out day under it raises a shortfall their manager is told about, and approves (the day counts as a half day) or rejects. The default is 7 hours (420) on an 8 hour shift. 0 turns the target off.",
  },
  "attendance.lateGraceMinutes": {
    type: "integer",
    default: 0,
    min: 0,
    max: 240,
    label: "Late mark grace (minutes)",
    description:
      "Minutes after the shift start a check-in still counts as on time (T-2149, NEW-018). A check-in later than this is marked late with all its minutes after the start. 0 means any minute after the start is late, as before. Departments, employee groups and single employees can have their own value (Attendance rules).",
  },
  "attendance.halfDayThresholdMinutes": {
    type: "integer",
    default: 0,
    min: 0,
    max: 1440,
    label: "Half-day threshold (minutes)",
    description:
      "A checked-out day with fewer worked minutes than this (breaks taken out) counts as a half day (T-2190, D-22190), next to an approved shortfall. 0 means half the person's shift; a person with no shift then has no threshold. Departments, employee groups and single employees can have their own value (Attendance rules).",
  },
  "attendance.lunchAllowanceMinutes": {
    type: "integer",
    default: 30,
    min: 0,
    max: 240,
    label: "Lunch break allowance (minutes)",
    description:
      "Minutes of lunch break a person may take in a day. Lunch past it shows as excess break time on the day, for the person and their lead. 0 means no allowance is checked.",
  },
  "attendance.teaAllowanceMinutes": {
    type: "integer",
    default: 10,
    min: 0,
    max: 240,
    label: "Tea break allowance (minutes)",
    description:
      "Minutes of tea break a person may take in a day. Tea past it shows as excess break time on the day, for the person and their lead. 0 means no allowance is checked.",
  },
  "presence.idleMinutes": {
    type: "integer",
    default: 5,
    min: 1,
    max: 120,
    label: "Idle after (minutes)",
    description:
      "A checked-in person who has sent no request for this many minutes shows as Idle to the Owner, Managers and Team Leads. Someone on a break shows On break instead. It is also how long the web app waits with no keyboard, mouse or touch input before it starts an automatic break, which ends at the next input and is taken out of the day's hours (D-156).",
  },
  "reports.recruiterJobCapacity": {
    type: "integer",
    default: DEFAULT_RECRUITER_JOB_CAPACITY,
    min: JOB_CAPACITY_MIN,
    max: JOB_CAPACITY_MAX,
    label: "Open jobs one recruiter works at once",
    description:
      "The workload capacity of every team lead and recruiter who has no capacity of their own (set one on Reports > Workload). The workload report measures load against it, and the assign picker suggests the person with the most room and warns before taking someone past it.",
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
  "sla.feedbackHours": {
    type: "integer",
    default: 24,
    min: 1,
    max: 720,
    label: "Interview feedback SLA (hours)",
    description:
      "How long after an interview starts its outcome should be recorded. Past it the interview shows as breached on the SLA tracker and the recruiter and Team Lead are told.",
  },
  "sla.joiningDays": {
    type: "integer",
    default: 30,
    min: 1,
    max: 180,
    label: "Joining SLA (days)",
    description:
      "How long a selected candidate may take to join, in calendar time (Sundays and holidays count) from the moment they were moved to Selected. Past it the placement shows as breached on the SLA tracker.",
  },
  "privacy.candidateRetentionDays": {
    type: "integer",
    default: 730,
    min: 90,
    max: 3650,
    label: "Candidate review after (days)",
    description:
      "A candidate nobody has touched for this many days, with no consent recorded in that time, appears in the Owner's privacy review list. Nothing is deleted by itself: the Owner decides, case by case.",
  },
  "sla.shortlistHours": {
    type: "integer",
    default: 72,
    min: 1,
    max: 720,
    label: "Shortlist SLA (hours)",
    description:
      "How long the client's shortlist decision should take after a CV is submitted. Past it the submission shows as breached on the SLA tracker.",
  },
  "vendorVisibility.enabled": {
    type: "boolean",
    default: false,
    label: "Priority access to published jobs for top vendors",
    description:
      "When on, a job published to every vendor reaches vendors who meet the success rate below at once, and every other vendor after the head start. Jobs shared with a vendor by name are never held back. Staff can override any job. Off: every vendor sees a published job at once.",
  },
  "vendorVisibility.headStartHours": {
    type: "integer",
    default: 24,
    min: 1,
    max: 168,
    label: "Head start for priority vendors (hours)",
    description:
      "How long after a job is published only priority vendors see it. Counted from the moment of publication.",
  },
  "vendorVisibility.minSuccessPercent": {
    type: "integer",
    default: 20,
    min: 0,
    max: 100,
    label: "Priority: minimum success rate (%)",
    description:
      "A vendor is priority when placed candidates divided by supplied candidates, the success rate on the Vendor performance page, reaches this percentage over all its time with us.",
  },
  "vendorVisibility.minSupplied": {
    type: "integer",
    default: 5,
    min: 1,
    max: 1000,
    label: "Priority: minimum candidates supplied",
    description:
      "A vendor needs at least this many supplied candidates to be priority, so one lucky placement does not decide.",
  },
  "vendors.publicRegistration": {
    type: "boolean",
    default: true,
    label: "Public vendor registration page",
    description:
      "When on (the default), anyone with your agency's public registration page link can register as a vendor; each registration waits in Onboarding for review. Turn it off to close the page. Shared registration links are not affected.",
  },
} as const satisfies Record<string, SettingDefinition>;

/** `area.name`, camelCase: the shape every registered key has. */
export const APP_SETTING_KEY_PATTERN = /^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$/;

export type AppSettingKey = keyof typeof APP_SETTINGS;

type ValueOf<D extends SettingDefinition> = D extends { type: "boolean" }
  ? boolean
  : D extends { type: "integer" }
    ? number
    : D extends { type: "text" }
      ? string
      : D extends { type: "choice"; options: readonly { value: infer V }[] }
        ? V
        : never;

/** The value type of one key: `boolean`, `number`, `string` for text, or the union of a choice's option values. */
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
    case "text":
      return textError(def, value);
    case "choice":
      return typeof value === "string" && def.options.some((o) => o.value === value)
        ? null
        : `Choose one of: ${def.options.map((o) => o.label).join(", ")}.`;
  }
}

function textError(def: Extract<SettingDefinition, { type: "text" }>, value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return "Enter some text.";
  if (value.length > def.maxLength) return `Use at most ${def.maxLength} characters.`;
  if (!def.multiline && /[\r\n]/.test(value)) return "Use one line.";
  if (def.pattern && !def.pattern.test(value)) return def.patternMessage ?? "Enter the text in the right form.";
  if (def.placeholders) {
    const allowed = def.placeholders.map((p) => p.key);
    const unknown = unknownPlaceholders(value, allowed);
    if (unknown.length > 0) {
      const names = (keys: readonly string[]) => keys.map((k) => `{{${k}}}`).join(", ");
      return `Unknown placeholder ${names(unknown)}. Use only ${names(allowed)}.`;
    }
  }
  return null;
}

/** The interview statuses each `interviews.lineupStatuses` choice counts (T-1764, Excel FLOW-032). */
export const LINEUP_STATUS_SETS: Record<
  Extract<AppSettingValue<"interviews.lineupStatuses">, string>,
  readonly InterviewStatus[]
> = {
  open: ["SCHEDULED", "NO_SHOW"],
  scheduledOnly: ["SCHEDULED"],
  openAndCompleted: ["SCHEDULED", "NO_SHOW", "COMPLETED"],
  all: ["SCHEDULED", "NO_SHOW", "COMPLETED", "CANCELLED"],
};
