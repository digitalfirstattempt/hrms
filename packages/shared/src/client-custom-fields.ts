import { STAGES, type Stage } from "./stages.js";

/**
 * Per-client submission fields (T-2457, D-22457, CH-27): extra questions the Owner or the client's Manager define for one
 * client (text, number, date or choice; required or not). Staff answer them when they put a candidate forward to one of that
 * client's jobs; the API stores the answers on the submission with a label snapshot. The API and the web share this check.
 */
export const CLIENT_CUSTOM_FIELD_TYPES = ["TEXT", "NUMBER", "DATE", "CHOICE"] as const;
export type ClientCustomFieldType = (typeof CLIENT_CUSTOM_FIELD_TYPES)[number];

export const CLIENT_CUSTOM_FIELD_TYPE_LABEL: Record<ClientCustomFieldType, string> = {
  TEXT: "Text",
  NUMBER: "Number",
  DATE: "Date",
  CHOICE: "Choice",
};

/** What one edit-log row records (T-2457). */
export const CLIENT_CUSTOM_FIELD_EDIT_ACTIONS = ["CREATED", "UPDATED", "ARCHIVED"] as const;
export type ClientCustomFieldEditAction = (typeof CLIENT_CUSTOM_FIELD_EDIT_ACTIONS)[number];

export const CLIENT_CUSTOM_FIELD_EDIT_ACTION_LABEL: Record<ClientCustomFieldEditAction, string> = {
  CREATED: "Added",
  UPDATED: "Changed",
  ARCHIVED: "Removed",
};

/** Most live fields one client holds. */
export const CLIENT_CUSTOM_FIELDS_MAX = 20;
export const CLIENT_CUSTOM_FIELD_LABEL_MAX = 80;
/** Choices of a CHOICE field, and the length of each. */
export const CLIENT_CUSTOM_FIELD_OPTIONS_MAX = 20;
export const CLIENT_CUSTOM_FIELD_OPTION_MAX = 80;
/** Longest answer of any type. */
export const CLIENT_CUSTOM_FIELD_ANSWER_MAX = 500;

/** The 400 `code` when a required answer is missing, and when an answer does not fit its field. */
export const CLIENT_FIELDS_MISSING = "CLIENT_FIELDS_MISSING";
export const CLIENT_FIELDS_INVALID = "CLIENT_FIELDS_INVALID";

/** The part of a field the answer check reads. */
export interface ClientCustomFieldRule {
  id: string;
  label: string;
  type: ClientCustomFieldType;
  options: readonly string[];
  required: boolean;
}

/** Answers keyed by field id; an empty or blank string is no answer. */
export type ClientCustomFieldAnswers = Readonly<Record<string, string | null | undefined>>;

const NUMBER = /^-?\d+(\.\d+)?$/;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar day written `YYYY-MM-DD`. */
function isDay(value: string): boolean {
  const m = DAY.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

/** The trimmed answer, or null when it is missing or blank. */
export function clientFieldAnswer(answers: ClientCustomFieldAnswers, id: string): string | null {
  const value = answers[id];
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/** True when a given (non-blank, trimmed) answer fits the field's type: a plain number, a real day, one of the choices. */
export function clientFieldAnswerFits(field: Pick<ClientCustomFieldRule, "type" | "options">, value: string): boolean {
  if (value.length > CLIENT_CUSTOM_FIELD_ANSWER_MAX) return false;
  switch (field.type) {
    case "TEXT":
      return true;
    case "NUMBER":
      return NUMBER.test(value);
    case "DATE":
      return isDay(value);
    case "CHOICE":
      return field.options.includes(value);
  }
}

/**
 * The fields whose answer is missing (required, no answer) and whose answer does not fit (given but wrong), in the
 * fields' order. Answers to ids not in `fields` (an archived or another client's field) are ignored.
 */
export function clientFieldAnswerProblems(
  fields: readonly ClientCustomFieldRule[],
  answers: ClientCustomFieldAnswers,
): { missing: string[]; invalid: string[] } {
  const missing: string[] = [];
  const invalid: string[] = [];
  for (const field of fields) {
    const value = clientFieldAnswer(answers, field.id);
    if (value === null) {
      if (field.required) missing.push(field.id);
    } else if (!clientFieldAnswerFits(field, value)) {
      invalid.push(field.id);
    }
  }
  return { missing, invalid };
}

/** The sentence for the first missing field, or null. */
export function clientFieldMissingSentence(
  fields: readonly Pick<ClientCustomFieldRule, "id" | "label">[],
  missing: readonly string[],
): string | null {
  const first = fields.find((f) => f.id === missing[0]);
  return first ? `This client needs "${first.label}" before a candidate can be put forward. Fill it in.` : null;
}

/** The sentence for the first answer that does not fit its field, or null. */
export function clientFieldInvalidSentence(
  fields: readonly Pick<ClientCustomFieldRule, "id" | "label" | "type">[],
  invalid: readonly string[],
): string | null {
  const first = fields.find((f) => f.id === invalid[0]);
  if (!first) return null;
  switch (first.type) {
    case "NUMBER":
      return `Enter a number for "${first.label}".`;
    case "DATE":
      return `Enter a date for "${first.label}".`;
    case "CHOICE":
      return `Choose one of the options for "${first.label}".`;
    case "TEXT":
      return `Keep "${first.label}" to ${CLIENT_CUSTOM_FIELD_ANSWER_MAX} characters.`;
  }
}

/**
 * The 409 `code` when an interview is booked for a client whose required questions have no stored answer on the
 * submission (T-2479, D-22479, amends D-22465a). The response carries the missing `fieldIds`.
 */
export const CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW = "CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW";

/**
 * The required live fields with no stored answer (T-2479), in the fields' order. `stored` is the submission's saved
 * answers (`fieldId` and `value`); a blank value is no answer. Optional and archived fields never count.
 */
export function missingRequiredClientAnswers(
  fields: readonly (Pick<ClientCustomFieldRule, "id" | "required"> & { archivedAt?: unknown })[],
  stored: readonly { fieldId: string; value: string }[],
): string[] {
  const answers: Record<string, string> = {};
  for (const a of stored) answers[a.fieldId] = a.value;
  return fields
    .filter((f) => f.required && !f.archivedAt && clientFieldAnswer(answers, f.id) === null)
    .map((f) => f.id);
}

/**
 * What keeps an interview from being booked (T-2519, D-22519, Book1 REQUIREMENTS): the required live fields with no stored
 * answer, else, when the form was never filled, every live field, because every candidate with an interview has a client
 * form. One answer to any question fills a form with no required ones. Empty when the client asks nothing.
 */
export function clientFormGaps(
  fields: readonly (Pick<ClientCustomFieldRule, "id" | "required"> & { archivedAt?: unknown })[],
  stored: readonly { fieldId: string; value: string }[],
): string[] {
  const missing = missingRequiredClientAnswers(fields, stored);
  if (missing.length > 0 || stored.some((a) => a.value.trim() !== "")) return missing;
  return fields.filter((f) => !f.archivedAt).map((f) => f.id);
}

/**
 * The candidate's own details every client form carries (T-2540, D-22533, Book1 REQUIREMENTS): the client tracker shows
 * them beside the client's own questions. Keyed by the candidate's column, with the word a sentence uses.
 */
export const CLIENT_FORM_DETAIL_LABEL = {
  email: "email",
  education: "qualification",
  experienceMonths: "experience",
  dateOfBirth: "date of birth",
} as const;
export type ClientFormDetail = keyof typeof CLIENT_FORM_DETAIL_LABEL;
export const CLIENT_FORM_DETAILS = Object.keys(CLIENT_FORM_DETAIL_LABEL) as ClientFormDetail[];

/** The candidate columns `missingClientFormDetails` reads. */
export interface ClientFormCandidate {
  email: string | null;
  education: string | null;
  experienceMonths: number | null;
  dateOfBirth: Date | string | null;
}

/** The details the candidate does not have yet, in list order. 0 months of experience (a fresher) is an answer. */
export function missingClientFormDetails(candidate: ClientFormCandidate): ClientFormDetail[] {
  return CLIENT_FORM_DETAILS.filter((detail) => {
    const value = candidate[detail];
    return value === null || (typeof value === "string" && value.trim() === "");
  });
}

/** "email, qualification and date of birth". */
export function clientFormDetailList(details: readonly ClientFormDetail[]): string {
  const labels = details.map((d) => CLIENT_FORM_DETAIL_LABEL[d]);
  return labels.length < 2 ? (labels[0] ?? "") : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

/** The stages that say an interview took place, so the client form is due (T-2535, D-22533). */
const AFTER_INTERVIEW_STAGES: readonly Stage[] = ["INTERVIEW_COMPLETED", "SELECTED", "JOINED"];

/**
 * Whether a move by hand skips the booking that asks for the client form (T-2535, D-22533), so the move asks for it: from
 * before Interview scheduled past the interview, or from Dropped with no interview round and no joining. A dropped
 * candidate with either had the form asked for already.
 */
export function moveNeedsClientForm(from: Stage, to: Stage, has: { interviewRound: boolean; joining: boolean }): boolean {
  if (!AFTER_INTERVIEW_STAGES.includes(to)) return false;
  if (from === "DROPPED") return !has.interviewRound && !has.joining;
  return STAGES.indexOf(from) < STAGES.indexOf("INTERVIEW_SCHEDULED");
}

/** The 409 of `moveNeedsClientForm` for a dropped candidate: the form cannot be filled while they are dropped. */
export const DROPPED_CLIENT_FORM_MESSAGE =
  "The client form is not filled. Move the candidate back to an earlier stage, fill it in, then make this move.";

/**
 * The 409 sentence of `clientFormGaps` and `missingClientFormDetails`: the first required field still unanswered, the
 * candidate's missing details, or the form nobody filled; null with no gap.
 */
export function clientFieldsRequiredForInterviewSentence(
  fields: readonly Pick<ClientCustomFieldRule, "id" | "label" | "required">[],
  missing: readonly string[],
  details: readonly ClientFormDetail[] = [],
): string | null {
  const first = fields.find((f) => f.id === missing[0]);
  if (first?.required) return `This client needs "${first.label}" before an interview can be booked. Fill in the client form.`;
  if (details.length > 0) return `The client form needs the candidate's ${clientFormDetailList(details)}. Fill it in before the interview.`;
  return first ? "The client form has no answers yet. Fill it in before an interview can be booked." : null;
}
