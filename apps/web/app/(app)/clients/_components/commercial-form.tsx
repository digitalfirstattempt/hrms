"use client";

import {
  CLIENT_COMMERCIAL_MODEL_LABEL,
  CLIENT_COMMERCIAL_MODELS,
  CLIENT_COMMERCIAL_RULES_MAX,
  commercialTermsError,
  FEE_REVISION_NOTE_MAX,
  STAFFING_FEE_BASE_LABEL,
  STAFFING_FEE_BASES,
  type ClientCommercialModel,
  type CommercialTerms,
  type StaffingFeeBase,
} from "@fa/shared";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { basisPointsToPercentInput, paiseToRupeeInput, percentInputToBasisPoints, rupeeInputToPaise } from "@/lib/money";
import { todayInIndia } from "@/lib/datetime";
import { useRequestRevision, useSetCommercial, type ClientCommercial } from "./commercial-queries";

/** What a row holds while typing: text, turned into paise and basis points on save. */
interface SlabRow {
  upTo: string;
  kind: "FLAT" | "PERCENT";
  value: string;
}
interface MilestoneRow {
  label: string;
  days: string;
  share: string;
}

const rupees = (paise: number | null) => (paise === null ? "" : paiseToRupeeInput(paise));
const percent = (bps: number | null) => (bps === null ? "" : basisPointsToPercentInput(bps));

/** The form's text rows as terms, or the first thing that is not a number. */
function toTerms(
  model: ClientCommercialModel,
  fee: string,
  rate: string,
  min: string,
  base: StaffingFeeBase | null,
  slabs: SlabRow[],
  milestones: MilestoneRow[],
): CommercialTerms | string {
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

/**
 * Change a client's fee model and its numbers, inline in the client sheet (T-893, D-267). `edit` saves
 * them at once (the Owner); `revise` asks for them from a day, to be approved (T-895, D-336).
 */
export function CommercialForm({ clientId, terms, mode, onDone }: { clientId: string; terms: ClientCommercial; mode: "edit" | "revise"; onDone: () => void }) {
  const edit = useSetCommercial(clientId);
  const revise = useRequestRevision(clientId);
  const save = mode === "edit" ? edit : revise;
  const [effectiveFrom, setEffectiveFrom] = useState(todayInIndia());
  const [reason, setReason] = useState("");
  const [model, setModel] = useState<ClientCommercialModel>(terms.model);
  const [fee, setFee] = useState(rupees(terms.feePaise));
  const [rate, setRate] = useState(percent(terms.feeBasisPoints));
  const [min, setMin] = useState(rupees(terms.minFeePaise));
  const [base, setBase] = useState<StaffingFeeBase | null>(terms.feeBase);
  const [slabs, setSlabs] = useState<SlabRow[]>(
    terms.slabs.length
      ? terms.slabs.map((s) => ({
          upTo: rupees(s.upToCtcPaise),
          kind: s.flatPaise === null ? "PERCENT" : "FLAT",
          value: s.flatPaise === null ? percent(s.basisPoints) : rupees(s.flatPaise),
        }))
      : [{ upTo: "", kind: "FLAT", value: "" }],
  );
  const [milestones, setMilestones] = useState<MilestoneRow[]>(
    terms.milestones.length
      ? terms.milestones.map((m) => ({ label: m.label, days: String(m.afterDays), share: percent(m.shareBasisPoints) }))
      : [{ label: "On joining", days: "0", share: "100" }],
  );
  const [problem, setProblem] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = toTerms(model, fee, rate, min, base, slabs, milestones);
    const message = typeof next === "string" ? next : commercialTermsError(next);
    setProblem(message);
    if (typeof next === "string" || message) return;
    const done = (text: string) => ({
      onSuccess: () => {
        toast.success(text);
        onDone();
      },
    });
    if (mode === "edit") edit.mutate(next, done("Commercial terms saved."));
    else revise.mutate({ ...next, effectiveFrom, reason: reason.trim() }, done("Revision sent for approval."));
  };

  const setSlab = (i: number, patch: Partial<SlabRow>) => setSlabs((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const setMilestone = (i: number, patch: Partial<MilestoneRow>) => setMilestones((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <Form error={save.error} onSubmit={onSubmit} aria-label={mode === "edit" ? "Edit commercial terms" : "Revise commercial terms"} className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
      <Field id="commercial-model" name="model" label="Fee model" required>
        <Select value={model} onValueChange={(v) => setModel(CLIENT_COMMERCIAL_MODELS.find((m) => m === v) ?? "FLAT")}>
          <SelectTrigger id="commercial-model" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CLIENT_COMMERCIAL_MODELS.map((m) => (
              <SelectItem key={m} value={m}>
                {CLIENT_COMMERCIAL_MODEL_LABEL[m]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {(model === "FLAT" || model === "MILESTONE") && (
        <Field id="commercial-fee" name="feePaise" label="Fee per placement (₹)" hint={model === "FLAT" ? "Leave empty until agreed." : "Split into the instalments below."}>
          <Input id="commercial-fee" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="35000" />
        </Field>
      )}
      {(model === "PER_HEAD" || model === "RETAINER") && (
        <Field id="commercial-fee" name="feePaise" label={model === "PER_HEAD" ? "Monthly fee per head (₹)" : "Monthly retainer (₹)"} required hint={model === "PER_HEAD" ? "Charged for every person deployed in the month." : "Charged whatever the head count."}>
          <Input id="commercial-fee" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} placeholder={model === "PER_HEAD" ? "1500" : "50000"} />
        </Field>
      )}
      {(model === "PERCENT_OF_CTC" || model === "MARKUP" || model === "COST_PLUS") && (
        <Field id="commercial-rate" name="feeBasisPoints" label={model === "PERCENT_OF_CTC" ? "Share of annual CTC (%)" : model === "MARKUP" ? "Markup (%)" : "Margin (%)"} required>
          <Input id="commercial-rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="8.33" />
        </Field>
      )}
      {(model === "MARKUP" || model === "COST_PLUS") && (
        <Field id="commercial-base" name="feeBase" label="Calculated on" required hint={model === "COST_PLUS" ? "The employer cost is also passed through at cost." : "The costs stay on the payroll invoice."}>
          <Select value={base ?? ""} onValueChange={(v) => setBase(STAFFING_FEE_BASES.find((b) => b === v) ?? null)}>
            <SelectTrigger id="commercial-base" className="w-full">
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
        <Field id="commercial-min" name="minFeePaise" label="Minimum fee (₹)" hint="A percentage fee is never lower than this. Empty = no minimum.">
          <Input id="commercial-min" inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} placeholder="40000" />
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
        </fieldset>
      )}
      {mode === "revise" && (
        <>
          <Field id="revision-from" name="effectiveFrom" label="Effective from" required hint="Months before this day keep the rate they were priced at.">
            <Input id="revision-from" type="date" required min={todayInIndia()} value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
          </Field>
          <Field id="revision-reason" name="reason" label="Why the rate changes" required>
            <Input id="revision-reason" required maxLength={FEE_REVISION_NOTE_MAX} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Annual rate review" />
          </Field>
        </>
      )}
      {problem && <ErrorNote>{problem}</ErrorNote>}
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={save.isPending}>
          {save.isPending ? "Saving…" : mode === "edit" ? "Save terms" : "Send for approval"}
        </Button>
      </div>
    </Form>
  );
}
