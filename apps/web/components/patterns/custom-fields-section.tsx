"use client";

import type { CustomFieldEntity } from "@fa/shared";
import { CustomFieldInputs } from "@/components/patterns/custom-field-inputs";
import { useCustomFields } from "@/lib/custom-field-list";
import type { CustomTexts } from "@/lib/custom-fields";

/**
 * The "Additional details" inputs of a form for one record kind (T-2424, D-22407): the live custom fields of `entity`
 * as `CustomFieldInputs`. Renders nothing while loading, on a load error or when the Owner defined no field. `values`
 * is the form's `CustomTexts`; turn it into the request with `customFieldsBody`. The
 * required fields are marked, except on candidates, whose save never refuses one (T-2425a).
 */
export function CustomFieldsSection({ entity, values, onChange, errors }: { entity: CustomFieldEntity; values: CustomTexts; onChange: (id: string, text: string | string[]) => void; errors: Record<string, string> }) {
  const { data } = useCustomFields(entity);
  if (!data || data.items.length === 0) return null;
  return <CustomFieldInputs fields={data.items} texts={values} errors={errors} onChange={onChange} markRequired={entity !== "CANDIDATE"} />;
}
