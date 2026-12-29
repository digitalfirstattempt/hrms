import type { DataMigrationField } from "@fa/shared";

type NamedField = { id: string; label: string };

/** What a file calls a field: its label without the note in brackets ("Status (active, on hold, closed)" is "Status"). */
const headerOf = (label: string) => label.replace(/\s*\(.*$/, "");

/** The header row of an empty file for one kind of record: every standard field, then the agency's custom fields (T-2428). */
export function migrationTemplateHeaders(fields: readonly Pick<DataMigrationField, "label">[], custom: readonly NamedField[]): string[] {
  return [...fields.map((field) => headerOf(field.label)), ...custom.map((field) => field.label)];
}

/**
 * The custom columns to start with: a header that is a custom field's name (case and outer spaces aside) and fills no
 * standard field in `mapping`. A header fills one field.
 */
export function suggestCustomMapping(custom: readonly NamedField[], headers: readonly string[], mapping: Readonly<Record<string, string>>): Record<string, string> {
  const key = (text: string) => text.trim().toLowerCase();
  const used = new Set(Object.values(mapping));
  const suggested: Record<string, string> = {};
  for (const field of custom) {
    const header = headers.find((h) => !used.has(h) && key(h) === key(field.label));
    if (header === undefined) continue;
    suggested[field.id] = header;
    used.add(header);
  }
  return suggested;
}
