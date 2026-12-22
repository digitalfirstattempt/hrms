import { BadRequestException } from '@nestjs/common';
import {
  CLIENT_CUSTOM_FIELD_TYPES,
  CLIENT_FIELDS_INVALID,
  CLIENT_FIELDS_MISSING,
  CONFIDENTIAL_CLIENT_LABEL,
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

/** Legal endings a question usually leaves out: "worked at Deepa Textiles" names "Deepa Textiles Pvt Ltd". */
const LEGAL_ENDINGS = ['pvt', 'private', 'ltd', 'limited', 'llp', 'inc'];

/**
 * Every place a text names this client, as whole words in any case, with any spacing or punctuation between the words
 * and with or without the legal ending. Whole words only, so a client called "Star" does not turn "Start date" into
 * nonsense that gives the name away. Null when the name has no letter or digit.
 */
function clientNamePattern(name: string): RegExp | null {
  const words: string[] = name.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  while (
    words.length > 1 &&
    LEGAL_ENDINGS.includes(words[words.length - 1].toLowerCase())
  ) {
    words.pop();
  }
  if (words.length === 0) return null;
  const gap = '[^\\p{L}\\p{M}\\p{N}]';
  return new RegExp(
    `(?<![\\p{L}\\p{M}\\p{N}])${words.join(`${gap}*`)}(?:${gap}+(?:${LEGAL_ENDINGS.join('|')}))*(?![\\p{L}\\p{M}\\p{N}])`,
    'giu',
  );
}

/**
 * A confidential client's fields as a vendor may read them (T-2502, D-22502): the client's name in a label or an option
 * reads "Confidential Client". Options stay in order and distinct (a repeat gets a number), so an answer maps back to
 * the real option by its place (`clientFieldAnswerSnapshots`).
 */
export function maskedClientFields<
  T extends Pick<ClientCustomFieldRule, 'label' | 'options'>,
>(
  fields: readonly T[],
  clientName: string,
): (Omit<T, 'options'> & { options: string[] })[] {
  const pattern = clientNamePattern(clientName);
  const mask = (text: string) =>
    pattern ? text.replace(pattern, CONFIDENTIAL_CLIENT_LABEL) : text;
  return fields.map((field) => {
    const options: string[] = [];
    for (const option of field.options) {
      const masked = mask(option);
      let shown = masked;
      for (let n = 2; options.includes(shown); n++) shown = `${masked} (${n})`;
      options.push(shown);
    }
    return { ...field, label: mask(field.label), options };
  });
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
 * `hiddenClientName` is the client's name when the one answering may not know it (a vendor on a confidential job,
 * T-2502): the answers are checked against, and the sentences quote, the masked fields that reader was shown, while the
 * snapshots keep the real label and option for staff.
 */
export function clientFieldAnswerSnapshots(
  fields: readonly ClientCustomFieldRule[],
  answers: ClientCustomFieldAnswers,
  hiddenClientName?: string,
): ClientFieldAnswerSnapshot[] | null {
  const asked: readonly ClientCustomFieldRule[] =
    hiddenClientName === undefined
      ? fields
      : maskedClientFields(fields, hiddenClientName);
  const { missing, invalid } = clientFieldAnswerProblems(asked, answers);
  if (missing.length > 0) {
    throw refusal(
      clientFieldMissingSentence(asked, missing) ?? '',
      CLIENT_FIELDS_MISSING,
      missing,
    );
  }
  if (invalid.length > 0) {
    throw refusal(
      clientFieldInvalidSentence(asked, invalid) ?? '',
      CLIENT_FIELDS_INVALID,
      invalid,
    );
  }
  const stored: ClientFieldAnswerSnapshot[] = [];
  for (const [i, field] of fields.entries()) {
    const value = clientFieldAnswer(answers, field.id);
    if (value !== null) {
      stored.push({
        fieldId: field.id,
        label: field.label,
        type: field.type,
        value:
          field.type === 'CHOICE'
            ? field.options[asked[i].options.indexOf(value)]
            : value,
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
