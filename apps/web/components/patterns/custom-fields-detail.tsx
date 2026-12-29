"use client";

import type { CustomFieldEntity } from "@fa/shared";
import { useCustomFields } from "@/lib/custom-field-list";
import { customValueLabel, type CustomValues } from "@/lib/custom-fields";

/**
 * The custom values of one record as label and value rows (T-2424, D-22407): one row per live field of `entity` that has a
 * value; empty fields are left out and nothing renders, `title` included, when no row is left. `values` is the record's
 * `customFields`.
 */
export function CustomFieldsDetail({ entity, values, title }: { entity: CustomFieldEntity; values: CustomValues | undefined; title?: string }) {
  const { data } = useCustomFields(entity);
  const rows = (data?.items ?? []).flatMap((field) => {
    const label = customValueLabel(field, values?.[field.id]);
    return label === null || label === "" ? [] : [{ id: field.id, name: field.label, label }];
  });
  if (rows.length === 0) return null;
  const list = (
    <dl className="grid gap-3">
      {rows.map((row) => (
        <div key={row.id} className="grid gap-0.5">
          <dt className="text-xs text-muted-foreground">{row.name}</dt>
          <dd className="text-sm break-words whitespace-pre-wrap">{row.label}</dd>
        </div>
      ))}
    </dl>
  );
  if (!title) return list;
  return (
    <section aria-label={title} className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {list}
    </section>
  );
}
