"use client";

import { TAX_SLABS_MAX, type TaxRegime } from "@fa/shared";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { basisPointsToPercentText } from "@/lib/deductions";
import { paiseToRupeeInput, rupeeInputToPaise } from "@/lib/money";
import { rateTextToBasisPoints, regimeLabel } from "@/lib/tax";
import { useSaveTaxRules, type TaxRegimeRules } from "./tax-queries";

type Props = { open: boolean; regime: TaxRegime; rules: TaxRegimeRules | null; onOpenChange: (open: boolean) => void };

type SlabText = { from: string; rate: string };

/** Enter or change one regime's slabs, standard deduction, rebate and cess (T-751, D-TBD). */
export function TaxRulesDialog({ open, regime, rules, onOpenChange }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">{open && <TaxRulesForm key={regime} regime={regime} rules={rules} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function TaxRulesForm({ regime, rules, onDone }: { regime: TaxRegime; rules: TaxRegimeRules | null; onDone: () => void }) {
  const save = useSaveTaxRules();
  const set = rules?.configured ? rules : null;
  const [standard, setStandard] = useState(set ? paiseToRupeeInput(set.standardDeductionPaise) : "");
  const [rebateLimit, setRebateLimit] = useState(set ? paiseToRupeeInput(set.rebateLimitPaise) : "0");
  const [rebateMax, setRebateMax] = useState(set ? paiseToRupeeInput(set.rebateMaxPaise) : "0");
  const [cess, setCess] = useState(set ? basisPointsToPercentText(set.cessBasisPoints) : "");
  const [slabs, setSlabs] = useState<SlabText[]>(
    set ? set.slabs.map((s) => ({ from: paiseToRupeeInput(s.fromPaise), rate: basisPointsToPercentText(s.rateBasisPoints) })) : [{ from: "0", rate: "0" }],
  );
  const [errors, setErrors] = useState<Record<string, string>>({});

  const changeSlab = (index: number, patch: Partial<SlabText>) => setSlabs((all) => all.map((slab, i) => (i === index ? { ...slab, ...patch } : slab)));

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    const amount = (text: string) => rupeeInputToPaise(text);
    const standardPaise = amount(standard);
    if (standardPaise === null || standardPaise === undefined) found.standardDeductionPaise = "Enter an amount in rupees, 0 or more.";
    const limitPaise = amount(rebateLimit);
    if (limitPaise === null || limitPaise === undefined) found.rebateLimitPaise = "Enter an amount in rupees, or 0 for no rebate.";
    const maxPaise = amount(rebateMax);
    if (maxPaise === null || maxPaise === undefined) found.rebateMaxPaise = "Enter an amount in rupees, or 0 for no rebate.";
    if (!found.rebateLimitPaise && !found.rebateMaxPaise && (limitPaise === 0) !== (maxPaise === 0)) found.rebateMaxPaise = "Enter both the income limit and the largest rebate, or 0 for both.";
    const cessBasisPoints = rateTextToBasisPoints(cess);
    if (cessBasisPoints === null) found.cessBasisPoints = "Enter a percentage from 0 to 100 with at most two decimals.";
    const parsed = slabs.map((slab, index) => ({ index, fromPaise: index === 0 ? 0 : amount(slab.from), rateBasisPoints: rateTextToBasisPoints(slab.rate) }));
    parsed.forEach(({ index, fromPaise, rateBasisPoints }) => {
      if (fromPaise === null || fromPaise === undefined) found[`slab-from-${index}`] = "Enter an amount in rupees.";
      else if (index > 0) {
        const before = parsed[index - 1]?.fromPaise;
        if (typeof before === "number" && fromPaise <= before) found[`slab-from-${index}`] = "Start above the slab before.";
      }
      if (rateBasisPoints === null) found[`slab-rate-${index}`] = "Enter 0 to 100.";
    });
    setErrors(found);
    if (Object.keys(found).length > 0 || standardPaise == null || limitPaise == null || maxPaise == null || cessBasisPoints === null) return;

    const body = {
      standardDeductionPaise: standardPaise,
      rebateLimitPaise: limitPaise,
      rebateMaxPaise: maxPaise,
      cessBasisPoints,
      slabs: parsed.map(({ fromPaise, rateBasisPoints }) => ({ fromPaise: fromPaise ?? 0, rateBasisPoints: rateBasisPoints ?? 0 })),
    };
    save.mutate(
      { regime, body },
      {
        onSuccess: () => {
          toast.success(`${regimeLabel(regime)} rules saved.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={save.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>{regimeLabel(regime)}: tax rules</DialogTitle>
        <DialogDescription>
          Applies to payslips written from now on. Each month&apos;s TDS is the tax on the year&apos;s projected income, less the TDS already taken, spread over the months left. Payslips already issued keep theirs.
        </DialogDescription>
      </DialogHeader>
      <Field id="standardDeductionPaise" name="standardDeductionPaise" label="Standard deduction (₹)" required error={errors.standardDeductionPaise} hint="Taken off the yearly income before the slabs.">
        <Input id="standardDeductionPaise" inputMode="decimal" value={standard} onChange={(event) => setStandard(event.target.value)} />
      </Field>
      <fieldset className="grid gap-3 rounded-lg border p-3">
        <legend className="px-1 text-sm font-medium">Slabs</legend>
        <p className="text-xs text-muted-foreground">Income above each start, up to the next slab&apos;s start, is taxed at its rate. The last slab has no upper limit.</p>
        {slabs.map((slab, index) => (
          <div key={index} className="grid grid-cols-[1fr_6rem_auto] items-start gap-2">
            <Field id={`slab-from-${index}`} label={index === 0 ? "Income above (₹)" : `Slab ${index + 1}: income above (₹)`} error={errors[`slab-from-${index}`]}>
              <Input id={`slab-from-${index}`} inputMode="decimal" value={index === 0 ? "0" : slab.from} disabled={index === 0} onChange={(event) => changeSlab(index, { from: event.target.value })} />
            </Field>
            <Field id={`slab-rate-${index}`} label="Rate (%)" error={errors[`slab-rate-${index}`]}>
              <Input id={`slab-rate-${index}`} inputMode="decimal" value={slab.rate} onChange={(event) => changeSlab(index, { rate: event.target.value })} />
            </Field>
            <div className="pt-6">
              {index > 0 && (
                <Button type="button" variant="ghost" size="icon" aria-label={`Remove slab ${index + 1}`} onClick={() => setSlabs((all) => all.filter((_, i) => i !== index))}>
                  <Trash2 />
                </Button>
              )}
            </div>
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" className="justify-self-start" disabled={slabs.length >= TAX_SLABS_MAX} onClick={() => setSlabs((all) => [...all, { from: "", rate: "" }])}>
          <Plus /> Add slab
        </Button>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="rebateLimitPaise" name="rebateLimitPaise" label="Rebate: taxable income up to (₹)" error={errors.rebateLimitPaise} hint="Section 87A. 0 for no rebate.">
          <Input id="rebateLimitPaise" inputMode="decimal" value={rebateLimit} onChange={(event) => setRebateLimit(event.target.value)} />
        </Field>
        <Field id="rebateMaxPaise" name="rebateMaxPaise" label="Rebate: at most (₹)" error={errors.rebateMaxPaise} hint="Taken off the slab tax.">
          <Input id="rebateMaxPaise" inputMode="decimal" value={rebateMax} onChange={(event) => setRebateMax(event.target.value)} />
        </Field>
      </div>
      <Field id="cessBasisPoints" name="cessBasisPoints" label="Cess (%)" required error={errors.cessBasisPoints} hint="On the tax after the rebate. 0 for none.">
        <Input id="cessBasisPoints" inputMode="decimal" value={cess} onChange={(event) => setCess(event.target.value)} />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
