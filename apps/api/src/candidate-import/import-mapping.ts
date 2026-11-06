import { BadRequestException } from '@nestjs/common';

export const IMPORT_BAD_MAPPING =
  'The column choices could not be read. Choose the columns again.';

/** The mapping JSON checked against a field list and the file's headers: header text per field key, blanks dropped. */
export function parseImportMapping(
  text: string,
  headers: string[],
  fields: readonly { key: string; required: boolean }[],
  needsRequired: string,
): Record<string, string> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new BadRequestException(IMPORT_BAD_MAPPING);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BadRequestException(IMPORT_BAD_MAPPING);
  }
  const keys = fields.map((field) => field.key);
  const mapping: Record<string, string> = {};
  const usedHeaders = new Set<string>();
  for (const [key, header] of Object.entries(value)) {
    if (!keys.includes(key)) throw new BadRequestException(IMPORT_BAD_MAPPING);
    if (typeof header !== 'string' || header === '') continue;
    if (!headers.includes(header)) {
      throw new BadRequestException(
        `The file has no column named "${header}". Choose the columns again.`,
      );
    }
    if (usedHeaders.has(header)) {
      throw new BadRequestException(
        `The column "${header}" is chosen for more than one field.`,
      );
    }
    usedHeaders.add(header);
    mapping[key] = header;
  }
  if (fields.some((field) => field.required && !mapping[field.key])) {
    throw new BadRequestException(needsRequired);
  }
  return mapping;
}

/** A row's fields padded to the header length, so a short row still has one cell per column. */
export const padded = (fields: string[], length: number) =>
  Array.from({ length }, (_, i) => fields[i] ?? '');

/** The trimmed text of each mapped field of one row; a field with no column, or an empty cell, is `''`. */
export function cellsOf<K extends string>(
  fields: string[],
  mapping: Partial<Record<K, string>>,
  headers: string[],
  keys: readonly K[],
): Record<K, string> {
  const cells = {} as Record<K, string>;
  for (const key of keys) {
    const header = mapping[key];
    const at = header === undefined ? -1 : headers.indexOf(header);
    cells[key] = at < 0 ? '' : (fields[at] ?? '').trim();
  }
  return cells;
}
