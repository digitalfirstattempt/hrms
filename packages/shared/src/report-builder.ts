import type { CustomFieldEntity } from "./custom-fields.js";
import { INVOICE_STANDINGS, INVOICE_STANDING_LABEL } from "./invoices.js";
import { canSeeRequirementFee } from "./requirements.js";
import type { ReportColumnFormat } from "./reports.js";
import type { Role } from "./roles.js";
import { STAGES, STAGE_LABEL } from "./stages.js";

/**
 * The custom report builder (T-797, F-073): pick a dataset, choose columns, add filters and a date
 * range, download Excel or PDF. Datasets and their columns are this fixed list, never free SQL; the
 * API reads only these columns, applies the caller's data scope to every row and refuses a column
 * the role may not see. Candidate phone, email and pay are deliberately not offered.
 */
export const BUILDER_DATASETS = ["CANDIDATES", "REQUIREMENTS", "SUBMISSIONS", "JOININGS", "INVOICES", "CLIENTS", "VENDORS"] as const;
export type BuilderDataset = (typeof BUILDER_DATASETS)[number];

export const BUILDER_DATASET_LABEL: Record<BuilderDataset, string> = {
  CANDIDATES: "Candidates",
  REQUIREMENTS: "Jobs",
  SUBMISSIONS: "Submissions",
  JOININGS: "Joinings",
  INVOICES: "Invoices",
  CLIENTS: "Clients",
  VENDORS: "Vendors",
};

export const BUILDER_DATASET_PURPOSE: Record<BuilderDataset, string> = {
  CANDIDATES: "People in your candidate database, with who owns each and where they work.",
  REQUIREMENTS: "Job openings for your clients, with status, openings and your own custom fields.",
  SUBMISSIONS: "Candidates put forward for a job, with their pipeline stage.",
  JOININGS: "Joinings that count (candidate at Joined), by joining date.",
  INVOICES: "Tax invoices raised to clients, with what is settled (cash, TDS, credit notes and write-offs) and what is still owed.",
  CLIENTS: "Clients you can see, with their manager and your own client fields. No fee or contact columns.",
  VENDORS: "Partner agencies you work with, with who manages each and your custom vendor fields.",
};

/** What the date range filters on, per dataset: shown next to the From and To dates. */
export const BUILDER_DATE_LABEL: Record<BuilderDataset, string> = {
  CANDIDATES: "Date added",
  REQUIREMENTS: "Date added",
  SUBMISSIONS: "Date submitted",
  JOININGS: "Joining date",
  INVOICES: "Invoice date",
  CLIENTS: "Date added",
  VENDORS: "Date added",
};

export const BUILDER_SEARCH_HINT: Record<BuilderDataset, string> = {
  CANDIDATES: "Search name or code",
  REQUIREMENTS: "Search job, client or location",
  SUBMISSIONS: "Search candidate, job or client",
  JOININGS: "Search candidate, job or client",
  INVOICES: "Search client or invoice number",
  CLIENTS: "Search name or code",
  VENDORS: "Search name or code",
};

/** A dataset's optional extra filter: the allowed values and their labels. `noun` is what the filter is called on screen and in errors. */
export interface BuilderFilter {
  noun: "stage" | "standing";
  values: readonly string[];
  label: Record<string, string>;
}

export const BUILDER_FILTER: Record<BuilderDataset, BuilderFilter | null> = {
  CANDIDATES: null,
  REQUIREMENTS: null,
  SUBMISSIONS: { noun: "stage", values: STAGES, label: STAGE_LABEL },
  // A joining that counts is always at Joined (D-095), so there is nothing to filter by.
  JOININGS: null,
  INVOICES: { noun: "standing", values: INVOICE_STANDINGS, label: INVOICE_STANDING_LABEL },
  CLIENTS: null,
  VENDORS: null,
};

/** The name of the Custom report tab on the Reports page, which sits after the report tabs for the roles that may use the builder. */
export const BUILDER_TAB_LABEL = "Custom report";

/** Who opens the builder: the Owner, and a Manager over their own clients' data. */
export const BUILDER_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canUseReportBuilder(role: Role): boolean {
  return BUILDER_ROLES.some((r) => r === role);
}

/**
 * One offered column. `isAllowed` is the role rule for the column (absent = every builder role may read it);
 * it is the same predicate the rest of the app uses for that column.
 */
export interface BuilderColumn {
  key: string;
  label: string;
  format: ReportColumnFormat;
  /** Ticked when the dataset is first opened. */
  preset: boolean;
  isAllowed?: (role: Role) => boolean;
}

const col = (
  key: string,
  label: string,
  format: ReportColumnFormat,
  preset: boolean,
  isAllowed?: (role: Role) => boolean,
): BuilderColumn => ({ key, label, format, preset, isAllowed });

/** The requirement's own fee follows `canSeeRequirementFee` (D-022), like the requirements list. */
const jobFee = col("jobFee", "Job fee", "MONEY", false, canSeeRequirementFee);

export const BUILDER_COLUMNS: Record<BuilderDataset, readonly BuilderColumn[]> = {
  CANDIDATES: [
    col("code", "Code", "CODE", true),
    col("name", "Name", "TEXT", true),
    col("recruiter", "Recruiter", "TEXT", true),
    col("vendor", "Vendor", "TEXT", false),
    col("currentCompany", "Current company", "TEXT", false),
    col("currentLocation", "Location", "TEXT", true),
    col("experienceMonths", "Experience (months)", "COUNT", false),
    col("noticePeriodDays", "Notice period (days)", "DAYS", false),
    col("education", "Education", "TEXT", false),
    col("added", "Date added", "DATE", true),
  ],
  REQUIREMENTS: [
    col("code", "Job code", "CODE", true),
    col("title", "Job", "TEXT", true),
    col("client", "Client", "TEXT", true),
    col("status", "Status", "TEXT", true),
    col("priority", "Priority", "TEXT", false),
    col("openings", "Openings", "COUNT", true),
    col("location", "Location", "TEXT", false),
    jobFee,
    col("added", "Date added", "DATE", true),
  ],
  SUBMISSIONS: [
    col("candidateCode", "Candidate code", "CODE", false),
    col("candidate", "Candidate", "TEXT", true),
    col("jobCode", "Job code", "CODE", false),
    col("job", "Job", "TEXT", true),
    col("client", "Client", "TEXT", true),
    col("recruiter", "Recruiter", "TEXT", true),
    col("stage", "Stage", "TEXT", true),
    jobFee,
    col("submitted", "Date submitted", "DATE", true),
    col("updated", "Last updated", "DATE", false),
  ],
  JOININGS: [
    col("candidateCode", "Candidate code", "CODE", false),
    col("candidate", "Candidate", "TEXT", true),
    col("jobCode", "Job code", "CODE", false),
    col("job", "Job", "TEXT", true),
    col("client", "Client", "TEXT", true),
    col("recruiter", "Recruiter", "TEXT", true),
    col("joiningDate", "Joining date", "DATE", true),
    jobFee,
  ],
  INVOICES: [
    col("number", "Invoice number", "CODE", true),
    col("client", "Client", "TEXT", true),
    col("invoiceDate", "Invoice date", "DATE", true),
    col("dueDate", "Due date", "DATE", true),
    col("standing", "Standing", "TEXT", true),
    col("subtotal", "Subtotal (before GST)", "MONEY", false),
    col("gst", "GST", "MONEY", false),
    col("total", "Total (incl. GST)", "MONEY", true),
    col("settled", "Paid, TDS and credits", "MONEY", false),
    col("outstanding", "Outstanding", "MONEY", true),
  ],
  // No fee, contact or GSTIN column: the client's money and people are not for a bulk export (T-2421, D-22421).
  CLIENTS: [
    col("code", "Code", "CODE", true),
    col("name", "Name", "TEXT", true),
    col("status", "Status", "TEXT", true),
    col("manager", "Manager", "TEXT", true),
    col("added", "Date added", "DATE", true),
  ],
  // No contact phone, email, GSTIN or payout terms: the vendor's own details stay on the vendor screen (T-2423).
  VENDORS: [
    col("code", "Code", "CODE", true),
    col("name", "Name", "TEXT", true),
    col("city", "City", "TEXT", true),
    col("status", "Status", "TEXT", true),
    col("manager", "Manager", "TEXT", true),
    col("added", "Date added", "DATE", false),
  ],
};

/** The columns this role is offered for a dataset, in display order. A column outside this list is rejected by the API. */
export function builderColumnsFor(role: Role, dataset: BuilderDataset): BuilderColumn[] {
  return BUILDER_COLUMNS[dataset].filter((c) => c.isAllowed?.(role) ?? true);
}

/** The record kind whose live custom fields a dataset offers as columns; a dataset that is not here has none. */
export const BUILDER_CUSTOM_ENTITY: Partial<Record<BuilderDataset, CustomFieldEntity>> = {
  CANDIDATES: "CANDIDATE",
  CLIENTS: "CLIENT",
  VENDORS: "VENDOR",
  REQUIREMENTS: "REQUIREMENT",
};

/** Key prefix of a custom field column (candidates T-986, D-933; clients T-2421; jobs T-2422; vendors T-2423): `cf:<field id>`. */
export const CUSTOM_COLUMN_PREFIX = "cf:";

/** The column for one live custom field of the dataset's record kind: text, never ticked by default. */
export function customBuilderColumn(field: { id: string; label: string }): BuilderColumn {
  return { key: `${CUSTOM_COLUMN_PREFIX}${field.id}`, label: field.label, format: "TEXT", preset: false };
}

/** The most rows one Excel or PDF download holds. A match with more rows is refused (400), never cut short, so the file always equals the preview total. */
export const BUILDER_EXPORT_MAX_ROWS = 5000;

/** Most columns a PDF page holds legibly: past it the API says to use Excel. */
export const BUILDER_PDF_MAX_COLUMNS = 8;

export const BUILDER_EXPORT_FORMATS = ["XLSX", "PDF"] as const;
export type BuilderExportFormat = (typeof BUILDER_EXPORT_FORMATS)[number];

export const BUILDER_EXPORT_LABEL: Record<BuilderExportFormat, string> = { XLSX: "Excel", PDF: "PDF" };
export const BUILDER_EXPORT_EXTENSION: Record<BuilderExportFormat, string> = { XLSX: "xlsx", PDF: "pdf" };

/** Most saved builder reports one person keeps (T-2300, D-22300). */
export const SAVED_BUILDER_REPORTS_MAX = 50;

/** Longest name of a saved builder report. */
export const SAVED_BUILDER_NAME_MAX = 60;

/**
 * Whether a person with `role` may be mailed a saved builder report of `dataset` with these `columnKeys` (T-2300): the role opens the builder
 * and is offered every saved column. A column the role is not offered (a custom candidate field it may not read is checked by the API) never goes to them.
 */
export function canReceiveBuilderReport(role: Role, dataset: BuilderDataset, columnKeys: readonly string[]): boolean {
  if (!canUseReportBuilder(role)) return false;
  const offered = builderColumnsFor(role, dataset);
  return columnKeys.every((key) => key.startsWith(CUSTOM_COLUMN_PREFIX) || offered.some((c) => c.key === key));
}
