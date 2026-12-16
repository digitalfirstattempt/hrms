import { customValueLabel, type CustomFieldDef, type CustomValues } from "@/lib/custom-fields";

/**
 * How many of the agency's candidate custom fields the list shows as columns (Book1 Candidates sheet: Product and
 * other agency-specific columns, D-22475 line 1). The first ones in the Owner's order; the rest stay on the profile.
 */
export const LIST_CUSTOM_COLUMNS_MAX = 3;

/** The custom fields shown as list columns: the live fields in their set order, at most `LIST_CUSTOM_COLUMNS_MAX`. */
export function listCustomColumns<F extends CustomFieldDef>(fields: readonly F[] | undefined): F[] {
  return (fields ?? []).slice(0, LIST_CUSTOM_COLUMNS_MAX);
}

/** One cell's text: the stored value as the profile prints it, or `null` for none. */
export function customColumnText(field: CustomFieldDef, values: CustomValues | undefined): string | null {
  return customValueLabel(field, values?.[field.id]);
}
