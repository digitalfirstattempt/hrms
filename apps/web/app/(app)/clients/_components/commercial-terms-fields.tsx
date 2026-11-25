"use client";

import {
  CLIENT_COMMERCIAL_MODEL_LABEL,
  CLIENT_COMMERCIAL_MODELS,
  CLIENT_COMMERCIAL_RULES_MAX,
  STAFFING_FEE_BASE_LABEL,
  STAFFING_FEE_BASES,
  type ClientCommercialModel,
  type CommercialTerms,
  type StaffingFeeBase,
} from "@fa/shared";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Field } from "@/components/patterns/field";
import { useFormErrors } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fieldMessage } from "@/lib/api/errors";
import { basisPointsToPercentInput, paiseToRupeeInput, percentInputToBasisPoints, rupeeInputToPaise } from "@/lib/money";

/** What a row holds while typing: text, turned into paise and basis points on save. */
export interface SlabRow {
  upTo: string;
  kind: "FLAT" | "PERCENT";
  value: string;
}
export interface MilestoneRow {
  label: string;
  days: string;
  share: string;
}

const rupees = (paise: number | null) => (paise === null ? "" : paiseToRupeeInput(paise));
const percent = (bps: number | null) => (bps === null ? "" : basisPointsToPercentInput(bps));

/** Terms a draft can start from: the client's own, or nothing (flat, no fee yet). */
export type TermsSeed = Pick<CommercialTerms, "model" | "feePaise" | "feeBasisPoints" | "minFeePaise" | "feeBase" | "slabs" | "milestones">;

const EMPTY_SEED: TermsSeed = { model: "FLAT", feePaise: null, feeBasisPoints: null, minFeePaise: null, feeBase: null, slabs: [], milestones: [] };

/** The text a person is typing for one set of fee terms (T-893, T-1120). Shared by the client's commercial form and the rate escalation form. */
export function useTermsDraft(seed: TermsSeed = EMPTY_SEED) {
  const [model, setModel] = useState<ClientCommercialModel>(seed.model);
  const [fee, setFee] = useState(rupees(seed.feePaise));
  const [rate, setRate] = useState(percent(seed.feeBasisPoints));
  const [min, setMin] = useState(rupees(seed.minFeePaise));
  const [base, setBase] = useState<StaffingFeeBase | null>(seed.feeBase);
  const [slabs, setSlabs] = useState<SlabRow[]>(
    seed.slabs.length
      ? seed.slabs.map((s) => ({
          upTo: rupees(s.upToCtcPaise),
          kind: s.flatPaise === null ? "PERCENT" : "FLAT",
          value: s.flatPaise === null ? percent(s.basisPoints) : rupees(s.flatPaise),
        }))
      : [{ upTo: "", kind: "FLAT", value: "" }],
  );
  const [milestones, setMilestones] = useState<MilestoneRow[]>(
    seed.milestones.length
      ? seed.milestones.map((m) => ({ label: m.label, days: String(m.afterDays), share: percent(m.shareBasisPoints) }))
      : [{ label: "On joining", days: "0", share: "100" }],
  );
  return { model, setModel, fee, setFee, rate, setRate, min, setMin, base, setBase, slabs, setSlabs, milestones, setMilestones };
}
export type TermsDraft = ReturnType<typeof useTermsDraft>;

/** The draft's text as terms, or the first thing that is not a number. */
export function draftToTerms(d: TermsDraft): CommercialTerms | string {
  const { model, fee, rate, min, base, slabs, milestones } = d;
  const money = (text: string) => rupeeInputToPaise(text);
  if (money(fee) === undefined) return "Enter the fee in rupees, for example 35000.";
  if (money(min) === undefined) return "Enter the minimum fee in rupees.";
  if (rate !== "" && percentInputToBasisPoints(rate) === null) return "Enter the percentage with at most two decimals, for example 8.33.";
  const slabTerms = [];
  // Only the rows of the chosen model are read: the untouched placeholder row of another model must not block saving.
  for (const row of model === "SLAB" ? slabs : []) {
    const upTo = money(row.upTo);
    const value = row.kind === "FLAT" ? money(row.value) : percentInputToBasisPoints(row.value);
    if (upTo === undefined || value === undefined || value === null) return "Fill every slab with a limit in rupees and a fee or percentage.";
    slabTerms.push({ upToCtcPaise: upTo, flatPaise: row.kind === "FLAT" ? value : null, basisPoints: row.kind === "PERCENT" ? value : null });
  }
  const milestoneTerms = [];
  for (const row of model === "MILESTONE" ? milestones : []) {
    const share = percentInputToBasisPoints(row.share);
    if (share === null || !/^\d+$/.test(row.days) || row.label.trim() === "") return "Fill every instalment with a name, days after joining and a share.";
    milestoneTerms.push({ label: row.label.trim(), afterDays: Number(row.days), shareBasisPoints: share });
  }
  return {
    model,
    feePaise: model === "FLAT" || model === "MILESTONE" || model === "PER_HEAD" || model === "RETAINER" ? money(fee) ?? null : null,
    feeBasisPoints: model === "PERCENT_OF_CTC" || model === "MARKUP" || model === "COST_PLUS" ? percentInputToBasisPoints(rate) : null,
    minFeePaise: model === "PERCENT_OF_CTC" || model === "SLAB" ? money(min) ?? null : null,
    feeBase: model === "MARKUP" || model === "COST_PLUS" ? base : null,
    slabs: model === "SLAB" ? slabTerms : [],
    milestones: model === "MILESTONE" ? milestoneTerms : [],
  };
}

/** The API's sentence for a list of rows (`terms.slabs`), under the rows; counted as shown so it is not repeated at the form's foot. */
function RowsError({ name }: { name: string }) {
  const form = useFormErrors();
  const register = form?.register;
  useEffect(() => register?.(name), [register, name]);
  const message = fieldMessage(form?.error, name);
  return message ? (
    <p role="alert" className="text-xs text-danger">
      {message}
    </p>
  ) : null;
}

/**
 * Every fee model's terms as form fields. `idPrefix` makes the element ids; `namePrefix` is the API
 * property path the fields sit under (`terms.` in a rate escalation, none in the commercial form), so
 * the API's checks show by the field. `models` limits the Fee model choices (a client's service type family,
 * `clientFieldsForServiceType`, T-2347); the caller keeps the draft's model inside it.
 */
export function CommercialTermsFields({
  draft,
  idPrefix,
  namePrefix = "",
  models = CLIENT_COMMERCIAL_MODELS,
}: {
  draft: TermsDraft;
  idPrefix: string;
  namePrefix?: string;
  models?: readonly ClientCommercialModel[];
}) {
  const { model, setModel, fee, setFee, rate, setRate, min, setMin, base, setBase, slabs, setSlabs, milestones, setMilestones } = draft;
  const id = (suffix: string) => `${idPrefix}-${suffix}`;
  const name = (property: string) => `${namePrefix}${property}`;
  const setSlab = (i: number, patch: Partial<SlabRow>) => setSlabs((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const setMilestone = (i: number, patch: Partial<MilestoneRow>) => setMilestones((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <>
      <Field id={id("model")} name={name("model")} label="Fee model" required>
        <Select value={model} onValueChange={(v) => setModel(models.find((m) => m === v) ?? models[0] ?? "FLAT")}>
          <SelectTrigger id={id("model")} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {models.map((m) => (
              <SelectItem key={m} value={m}>
                {CLIENT_COMMERCIAL_MODEL_LABEL[m]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {(model === "FLAT" || model === "MILESTONE") && (
        <Field id={id("fee")} name={name("feePaise")} label="Fee per placement (₹)" hint={model === "FLAT" ? "Leave empty until agreed." : "Split into the instalments below."}>
          <Input id={id("fee")} inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="35000" />
        </Field>
      )}
      {(model === "PER_HEAD" || model === "RETAINER") && (
        <Field id={id("fee")} name={name("feePaise")} label={model === "PER_HEAD" ? "Monthly fee per head (₹)" : "Monthly retainer (₹)"} required hint={model === "PER_HEAD" ? "Charged for every person deployed in the month." : "Charged whatever the head count."}>
          <Input id={id("fee")} inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} placeholder={model === "PER_HEAD" ? "1500" : "50000"} />
        </Field>
      )}
      {(model === "PERCENT_OF_CTC" || model === "MARKUP" || model === "COST_PLUS") && (
        <Field id={id("rate")} name={name("feeBasisPoints")} label={model === "PERCENT_OF_CTC" ? "Share of annual CTC (%)" : model === "MARKUP" ? "Markup (%)" : "Margin (%)"} required>
          <Input id={id("rate")} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="8.33" />
        </Field>
      )}
      {(model === "MARKUP" || model === "COST_PLUS") && (
        <Field id={id("base")} name={name("feeBase")} label="Calculated on" required hint={model === "COST_PLUS" ? "The employer cost is also passed through at cost." : "The costs stay on the payroll invoice."}>
          <Select value={base ?? ""} onValueChange={(v) => setBase(STAFFING_FEE_BASES.find((b) => b === v) ?? null)}>
            <SelectTrigger id={id("base")} className="w-full">
              <SelectValue placeholder="Choose a base" />
            </SelectTrigger>
            <SelectContent>
              {STAFFING_FEE_BASES.map((b) => (
                <SelectItem key={b} value={b}>
                  {STAFFING_FEE_BASE_LABEL[b]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
      {(model === "PERCENT_OF_CTC" || model === "SLAB") && (
        <Field id={id("min")} name={name("minFeePaise")} label="Minimum fee (₹)" hint="A percentage fee is never lower than this. Empty = no minimum.">
          <Input id={id("min")} inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} placeholder="40000" />
        </Field>
      )}
      {model === "SLAB" && (
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">Slabs by annual CTC</legend>
          {slabs.map((row, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-md border bg-card p-2 sm:grid-cols-[minmax(0,1fr)_7rem_minmax(0,1fr)_auto]">
              <Input
                aria-label={`Slab ${i + 1} upper limit in rupees`}
                inputMode="decimal"
                value={row.upTo}
                disabled={i === slabs.length - 1}
                onChange={(e) => setSlab(i, { upTo: e.target.value })}
                placeholder={i === slabs.length - 1 ? "No limit" : "Up to ₹"}
              />
              <Select value={row.kind} onValueChange={(v) => setSlab(i, { kind: v === "PERCENT" ? "PERCENT" : "FLAT" })}>
                <SelectTrigger aria-label={`Slab ${i + 1} fee type`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="FLAT">Flat ₹</SelectItem>
                  <SelectItem value="PERCENT">% of CTC</SelectItem>
                </SelectContent>
              </Select>
              <Input aria-label={`Slab ${i + 1} fee`} inputMode="decimal" value={row.value} onChange={(e) => setSlab(i, { value: e.target.value })} placeholder={row.kind === "FLAT" ? "30000" : "10"} />
              <Button type="button" variant="ghost" size="icon" aria-label={`Remove slab ${i + 1}`} disabled={slabs.length === 1} onClick={() => setSlabs((rows) => rows.filter((_, j) => j !== i))}>
                <Trash2 />
              </Button>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="justify-self-start"
            disabled={slabs.length >= CLIENT_COMMERCIAL_RULES_MAX}
            onClick={() => setSlabs((rows) => [...rows.slice(0, -1), { ...rows[rows.length - 1]!, upTo: "" }, { upTo: "", kind: "FLAT", value: "" }])}
          >
            <Plus /> Add slab
          </Button>
          <RowsError name={name("slabs")} />
        </fieldset>
      )}
      {model === "MILESTONE" && (
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">Instalments</legend>
          {milestones.map((row, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-md border bg-card p-2 sm:grid-cols-[minmax(0,1fr)_6rem_6rem_auto]">
              <Input aria-label={`Instalment ${i + 1} name`} value={row.label} onChange={(e) => setMilestone(i, { label: e.target.value })} placeholder="After 90 days" />
              <Input aria-label={`Instalment ${i + 1} days after joining`} inputMode="numeric" value={row.days} onChange={(e) => setMilestone(i, { days: e.target.value })} placeholder="Days" />
              <Input aria-label={`Instalment ${i + 1} share in percent`} inputMode="decimal" value={row.share} onChange={(e) => setMilestone(i, { share: e.target.value })} placeholder="%" />
              <Button type="button" variant="ghost" size="icon" aria-label={`Remove instalment ${i + 1}`} disabled={milestones.length === 1} onClick={() => setMilestones((rows) => rows.filter((_, j) => j !== i))}>
                <Trash2 />
              </Button>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="justify-self-start"
            disabled={milestones.length >= CLIENT_COMMERCIAL_RULES_MAX}
            onClick={() => setMilestones((rows) => [...rows, { label: "", days: "", share: "" }])}
          >
            <Plus /> Add instalment
          </Button>
          <RowsError name={name("milestones")} />
        </fieldset>
      )}
    </>
  );
}
