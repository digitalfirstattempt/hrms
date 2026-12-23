import type { Prisma } from '../generated/prisma/client.js';
import { readCustomValues, type CustomValues } from './custom-fields.js';

/** The parts of a custom field definition the trail keeps (T-2420, D-22407). Never a record's value. */
export type DefinitionRow = {
  label: string;
  type: string;
  options: string[];
  hint: string | null;
  sortOrder: number;
  required: boolean;
  hiddenFromRoles: readonly string[];
  requiredAtSubmission: boolean;
  askOnApplicationForms: boolean;
  archivedAt?: Date | null;
};

/** The definition as the trail stores it: `from` and `to` of every definition change. */
export function definitionSnapshot(row: DefinitionRow): Prisma.InputJsonObject {
  return {
    label: row.label,
    type: row.type,
    options: [...row.options],
    hint: row.hint ?? null,
    sortOrder: row.sortOrder,
    required: row.required,
    hiddenFromRoles: [...row.hiddenFromRoles],
    requiredAtSubmission: row.requiredAtSubmission,
    askOnApplicationForms: row.askOnApplicationForms,
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
  };
}

/**
 * The ids of the fields whose stored value differs between `before` and `after` (T-2420, D-22407): ids only, so the
 * candidate value trail holds no personal data. Sorted, so a row is the same whatever order the request listed them in.
 */
export function changedFieldIds(
  before: Prisma.JsonValue,
  after: CustomValues,
): string[] {
  const old = readCustomValues(before);
  const ids = new Set([...Object.keys(old), ...Object.keys(after)]);
  return [...ids]
    .filter((id) => JSON.stringify(old[id]) !== JSON.stringify(after[id]))
    .sort();
}
