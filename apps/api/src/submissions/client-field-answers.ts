import { BadRequestException } from '@nestjs/common';
import {
  CLIENT_CUSTOM_FIELD_TYPES,
  CLIENT_FIELDS_INVALID,
  CLIENT_FIELDS_MISSING,
  clientFieldAnswer,
  clientFieldAnswerProblems,
  clientFieldInvalidSentence,
  clientFieldMissingSentence,
  type ClientCustomFieldAnswers,
  type ClientCustomFieldRule,
  type ClientCustomFieldType,
} from '@fa/shared';

/** One stored answer: the field's label and type copied when it was given, so it still reads after the field changes. */
export interface ClientFieldAnswerSnapshot {
  fieldId: string;
  label: string;
  type: ClientCustomFieldType;
  value: string;
}

function refusal(
  sentence: string,
  code: string,
  fieldIds: string[],
): BadRequestException {
  return new BadRequestException({
    statusCode: 400,
    message: [sentence],
    error: 'Bad Request',
    code,
    fieldIds,
    fields: { clientFieldAnswers: [sentence] },
  });
}

/**
 * Checks the answers to a client's live submission fields (T-2457, D-22457) and returns what to store: one snapshot per
 * answered field in form order, or null when nothing was answered. A missing required answer is a 400
 * `CLIENT_FIELDS_MISSING` and an answer that does not fit its type a 400 `CLIENT_FIELDS_INVALID`, each with the
 * `fieldIds`. Answers to ids that are not live fields of this client (archived, another client's) are ignored.
 */
export function clientFieldAnswerSnapshots(
  fields: readonly ClientCustomFieldRule[],
  answers: ClientCustomFieldAnswers,
): ClientFieldAnswerSnapshot[] | null {
  const { missing, invalid } = clientFieldAnswerProblems(fields, answers);
  if (missing.length > 0) {
    throw refusal(
      clientFieldMissingSentence(fields, missing) ?? '',
      CLIENT_FIELDS_MISSING,
      missing,
    );
  }
  if (invalid.length > 0) {
    throw refusal(
      clientFieldInvalidSentence(fields, invalid) ?? '',
      CLIENT_FIELDS_INVALID,
      invalid,
    );
  }
  const stored: ClientFieldAnswerSnapshot[] = [];
  for (const field of fields) {
    const value = clientFieldAnswer(answers, field.id);
    if (value !== null) {
      stored.push({
        fieldId: field.id,
        label: field.label,
        type: field.type,
        value,
      });
    }
  }
  return stored.length > 0 ? stored : null;
}

function isSnapshot(item: unknown): item is ClientFieldAnswerSnapshot {
  if (typeof item !== 'object' || item === null) return false;
  const row = item as Record<string, unknown>;
  return (
    typeof row.fieldId === 'string' &&
    typeof row.label === 'string' &&
    typeof row.value === 'string' &&
    (CLIENT_CUSTOM_FIELD_TYPES as readonly unknown[]).includes(row.type)
  );
}

/** The stored answers of a submission as a list; null or anything malformed reads as none. */
export function clientFieldAnswersOf(
  stored: unknown,
): ClientFieldAnswerSnapshot[] {
  if (!Array.isArray(stored)) return [];
  return stored.filter(isSnapshot).map((a) => ({
    fieldId: a.fieldId,
    label: a.label,
    type: a.type,
    value: a.value,
  }));
}

/**
 * The answers to store after the client form is filled again (T-2465): the new snapshots of the live fields, then the
 * earlier answers to fields that are no longer live (archived since), so editing the form never loses them.
 */
export function mergedClientFieldAnswers(
  fields: readonly ClientCustomFieldRule[],
  fresh: readonly ClientFieldAnswerSnapshot[],
  before: readonly ClientFieldAnswerSnapshot[],
): ClientFieldAnswerSnapshot[] {
  const live = new Set(fields.map((f) => f.id));
  return [...fresh, ...before.filter((a) => !live.has(a.fieldId))];
}

const quoted = (value: string | undefined) =>
  value === undefined ? 'blank' : `"${value}"`;

/**
 * The candidate note of a client form change (T-2465): each field whose answer changed, with the answer before and after,
 * in form order (a removed answer last). Null when nothing changed.
 */
export function clientFormChangeNote(
  job: string,
  before: readonly ClientFieldAnswerSnapshot[],
  after: readonly ClientFieldAnswerSnapshot[],
): string | null {
  const old = new Map(before.map((a) => [a.fieldId, a]));
  const now = new Map(after.map((a) => [a.fieldId, a]));
  const changes: string[] = [];
  for (const a of after) {
    const was = old.get(a.fieldId)?.value;
    if (was !== a.value) {
      changes.push(`${a.label}: ${quoted(was)} → ${quoted(a.value)}`);
    }
  }
  for (const b of before) {
    if (!now.has(b.fieldId)) {
      changes.push(`${b.label}: ${quoted(b.value)} → blank`);
    }
  }
  if (changes.length === 0) return null;
  return `Client form updated for ${job}. ${changes.join('; ')}.`;
}
