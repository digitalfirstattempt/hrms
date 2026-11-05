import { BadRequestException } from '@nestjs/common';
import {
  CANDIDATE_FIELD_NUMBER_MAX,
  CANDIDATE_FIELD_TEXT_MAX,
  type CandidateFieldType,
  type CandidateFieldValue,
} from '@fa/shared';
import { isRealDay } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';

/** The part of a `candidate_fields` row a value is checked against. */
export type FieldDef = {
  id: string;
  label: string;
  type: CandidateFieldType;
  options: string[];
};

/** The stored values: field id to value. */
export type CustomValues = Record<string, CandidateFieldValue>;

/** What a request sends: a value, or `null` (or empty text) to clear the field. */
export type CustomChanges = Record<string, CandidateFieldValue | null>;

export const FIELD_GONE = 'This field no longer exists.';

/** The values stored in `candidates.customFields`; anything that is not a scalar (never written) is dropped. */
export function readCustomValues(stored: Prisma.JsonValue): CustomValues {
  const values: CustomValues = {};
  if (!stored || typeof stored !== 'object' || Array.isArray(stored))
    return values;
  for (const [id, value] of Object.entries(stored)) {
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    )
      values[id] = value;
  }
  return values;
}

/** The value in its stored form, or one sentence when it does not fit the field. */
function check(
  def: FieldDef,
  value: unknown,
): { clean: CandidateFieldValue } | string {
  switch (def.type) {
    case 'TEXT': {
      if (typeof value !== 'string') return `Enter text for ${def.label}.`;
      const text = value.trim();
      if (text.length > CANDIDATE_FIELD_TEXT_MAX)
        return `Keep ${def.label} to ${CANDIDATE_FIELD_TEXT_MAX} characters.`;
      return { clean: text };
    }
    case 'NUMBER':
      if (typeof value !== 'number' || !Number.isFinite(value))
        return `Enter a number for ${def.label}.`;
      if (Math.abs(value) > CANDIDATE_FIELD_NUMBER_MAX)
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
    if (raw === null || (typeof raw === 'string' && raw.trim() === '')) {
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
