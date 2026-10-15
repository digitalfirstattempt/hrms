/**
 * Where a lead came from (T-306, D-031): the job portal, social channel or route that brought the
 * person in. The API's Prisma enum `LeadSource` uses this list.
 */
export const LEAD_SOURCES = [
  "NAUKRI",
  "LINKEDIN",
  "INDEED",
  "APNA",
  "WORK_INDIA",
  "SHINE",
  "FOUNDIT",
  "INSTAGRAM",
  "FACEBOOK",
  "WHATSAPP",
  "REFERRAL",
  "WALK_IN",
  "OTHER",
] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

export const LEAD_SOURCE_LABEL: Record<LeadSource, string> = {
  NAUKRI: "Naukri",
  LINKEDIN: "LinkedIn",
  INDEED: "Indeed",
  APNA: "Apna",
  WORK_INDIA: "WorkIndia",
  SHINE: "Shine",
  FOUNDIT: "Foundit",
  INSTAGRAM: "Instagram",
  FACEBOOK: "Facebook",
  WHATSAPP: "WhatsApp",
  REFERRAL: "Referral",
  WALK_IN: "Walk-in",
  OTHER: "Other",
};

/**
 * Whether a lead is still in the inbox or has become a candidate (T-306). Not stored: the API
 * derives it from `leads.candidateId` and filters the list by it (`GET /leads?status=`).
 */
export const LEAD_STATUSES = ["OPEN", "CONVERTED"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const LEAD_STATUS_LABEL: Record<LeadStatus, string> = {
  OPEN: "Open",
  CONVERTED: "Candidate",
};

/** Limits of the CSV lead import (T-308, D-034): the API enforces them and the import sheet states them. */
export const LEAD_IMPORT_MAX_BYTES = 1024 * 1024;
/** `LEAD_IMPORT_MAX_BYTES` in whole megabytes, for sentences such as "must be 1 MB or smaller". */
export const LEAD_IMPORT_MAX_MB = LEAD_IMPORT_MAX_BYTES / (1024 * 1024);
export const LEAD_IMPORT_MAX_ROWS = 500;
