import { BadRequestException } from '@nestjs/common';
import { isEmail } from 'class-validator';
import {
  CUSTOM_FIELD_NUMBER_MAX,
  CUSTOM_FIELD_TEXT_MAX,
  CUSTOM_FIELD_TEXTAREA_MAX,
  normalizePhone,
  requiredFieldMessage,
  type CustomFieldEntity,
  type CustomFieldType,
  type CustomFieldValue,
} from '@fa/shared';
import { normalizeEmail } from '../auth/email.js';
import { isRealDay } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';

/** The part of a `custom_fields` row a value is checked against. */
export type FieldDef = {
  id: string;
  entity?: CustomFieldEntity;
  label: string;
  type: CustomFieldType;
  options: string[];
};

/** The stored values: field id to value. */
export type CustomValues = Record<string, CustomFieldValue>;

/** What a request sends: a value, or `null` (or empty text) to clear the field. */
export type CustomChanges = Record<string, CustomFieldValue | null>;

export const FIELD_GONE = 'This field no longer exists.';

/** The values stored in a record's `customFields`; anything that is not a scalar or a list of text (never written) is dropped. */
export function readCustomValues(stored: Prisma.JsonValue): CustomValues {
  const values: CustomValues = {};
  if (!stored || typeof stored !== 'object' || Array.isArray(stored))
    return values;
  for (const [id, value] of Object.entries(stored)) {
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean' ||
      (Array.isArray(value) && value.every((v) => typeof v === 'string'))
    )
      values[id] = value as CustomFieldValue;
  }
  return values;
}

/** The value in its stored form, or one sentence when it does not fit the field. */
function check(
  def: FieldDef,
  value: unknown,
): { clean: CustomFieldValue } | string {
  switch (def.type) {
    case 'TEXT': {
      if (typeof value !== 'string') return `Enter text for ${def.label}.`;
      const text = value.trim();
      if (text.length > CUSTOM_FIELD_TEXT_MAX)
        return `Keep ${def.label} to ${CUSTOM_FIELD_TEXT_MAX} characters.`;
      return { clean: text };
    }
    case 'NUMBER':
      if (typeof value !== 'number' || !Number.isFinite(value))
        return `Enter a number for ${def.label}.`;
      if (Math.abs(value) > CUSTOM_FIELD_NUMBER_MAX)
        return `${def.label} is too large.`;
      return { clean: value };
    case 'DATE':
      if (typeof value !== 'string' || !isRealDay(value))
        return `Enter a real date for ${def.label}, as YYYY-MM-DD.`;
      return { clean: value };
    case 'BOOLEAN':
      if (typeof value !== 'boolean') return `${def.label} must be yes or no.`;
      return { clean: value };
    case 'SELECT':
      if (typeof value !== 'string' || !def.options.includes(value))
        return `Choose one of the listed options for ${def.label}.`;
      return { clean: value };
    case 'TEXTAREA': {
      if (typeof value !== 'string') return `Enter text for ${def.label}.`;
      const text = value.trim();
      if (text.length > CUSTOM_FIELD_TEXTAREA_MAX)
        return `Keep ${def.label} to ${CUSTOM_FIELD_TEXTAREA_MAX} characters.`;
      return { clean: text };
    }
    case 'MULTISELECT': {
      if (
        !Array.isArray(value) ||
        value.some((v) => typeof v !== 'string' || !def.options.includes(v))
      )
        return `Choose only listed options for ${def.label}.`;
      if (new Set(value).size !== value.length)
        return `Choose each option for ${def.label} once.`;
      return { clean: value as string[] };
    }
    case 'URL': {
      if (typeof value !== 'string')
        return `Enter a web link for ${def.label}.`;
      const text = value.trim();
      if (text.length > CUSTOM_FIELD_TEXT_MAX)
        return `Keep ${def.label} to ${CUSTOM_FIELD_TEXT_MAX} characters.`;
      if (!isWebUrl(text))
        return `Enter a web link for ${def.label} that starts with http:// or https://.`;
      return { clean: text };
    }
    case 'EMAIL': {
      if (typeof value !== 'string')
        return `Enter an email address for ${def.label}.`;
      const email = normalizeEmail(value);
      if (email.length > CUSTOM_FIELD_TEXT_MAX || !isEmail(email))
        return `Enter a valid email address for ${def.label}.`;
      return { clean: email };
    }
    case 'PHONE': {
      if (typeof value !== 'string')
        return `Enter a phone number for ${def.label}.`;
      const phone = normalizePhone(value);
      if (phone === null) return `Enter a valid phone number for ${def.label}.`;
      return { clean: phone };
    }
  }
}

/** True for an absolute http or https link with a host and no spaces. */
function isWebUrl(text: string): boolean {
  if (/\s/.test(text)) return false;
  try {
    const url = new URL(text);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.hostname !== ''
    );
  } catch {
    return false;
  }
}

/**
 * Checks `input` (field id to value) against the live field definitions `defs` and returns the values in their stored
 * form (T-845, D-323). `null` and empty text mean "clear". An id that is not a live field, or a value of the wrong
 * type, is a 400 whose `fields` map names `customFields.<id>`, so the form shows each sentence by its input.
 */
export function normalizeCustomChanges(
  defs: FieldDef[],
  input: Record<string, unknown>,
): CustomChanges {
  const byId = new Map(defs.map((d) => [d.id, d]));
  const changes: CustomChanges = {};
  const fields: Record<string, string[]> = {};
  for (const [id, raw] of Object.entries(input)) {
    const def = byId.get(id);
    if (!def) {
      fields[`customFields.${id}`] = [FIELD_GONE];
      continue;
    }
    if (
      raw === null ||
      (typeof raw === 'string' && raw.trim() === '') ||
      (Array.isArray(raw) && raw.length === 0)
    ) {
      changes[id] = null;
      continue;
    }
    const result = check(def, raw);
    if (typeof result === 'string') fields[`customFields.${id}`] = [result];
    else changes[id] = result.clean;
  }
  const messages = Object.values(fields).flat();
  if (messages.length > 0) {
    throw new BadRequestException({
      statusCode: 400,
      message: messages,
      error: 'Bad Request',
      fields,
    });
  }
  return changes;
}

/**
 * Refuses a form save that leaves a required field empty (T-2425a, D-22425a): `values` is what the record would hold
 * after it and `defs` the live fields the caller's role may see. A 400 whose `fields` name each empty one as
 * `customFields.<id>`. A yes or no field answered "no" is filled, and so is a value whose option was removed since.
 */
export function assertRequiredFilled(
  defs: readonly { id: string; label: string; required: boolean }[],
  values: CustomValues,
): void {
  const empty = defs.filter((d) => d.required && !(d.id in values));
  if (empty.length === 0) return;
  throw new BadRequestException({
    statusCode: 400,
    message: empty.map((d) => requiredFieldMessage(d.label)),
    error: 'Bad Request',
    fields: Object.fromEntries(
      empty.map((d) => [
        `customFields.${d.id}`,
        [requiredFieldMessage(d.label)],
      ]),
    ),
  });
}

/** `stored` with `changes` applied: a value sets, `null` removes. Values of archived fields stay. */
export function applyCustomChanges(
  stored: Prisma.JsonValue,
  changes: CustomChanges,
): CustomValues {
  const values = readCustomValues(stored);
  for (const [id, value] of Object.entries(changes)) {
    if (value === null) delete values[id];
    else values[id] = value;
  }
  return values;
}

/** For a merge: the duplicate's values for fields the surviving record has no value for. */
export function adoptedCustomValues(
  survivor: Prisma.JsonValue,
  loser: Prisma.JsonValue,
): CustomValues {
  const have = readCustomValues(survivor);
  const adopted: CustomValues = {};
  for (const [id, value] of Object.entries(readCustomValues(loser))) {
    if (!(id in have)) adopted[id] = value;
  }
  return adopted;
}

/** Read a filter text into the stored form of the field's type, or one sentence when it does not fit (T-986). */
function filterValue(
  def: FieldDef,
  text: string,
): { value: CustomFieldValue } | string {
  switch (def.type) {
    case 'TEXT':
      return { value: text };
    case 'NUMBER': {
      const n = Number(text);
      return text !== '' && Number.isFinite(n)
        ? { value: n }
        : `Enter a number to filter ${def.label}.`;
    }
    case 'DATE':
      return isRealDay(text)
        ? { value: text }
        : `Enter a real date for ${def.label}, as YYYY-MM-DD.`;
    case 'BOOLEAN':
      return text === 'true' || text === 'false'
        ? { value: text === 'true' }
        : `Choose yes or no for ${def.label}.`;
    case 'SELECT':
    case 'MULTISELECT':
      return def.options.includes(text)
        ? { value: text }
        : `Choose one of the listed options for ${def.label}.`;
    case 'TEXTAREA':
    case 'URL':
      return { value: text };
    case 'EMAIL':
      return { value: normalizeEmail(text) };
    case 'PHONE': {
      const phone = normalizePhone(text);
      return phone === null
        ? `Enter a valid phone number for ${def.label}.`
        : { value: phone };
    }
  }
}

/** The digits of a partial phone filter (spaces, dashes, brackets and a plus dropped), or null when it is not only digits. */
function phoneDigits(text: string): string | null {
  const digits = text.replace(/[\s().+-]/g, '');
  return /^\d+$/.test(digits) ? digits : null;
}

function badField(key: string, message: string): BadRequestException {
  return new BadRequestException({
    statusCode: 400,
    message: [message],
    error: 'Bad Request',
    fields: { [key]: [message] },
  });
}

/** The live field a request names, or a 400 naming the query key. */
export function liveFieldOf(
  defs: FieldDef[],
  fieldId: string,
  key: string,
): FieldDef {
  const def = defs.find((d) => d.id === fieldId);
  if (!def) throw badField(key, FIELD_GONE);
  return def;
}

/** One custom-value condition; it fits the `where` of every model with a `customFields` JSON column. */
export type CustomFilterWhere = {
  customFields: {
    path: string[];
    equals?: string | number | boolean;
    string_contains?: string;
    array_contains?: string[];
  };
};

/**
 * The 400 of a list that is sent `customValue` without `customField` (T-986, T-2426); nothing otherwise.
 */
export function assertCustomFilter(query: {
  customField?: string;
  customValue?: string | null;
}): void {
  if (query.customValue && !query.customField)
    throw badField('customField', 'Choose the field to filter by.');
}

/**
 * The `where` for "this custom field has this value" (T-986, D-933; every record kind, T-2426): an exact match, except text, which
 * matches when the stored text contains the typed text (case-sensitive: JSON paths have no case-insensitive mode);
 * a phone matches exactly for a full number and by digits inside it for a partial one.
 * A value of the wrong type is a 400 naming `customValue`.
 */
export function customFilterWhere(
  def: FieldDef,
  text: string,
): CustomFilterWhere {
  const path = [def.id];
  if (def.type === 'PHONE') {
    // A full number matches exactly; a partial one matches the digits inside the stored 10 digits.
    const full = normalizePhone(text.trim());
    if (full !== null) return { customFields: { path, equals: full } };
    const digits = phoneDigits(text.trim());
    if (digits === null)
      throw badField(
        'customValue',
        `Enter the digits of a phone number to filter ${def.label}.`,
      );
    return { customFields: { path, string_contains: digits } };
  }
  const parsed = filterValue(def, text.trim());
  if (typeof parsed === 'string') throw badField('customValue', parsed);
  switch (def.type) {
    case 'TEXT':
    case 'TEXTAREA':
    case 'URL':
      return {
        customFields: { path, string_contains: String(parsed.value) },
      };
    case 'MULTISELECT':
      // The stored list holds the chosen option.
      return { customFields: { path, array_contains: [String(parsed.value)] } };
    default:
      // Only MULTISELECT holds a list, and it is handled above.
      return {
        customFields: {
          path,
          equals: parsed.value as string | number | boolean,
        },
      };
  }
}

/** A stored value as one line of text for an export or a column: yes or no, a list joined by commas. */
export function customValueText(value: CustomFieldValue): string | number {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.join(', ');
  return value;
}

/** Orders two stored values of one field; candidates without a value always come last. */
export function compareCustom(
  a: CustomFieldValue | undefined,
  b: CustomFieldValue | undefined,
  dir: 'asc' | 'desc',
): number {
  if (a === undefined || b === undefined) {
    return a === b ? 0 : a === undefined ? 1 : -1;
  }
  let c: number;
  if (typeof a === 'number' && typeof b === 'number') c = a - b;
  else if (typeof a === 'boolean' && typeof b === 'boolean')
    c = Number(a) - Number(b);
  else c = String(customValueText(a)).localeCompare(String(customValueText(b)));
  return dir === 'asc' ? c : -c;
}

/**
 * The sentence that blocks a submission while required-at-submission fields are empty on the candidate (T-990, D-945),
 * or null when all are filled. A yes/no field answered "no" is filled.
 */
export function missingRequiredSentence(
  required: { id: string; label: string }[],
  stored: Prisma.JsonValue,
): string | null {
  const have = readCustomValues(stored);
  const labels = required.filter((f) => !(f.id in have)).map((f) => f.label);
  if (labels.length === 0) return null;
  const list =
    labels.length === 1
      ? labels[0]
      : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
  return `Fill in ${list} on the candidate before submitting.`;
}
