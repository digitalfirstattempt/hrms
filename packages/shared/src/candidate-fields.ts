import type { Role } from "./roles.js";

/** How a custom candidate field is filled in (T-845, F-112, D-322). The API's Prisma enum `CandidateFieldType` uses this list. */
export const CANDIDATE_FIELD_TYPES = ["TEXT", "NUMBER", "DATE", "BOOLEAN", "SELECT"] as const;
export type CandidateFieldType = (typeof CANDIDATE_FIELD_TYPES)[number];

export const CANDIDATE_FIELD_TYPE_LABEL: Record<CandidateFieldType, string> = {
  TEXT: "Text",
  NUMBER: "Number",
  DATE: "Date",
  BOOLEAN: "Yes or no",
  SELECT: "Choice from a list",
};

/** Who adds, edits and archives the field definitions: the Owner only, they shape every candidate record. */
export const CANDIDATE_FIELD_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canManageCandidateFields(role: Role): boolean {
  return CANDIDATE_FIELD_ROLES.some((r) => r === role);
}

/** The most live fields; a candidate form of dozens of extras is not one anyone fills in. */
export const CANDIDATE_FIELDS_MAX = 30;
export const CANDIDATE_FIELD_LABEL_MAX = 60;
export const CANDIDATE_FIELD_HINT_MAX = 200;
/** Choices of a SELECT field. */
export const CANDIDATE_FIELD_OPTIONS_MAX = 25;
export const CANDIDATE_FIELD_OPTION_MAX = 60;
/** Longest TEXT value. */
export const CANDIDATE_FIELD_TEXT_MAX = 500;
/** A NUMBER value is a finite number with at most this size (either sign). */
export const CANDIDATE_FIELD_NUMBER_MAX = 1_000_000_000_000;

/** One stored custom value: its type follows the field's type (DATE is `YYYY-MM-DD`). */
export type CandidateFieldValue = string | number | boolean;

/** Roles an Owner may hide a field from (T-990, D-945). The Owner always sees every field; Accounts has no candidate forms. */
export const CANDIDATE_FIELD_HIDEABLE_ROLES = ["MANAGER", "TL", "RECRUITER"] as const satisfies readonly Role[];
export type CandidateFieldHideableRole = (typeof CANDIDATE_FIELD_HIDEABLE_ROLES)[number];
