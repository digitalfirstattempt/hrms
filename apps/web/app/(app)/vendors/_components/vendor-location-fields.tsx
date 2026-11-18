"use client";

import { INDIAN_STATE_NAMES, VENDOR_MAX_WORKING_LOCATIONS } from "@fa/shared";
import { Plus, Trash2 } from "lucide-react";
import { Field } from "@/components/patterns/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { Vendor } from "./queries";

/** One city and state pair of the working-locations list; `key` is a stable React key. */
export type LocationRow = { key: number; city: string; state: string };

/** The rows a form starts with: the vendor's saved pairs, else a resumed draft's pairs (T-1960), else one empty row. */
export function initialLocationRows(vendor: Vendor | null, draft: readonly { city?: string; state?: string }[] = []): LocationRow[] {
  const saved = vendor?.workingLocations ?? draft.map((l) => ({ city: l.city ?? "", state: l.state ?? "" }));
  return saved.length > 0 ? saved.map((l, key) => ({ key, city: l.city, state: l.state })) : [{ key: 0, city: "", state: "" }];
}

function StateSelect({ id, value, onChange }: { id: string; value: string; onChange: (state: string) => void }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder="Choose a state" />
      </SelectTrigger>
      <SelectContent>
        {INDIAN_STATE_NAMES.map((s) => (
          <SelectItem key={s} value={s}>
            {s}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Alternate mobile, registered address, base state and PIN (T-1918, D-2011). Text inputs ride the form's FormData. */
export function VendorBaseFields({ vendor, draftText, baseState, onBaseState }: { vendor: Vendor | null; draftText?: (name: "alternatePhone" | "registeredAddress" | "basePin") => string | undefined; baseState: string; onBaseState: (state: string) => void }) {
  return (
    <>
      <Field id="alternatePhone" label="Alternate mobile" hint="A second 10-digit Indian mobile number.">
        <Input id="alternatePhone" name="alternatePhone" type="tel" inputMode="tel" maxLength={20} defaultValue={vendor?.alternatePhone ?? draftText?.("alternatePhone") ?? ""} autoComplete="off" className="tabular sm:max-w-60" />
      </Field>
      <Field id="registeredAddress" label="Registered address">
        <Textarea id="registeredAddress" name="registeredAddress" rows={2} maxLength={400} defaultValue={vendor?.registeredAddress ?? draftText?.("registeredAddress") ?? ""} />
      </Field>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
        <Field id="baseState" label="Base state" hint="The base city is the city above.">
          <StateSelect id="baseState" value={baseState} onChange={onBaseState} />
        </Field>
        <Field id="basePin" label="PIN code">
          <Input id="basePin" name="basePin" inputMode="numeric" maxLength={6} defaultValue={vendor?.basePin ?? draftText?.("basePin") ?? ""} autoComplete="off" className="tabular" />
        </Field>
      </div>
    </>
  );
}

/** The cities and states the vendor works in (T-1918, D-2011), as a list of pairs held by the parent form. */
export function VendorWorkingLocations({ rows, onChange }: { rows: LocationRow[]; onChange: (rows: LocationRow[]) => void }) {
  const update = (key: number, patch: Partial<LocationRow>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const nextKey = rows.reduce((max, r) => Math.max(max, r.key), -1) + 1;
  return (
    <fieldset className="grid gap-3">
      <legend className="text-overline text-muted-foreground uppercase">Working cities</legend>
      <p className="text-xs text-muted-foreground">Each city and state the vendor can hire in. Leave empty if not stated.</p>
      {rows.map((r, index) => (
        <div key={r.key} className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <Field id={`loc-city-${r.key}`} name={`workingLocations.${index}.city`} label={`City ${index + 1}`}>
            <Input id={`loc-city-${r.key}`} value={r.city} maxLength={80} onChange={(e) => update(r.key, { city: e.target.value })} />
          </Field>
          <Field id={`loc-state-${r.key}`} name={`workingLocations.${index}.state`} label="State">
            <StateSelect id={`loc-state-${r.key}`} value={r.state} onChange={(state) => update(r.key, { state })} />
          </Field>
          <Button type="button" variant="ghost" size="icon" aria-label={`Remove location ${index + 1}`} onClick={() => onChange(rows.length > 1 ? rows.filter((x) => x.key !== r.key) : [{ key: nextKey, city: "", state: "" }])}>
            <Trash2 />
          </Button>
        </div>
      ))}
      {rows.length < VENDOR_MAX_WORKING_LOCATIONS && (
        <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => onChange([...rows, { key: nextKey, city: "", state: "" }])}>
          <Plus /> Add another city
        </Button>
      )}
    </fieldset>
  );
}
