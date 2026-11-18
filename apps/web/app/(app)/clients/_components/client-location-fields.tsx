"use client";

import { CLIENT_MAX_LOCATIONS } from "@fa/shared";
import { Plus, Trash2 } from "lucide-react";
import { Field } from "@/components/patterns/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Client } from "./queries";

/** One location row of the client form (T-2051, D-2130); `key` is a stable React key. */
export type ClientLocationRow = { key: number; city: string; state: string; address: string };

const emptyRow = (key: number): ClientLocationRow => ({ key, city: "", state: "", address: "" });

/** The rows a form starts with: the client's saved locations, or one empty row. */
export function initialClientLocationRows(client: Client | null): ClientLocationRow[] {
  const saved = client?.locations ?? [];
  return saved.length > 0 ? saved.map((l, key) => ({ key, city: l.city, state: l.state ?? "", address: l.address ?? "" })) : [emptyRow(0)];
}

/** The body list: rows with a city, trimmed; a blank state or address is null. */
export function clientLocationsBody(rows: ClientLocationRow[]) {
  return rows
    .filter((r) => r.city.trim() !== "")
    .map((r) => ({ city: r.city.trim(), state: r.state.trim() || null, address: r.address.trim() || null }));
}

/** The places a client hires for, as a list of rows held by the parent form (the shape of a vendor's working cities, D-2011). */
export function ClientLocationFields({ rows, onChange }: { rows: ClientLocationRow[]; onChange: (rows: ClientLocationRow[]) => void }) {
  const update = (key: number, patch: Partial<ClientLocationRow>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const nextKey = rows.reduce((max, r) => Math.max(max, r.key), -1) + 1;
  return (
    <fieldset className="grid gap-3">
      <legend className="text-overline text-muted-foreground uppercase">Locations</legend>
      <p className="text-xs text-muted-foreground">Each city the client hires in. The search finds the client by any of them.</p>
      {rows.map((r, index) => (
        <div key={r.key} className="grid gap-2 rounded-md border p-3">
          <div className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <Field id={`loc-city-${r.key}`} name={`locations.${index}.city`} label={`City ${index + 1}`}>
              <Input id={`loc-city-${r.key}`} value={r.city} maxLength={80} placeholder="Pune" onChange={(e) => update(r.key, { city: e.target.value })} />
            </Field>
            <Field id={`loc-state-${r.key}`} name={`locations.${index}.state`} label="State">
              <Input id={`loc-state-${r.key}`} value={r.state} maxLength={80} placeholder="Maharashtra" onChange={(e) => update(r.key, { state: e.target.value })} />
            </Field>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Remove location ${index + 1}`}
              onClick={() => onChange(rows.length > 1 ? rows.filter((x) => x.key !== r.key) : [emptyRow(nextKey)])}
            >
              <Trash2 />
            </Button>
          </div>
          <Field id={`loc-address-${r.key}`} name={`locations.${index}.address`} label="Address">
            <Input id={`loc-address-${r.key}`} value={r.address} maxLength={500} placeholder="Street, area, PIN" onChange={(e) => update(r.key, { address: e.target.value })} />
          </Field>
        </div>
      ))}
      {rows.length < CLIENT_MAX_LOCATIONS && (
        <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => onChange([...rows, emptyRow(nextKey)])}>
          <Plus /> Add another location
        </Button>
      )}
    </fieldset>
  );
}
