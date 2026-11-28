import { CUSTOM_FIELD_ENTITIES, type CustomFieldEntity } from "@fa/shared";

/** The ids with the one at `index` moved by `delta` places (-1 up, 1 down); the same order when it would leave the list. */
export function movedIds(ids: readonly string[], index: number, delta: -1 | 1): string[] {
  const to = index + delta;
  if (index < 0 || index >= ids.length || to < 0 || to >= ids.length) return [...ids];
  const next = [...ids];
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
}

/** The `?entity` value as a record kind; anything else (absent, unknown, lower case) is Candidates. */
export function entityFromParam(value: string | null | undefined): CustomFieldEntity {
  return CUSTOM_FIELD_ENTITIES.find((e) => e === value) ?? "CANDIDATE";
}
