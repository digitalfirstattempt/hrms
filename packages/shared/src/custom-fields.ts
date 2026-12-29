import type { Role } from "./roles.js";

/**
 * Custom fields (T-845, F-112, D-322; generalised to every record kind by T-2419, D-22407). One definition table
 * (`custom_fields`) with an `entity` column; the values ride on each record in a JSON `customFields` column.
 */

/** How a custom field is filled in. The API's Prisma enum `CustomFieldType` uses this list. */
export const CUSTOM_FIELD_TYPES = [
  "TEXT",
  "NUMBER",
  "DATE",
  "BOOLEAN",
  "SELECT",
  "TEXTAREA",
  "MULTISELECT",
  "URL",
  "EMAIL",
  "PHONE",
] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

export const CUSTOM_FIELD_TYPE_LABEL: Record<CustomFieldType, string> = {
  TEXT: "Text",
  NUMBER: "Number",
  DATE: "Date",
  BOOLEAN: "Yes or no",
  SELECT: "Choice from a list",
  TEXTAREA: "Long text",
  MULTISELECT: "Several choices from a list",
  URL: "Web link",
  EMAIL: "Email address",
  PHONE: "Phone number",
};

/** Types whose value is picked from the field's `options`. */
export const CUSTOM_FIELD_CHOICE_TYPES = ["SELECT", "MULTISELECT"] as const satisfies readonly CustomFieldType[];

export function isChoiceFieldType(type: CustomFieldType): boolean {
  return CUSTOM_FIELD_CHOICE_TYPES.some((t) => t === type);
}

/** The record kinds a field can belong to. The Prisma enum `CustomFieldEntity` uses this list. */
export const CUSTOM_FIELD_ENTITIES = ["CANDIDATE", "CLIENT", "REQUIREMENT", "VENDOR"] as const;
export type CustomFieldEntity = (typeof CUSTOM_FIELD_ENTITIES)[number];

export const CUSTOM_FIELD_ENTITY_LABEL: Record<CustomFieldEntity, string> = {
  CANDIDATE: "Candidates",
  CLIENT: "Clients",
  REQUIREMENT: "Jobs",
  VENDOR: "Vendors",
};

/** Who adds, edits, orders and archives the field definitions: the Owner only, they shape every record. */
export const CUSTOM_FIELD_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canManageCustomFields(role: Role): boolean {
  return CUSTOM_FIELD_ROLES.some((r) => r === role);
}

/** The most live fields per entity; a form of dozens of extras is not one anyone fills in. */
export const CUSTOM_FIELDS_MAX_PER_ENTITY = 30;
export const CUSTOM_FIELD_LABEL_MAX = 60;
export const CUSTOM_FIELD_HINT_MAX = 200;
/** Choices of a SELECT or MULTISELECT field. */
export const CUSTOM_FIELD_OPTIONS_MAX = 25;
export const CUSTOM_FIELD_OPTION_MAX = 60;
/** Longest TEXT, URL, EMAIL or PHONE value. */
export const CUSTOM_FIELD_TEXT_MAX = 500;
/** Longest TEXTAREA value. */
export const CUSTOM_FIELD_TEXTAREA_MAX = 2000;
/** A NUMBER value is a finite number with at most this size (either sign). */
export const CUSTOM_FIELD_NUMBER_MAX = 1_000_000_000_000;

/** The sentence by a required field left empty (T-2425a): the API's 400 and the form's own check say the same. */
export function requiredFieldMessage(label: string): string {
  return `Fill in ${label}.`;
}

/** One stored custom value: its type follows the field's type (DATE is `YYYY-MM-DD`, MULTISELECT is a list of options). */
export type CustomFieldValue = string | number | boolean | string[];

/** Roles an Owner may hide a field from (T-990, D-945). The Owner always sees every field; Accounts has no forms with them. */
export const CUSTOM_FIELD_HIDEABLE_ROLES = ["MANAGER", "TL", "RECRUITER"] as const satisfies readonly Role[];
export type CustomFieldHideableRole = (typeof CUSTOM_FIELD_HIDEABLE_ROLES)[number];

// Aliases of the candidate-only names (T-845), kept so existing code compiles.
/** Every type a candidate field can have (the web fills in all of them, T-2419). */
export const CANDIDATE_FIELD_TYPES = CUSTOM_FIELD_TYPES;
export type CandidateFieldType = CustomFieldType;
export const CANDIDATE_FIELD_TYPE_LABEL = CUSTOM_FIELD_TYPE_LABEL;
export const CANDIDATE_FIELD_ROLES = CUSTOM_FIELD_ROLES;
export const canManageCandidateFields = canManageCustomFields;
export const CANDIDATE_FIELDS_MAX = CUSTOM_FIELDS_MAX_PER_ENTITY;
export const CANDIDATE_FIELD_LABEL_MAX = CUSTOM_FIELD_LABEL_MAX;
export const CANDIDATE_FIELD_HINT_MAX = CUSTOM_FIELD_HINT_MAX;
export const CANDIDATE_FIELD_OPTIONS_MAX = CUSTOM_FIELD_OPTIONS_MAX;
export const CANDIDATE_FIELD_OPTION_MAX = CUSTOM_FIELD_OPTION_MAX;
export const CANDIDATE_FIELD_TEXT_MAX = CUSTOM_FIELD_TEXT_MAX;
export const CANDIDATE_FIELD_NUMBER_MAX = CUSTOM_FIELD_NUMBER_MAX;
export type CandidateFieldValue = CustomFieldValue;
export const CANDIDATE_FIELD_HIDEABLE_ROLES = CUSTOM_FIELD_HIDEABLE_ROLES;
export type CandidateFieldHideableRole = CustomFieldHideableRole;
