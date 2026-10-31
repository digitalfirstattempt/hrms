"use client";

import { DAILY_COUNT_HINT, DAILY_COUNT_KINDS, DAILY_COUNT_LABEL, MAX_DAILY_COUNT } from "@fa/shared";
import { Field } from "@/components/patterns/field";
import { Input } from "@/components/ui/input";
import type { DailyCountValues } from "@/lib/daily-counts";

/**
 * The four count inputs of a day (T-796), one `Field` each named like the API's property. Used by a person's own day
 * form and the Owner's correction sheet; `defaults` is the day's stored counts, if it has any.
 */
export function DailyCountFields({ idPrefix, defaults }: { idPrefix: string; defaults?: DailyCountValues }) {
  return (
    <div className="grid grid-cols-2 items-start gap-4">
      {DAILY_COUNT_KINDS.map((kind) => (
        <Field key={kind} id={`${idPrefix}-${kind}`} name={kind} label={DAILY_COUNT_LABEL[kind]} hint={DAILY_COUNT_HINT[kind]}>
          <Input
            id={`${idPrefix}-${kind}`}
            name={kind}
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_DAILY_COUNT}
            step={1}
            defaultValue={defaults?.[kind] ?? 0}
          />
        </Field>
      ))}
    </div>
  );
}
