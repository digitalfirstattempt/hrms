"use client";

import { CLIENT_COMMERCIAL_RULES_MAX } from "@fa/shared";
import { Plus, Trash2 } from "lucide-react";
import { useEffect } from "react";
import { useFormErrors } from "@/components/patterns/form";
import { ErrorNote } from "@/components/patterns/error-note";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fieldMessage } from "@/lib/api/errors";
import type { SlabRow } from "./jd-fields";

/**
 * A JD's salary slabs by annual CTC (T-2151, Excel FLOW-013), the rows of the client commercial form's slab editor: each
 * band a flat fee or a percent of the CTC, the last with no upper limit. No rows = no slabs. The API's sentence for
 * `feeSlabs` shows under the rows; `error` is the form's own check.
 */
export function JdFeeSlabs({ rows, onChange, error }: { rows: SlabRow[]; onChange: (rows: SlabRow[]) => void; error: string | null }) {
  const form = useFormErrors();
  const register = form?.register;
  useEffect(() => register?.("feeSlabs"), [register]);
  const apiError = fieldMessage(form?.error, "feeSlabs");
  const set = (i: number, patch: Partial<SlabRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const add = () =>
    onChange(rows.length === 0 ? [{ upTo: "", kind: "FLAT", value: "" }] : [...rows.slice(0, -1), { ...rows[rows.length - 1]!, upTo: "" }, { upTo: "", kind: "FLAT", value: "" }]);

  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-sm font-medium">Salary slabs by annual CTC</legend>
      {rows.length === 0 && <p className="text-xs text-muted-foreground">No slabs: the fee above, else the client&apos;s terms, applies.</p>}
      {rows.map((row, i) => (
        <div key={i} className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-md border bg-card p-2 sm:grid-cols-[minmax(0,1fr)_7rem_minmax(0,1fr)_auto]">
          <Input
            aria-label={`Slab ${i + 1} upper limit in rupees`}
            inputMode="decimal"
            value={row.upTo}
            disabled={i === rows.length - 1}
            onChange={(e) => set(i, { upTo: e.target.value })}
            placeholder={i === rows.length - 1 ? "No limit" : "Up to ₹"}
          />
          <Select value={row.kind} onValueChange={(v) => set(i, { kind: v === "PERCENT" ? "PERCENT" : "FLAT" })}>
            <SelectTrigger aria-label={`Slab ${i + 1} fee type`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="FLAT">Flat ₹</SelectItem>
              <SelectItem value="PERCENT">% of CTC</SelectItem>
            </SelectContent>
          </Select>
          <Input aria-label={`Slab ${i + 1} fee`} inputMode="decimal" value={row.value} onChange={(e) => set(i, { value: e.target.value })} placeholder={row.kind === "FLAT" ? "30000" : "8.33"} />
          <Button type="button" variant="ghost" size="icon" aria-label={`Remove slab ${i + 1}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}>
            <Trash2 />
          </Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" className="justify-self-start" disabled={rows.length >= CLIENT_COMMERCIAL_RULES_MAX} onClick={add}>
        <Plus /> Add slab
      </Button>
      {(error ?? apiError) && (
        <ErrorNote variant="plain" size="xs">
          {error ?? apiError}
        </ErrorNote>
      )}
    </fieldset>
  );
}
