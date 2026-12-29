import type { Role } from "./roles.js";
import { CANDIDATE_IMPORT_FIELDS } from "./candidate-import.js";

/** Agency data migration (T-870, F-137, D-342 to D-344): the Owner moves an existing CRM or ATS export in, one entity at a time. */
export const DATA_MIGRATION_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canMigrateData(role: Role): boolean {
  return DATA_MIGRATION_ROLES.some((r) => r === role);
}

/** The longest reason an Owner gives when undoing a run (T-1031, D-500); the database CHECK repeats it. */
export const DATA_MIGRATION_UNDO_REASON_MAX = 500;

/** What a file holds. The order is the order to import in: a job names a client, so clients come first. */
export const DATA_MIGRATION_ENTITIES = ["CLIENT", "REQUIREMENT", "CANDIDATE"] as const;
export type DataMigrationEntity = (typeof DATA_MIGRATION_ENTITIES)[number];

export const DATA_MIGRATION_ENTITY_LABEL: Record<DataMigrationEntity, string> = {
  CLIENT: "Clients",
  REQUIREMENT: "Jobs",
  CANDIDATE: "Candidates",
};

/** What happened to one source row. */
export const DATA_MIGRATION_OUTCOMES = ["CREATED", "UPDATED", "SKIPPED", "FAILED"] as const;
export type DataMigrationOutcome = (typeof DATA_MIGRATION_OUTCOMES)[number];

export const DATA_MIGRATION_OUTCOME_LABEL: Record<DataMigrationOutcome, string> = {
  CREATED: "Created",
  UPDATED: "Updated",
  SKIPPED: "Skipped",
  FAILED: "Failed",
};

/** The longest id a source system may give a row. */
export const DATA_MIGRATION_EXTERNAL_ID_MAX = 100;

export type DataMigrationField = {
  readonly key: string;
  readonly label: string;
  readonly required: boolean;
  /** Header spellings matched (lower case, letters and digits only) when a mapping is suggested. */
  readonly aliases: readonly string[];
};

/**
 * The column that names who the record starts with (T-1029, D-396): the email of an active person. A client takes an active
 * Manager or the Owner, a candidate an active person who may own candidates. Left unmapped or empty, the Owner keeps it.
 */
const owner = (label: string, aliases: readonly string[]): DataMigrationField => ({
  key: "ownerEmail",
  label,
  required: false,
  aliases,
});

const EXTERNAL_ID: DataMigrationField = {
  key: "externalId",
  label: "Id in the old system",
  required: true,
  aliases: ["id", "idintheoldsystem", "externalid", "sourceid", "recordid", "uniqueid", "oldid", "crmid", "atsid"],
};

/** The fields a column can fill, per entity, in the order the mapping step lists them. A candidate file takes every field of the candidate import (T-840). */
export const DATA_MIGRATION_FIELDS: Record<DataMigrationEntity, readonly DataMigrationField[]> = {
  CLIENT: [
    EXTERNAL_ID,
    { key: "name", label: "Client name", required: true, aliases: ["name", "clientname", "company", "companyname", "account", "accountname", "organisation", "organization"] },
    { key: "status", label: "Status (active, on hold, closed)", required: false, aliases: ["status", "clientstatus", "accountstatus"] },
    { key: "industry", label: "Industry", required: false, aliases: ["industry", "sector", "vertical"] },
    { key: "gstin", label: "GSTIN", required: false, aliases: ["gstin", "gst", "gstno", "gstnumber"] },
    { key: "address", label: "Address", required: false, aliases: ["address", "streetaddress", "billingaddress"] },
    { key: "city", label: "City", required: false, aliases: ["city", "town", "location"] },
    { key: "state", label: "State", required: false, aliases: ["state", "province"] },
    owner("Manager's email (an active Manager or the Owner)", ["manageremail", "managersemail", "accountmanageremail", "managermail", "relationshipmanageremail"]),
  ],
  REQUIREMENT: [
    EXTERNAL_ID,
    { key: "clientExternalId", label: "Client id in the old system", required: true, aliases: ["clientid", "clientidintheoldsystem", "clientexternalid", "accountid", "companyid", "customerid"] },
    { key: "title", label: "Job title", required: true, aliases: ["title", "jobtitle", "position", "role", "designation", "requirement", "jobname"] },
    { key: "openings", label: "Openings", required: false, aliases: ["openings", "vacancies", "positions", "headcount", "noofpositions", "count"] },
    { key: "status", label: "Status (open, on hold, closed)", required: false, aliases: ["status", "jobstatus", "requirementstatus"] },
    { key: "priority", label: "Priority (low, medium, high)", required: false, aliases: ["priority", "urgency"] },
    { key: "location", label: "Location", required: false, aliases: ["location", "joblocation", "city", "worklocation"] },
    { key: "description", label: "Job description", required: false, aliases: ["description", "jobdescription", "jd", "details", "notes"] },
  ],
  CANDIDATE: [
    EXTERNAL_ID,
    ...CANDIDATE_IMPORT_FIELDS,
    { key: "jobExternalId", label: "Job id in the old system (adds the candidate to that job)", required: false, aliases: ["jobid", "jobidintheoldsystem", "requirementid", "jobexternalid", "positionid", "vacancyid", "openingid"] },
    { key: "stage", label: "Stage on that job (Interested, CV submitted, Screening, Interview scheduled, Interview completed, Selected, Dropped)", required: false, aliases: ["stage", "stageonthatjob", "pipelinestage", "jobstage", "candidatestage", "submissionstage"] },
    owner("Owner's email (an active Manager, Team Lead or Recruiter)", ["owneremail", "ownersemail", "ownermail", "recruiteremail", "assignedtoemail", "assigneeemail"]),
  ],
};
