import { OFFER_LETTER_EMAIL_BODY, OFFER_LETTER_EMAIL_SUBJECT } from "./offer-letters.js";
import type { Role } from "./roles.js";

/**
 * Agency branding (T-827, F-094, D-690 to D-692): the logo, accent colour, tagline and footer line an
 * agency's invoices print, and the wording of the mails it sends. One set per agency.
 */

/** Who reads the branding and templates: the same people who read the company details. */
export const AGENCY_BRANDING_READ_ROLES = ["BOSS", "ACCOUNTS"] as const satisfies readonly Role[];
/** Who changes them. */
export const AGENCY_BRANDING_WRITE_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canReadAgencyBranding(role: Role): boolean {
  return AGENCY_BRANDING_READ_ROLES.some((r) => r === role);
}

export function canEditAgencyBranding(role: Role): boolean {
  return AGENCY_BRANDING_WRITE_ROLES.some((r) => r === role);
}

/** The logo is a PNG or a JPEG, the two formats an invoice PDF can embed. */
export const LOGO_MIME_TYPES = ["image/png", "image/jpeg"] as const;
export type LogoMimeType = (typeof LOGO_MIME_TYPES)[number];
/** Largest logo file, in bytes (512 KB). */
export const LOGO_MAX_BYTES = 512 * 1024;
/** Widest or tallest logo, in pixels. */
export const LOGO_MAX_DIMENSION = 2000;

/** The accent colour is `#RRGGBB`. */
export const ACCENT_COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;
export const ACCENT_COLOR_MESSAGE = "Enter the colour as # and six hex digits, like #1F4E79.";
export const TAGLINE_MAX = 120;

/** The look a new agency starts with (T-1533, D-812): written into its branding row when it is approved, then its Owner's to change. */
export const PLATFORM_BRANDING_DEFAULT = {
  accentColor: "#1F4E79",
  tagline: "Recruitment, managed.",
} as const;
export const FOOTER_NOTE_MAX = 200;

/** The mails an agency can reword. A new one is an entry here, its default and one `AgencyTemplates` call site in the API. */
export const NOTIFICATION_TEMPLATE_KEYS = [
  "INVOICE_EMAIL",
  "INVOICE_REMINDER_EMAIL",
  "OFFER_LETTER_EMAIL",
  "SCHEDULED_REPORT_EMAIL",
] as const;
export type NotificationTemplateKey = (typeof NOTIFICATION_TEMPLATE_KEYS)[number];

export const NOTIFICATION_TEMPLATE_LABEL: Record<NotificationTemplateKey, string> = {
  INVOICE_EMAIL: "Invoice email",
  INVOICE_REMINDER_EMAIL: "Overdue invoice reminder",
  OFFER_LETTER_EMAIL: "Offer letter email",
  SCHEDULED_REPORT_EMAIL: "Scheduled report email",
};

export const NOTIFICATION_TEMPLATE_PURPOSE: Record<NotificationTemplateKey, string> = {
  INVOICE_EMAIL: "Sent to the client's primary contact with the invoice PDF attached.",
  INVOICE_REMINDER_EMAIL: "Sent to the client's primary contact when an invoice is overdue, with the PDF attached again.",
  OFFER_LETTER_EMAIL: "Sent to the candidate with the offer letter PDF attached.",
  SCHEDULED_REPORT_EMAIL: "Sent to the people on a report schedule with the report file attached.",
};

export const TEMPLATE_SUBJECT_MAX = 150;
export const TEMPLATE_BODY_MAX = 4000;

/** Every name a template may use between double braces, with what it fills in. */
export const TEMPLATE_PLACEHOLDERS = {
  contactName: "The client contact's name",
  agencyName: "Your agency's name",
  invoiceNumber: "The invoice number",
  amount: "The invoice total",
  outstanding: "What is still to be paid",
  dueDate: "The due date",
  candidateName: "The candidate's name",
  designation: "The position offered",
  clientName: "The client the position is with",
  reportTitle: "The report's name",
  fromDate: "The first day the report covers",
  toDate: "The last day the report covers",
  rowCount: "The number of rows, like \"3 rows\"",
} as const;
export type TemplatePlaceholder = keyof typeof TEMPLATE_PLACEHOLDERS;

export const TEMPLATE_PLACEHOLDERS_OF: Record<NotificationTemplateKey, readonly TemplatePlaceholder[]> = {
  INVOICE_EMAIL: ["contactName", "agencyName", "invoiceNumber", "amount", "dueDate"],
  INVOICE_REMINDER_EMAIL: ["contactName", "agencyName", "invoiceNumber", "amount", "outstanding", "dueDate"],
  OFFER_LETTER_EMAIL: ["agencyName", "candidateName", "designation", "clientName"],
  SCHEDULED_REPORT_EMAIL: ["agencyName", "reportTitle", "fromDate", "toDate", "rowCount"],
};

/** The wording an agency has until it writes its own: what the mails said before T-827. */
export const NOTIFICATION_TEMPLATE_DEFAULTS: Record<NotificationTemplateKey, { subject: string; body: string }> = {
  INVOICE_EMAIL: {
    subject: "Invoice {{invoiceNumber}} from {{agencyName}}",
    body: [
      "Hello {{contactName}},",
      "",
      "Please find attached invoice {{invoiceNumber}} from {{agencyName}} for {{amount}}, due on {{dueDate}}.",
      "",
      "If you have a question about it, reply to this email.",
      "",
      "Thank you,",
      "{{agencyName}}",
    ].join("\n"),
  },
  INVOICE_REMINDER_EMAIL: {
    subject: "Reminder: invoice {{invoiceNumber}} from {{agencyName}} is overdue",
    body: [
      "Hello {{contactName}},",
      "",
      "This is a reminder that invoice {{invoiceNumber}} from {{agencyName}} was due on {{dueDate}}. {{outstanding}} of {{amount}} is still to be paid.",
      "",
      "The invoice is attached again. If you have paid it already, reply to this email with the payment details and we will update our records.",
      "",
      "Thank you,",
      "{{agencyName}}",
    ].join("\n"),
  },
  OFFER_LETTER_EMAIL: { subject: OFFER_LETTER_EMAIL_SUBJECT, body: OFFER_LETTER_EMAIL_BODY },
  SCHEDULED_REPORT_EMAIL: {
    subject: "{{reportTitle}} report, {{fromDate}} to {{toDate}}",
    body: [
      "Hello,",
      "",
      "Attached is the {{reportTitle}} report for {{fromDate}} to {{toDate}} ({{rowCount}}).",
      "",
      "You get this email because someone at {{agencyName}} set up a schedule for it in the HRMS. Reply to this email if it should stop.",
      "",
      "Thank you,",
      "{{agencyName}}",
    ].join("\n"),
  },
};

/** Sample values the settings page previews a template with. */
export const TEMPLATE_SAMPLE_VALUES: Record<TemplatePlaceholder, string> = {
  contactName: "Deepa",
  agencyName: "Your agency",
  invoiceNumber: "FA/26-27/0001",
  amount: "INR 42,480.00",
  outstanding: "INR 20,000.00",
  dueDate: "30 Nov 2026",
  candidateName: "Deepa",
  designation: "Senior telecaller",
  clientName: "Deepa Textiles",
  reportTitle: "Recruiter performance",
  fromDate: "26 Oct 2026",
  toDate: "1 Nov 2026",
  rowCount: "12 rows",
};

const PLACEHOLDER = /\{\{\s*(\w+)\s*\}\}/g;

/** `text` with each `{{name}}` replaced by its value; a name with no value is left as written. */
export function renderTemplate(text: string, values: Readonly<Record<string, string>>): string {
  return text.replace(PLACEHOLDER, (whole, name: string) => values[name] ?? whole);
}

export function isNotificationTemplateKey(value: string): value is NotificationTemplateKey {
  return (NOTIFICATION_TEMPLATE_KEYS as readonly string[]).includes(value);
}
