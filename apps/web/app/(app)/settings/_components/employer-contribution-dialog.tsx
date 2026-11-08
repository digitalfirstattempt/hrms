"use client";

import {
  EMPLOYEE_TYPES,
  EMPLOYEE_TYPE_LABEL,
  EMPLOYER_COST_CATEGORIES,
  EMPLOYER_COST_CATEGORY_LABEL,
  EMPLOYER_COST_PRESETS,
  EMPLOYER_COST_ROUNDINGS,
  EMPLOYER_COST_ROUNDING_LABEL,
  PAY_COMPONENT_KINDS,
  PAY_COMPONENT_KIND_LABEL,
  PAY_COMPONENT_NAME_MAX,
  WAGE_BASE_LABEL,
  WAGE_BASES,
  WAGE_CEILING_RULES,
  WAGE_CEILING_RULE_LABEL,
  type EmployeeType,
  type EmployerCostCategory,
  type EmployerCostRounding,
  type PayComponentKind,
  type WageBase,
  type WageCeilingRule,
} from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { ChoiceGroup } from "@/components/patterns/choice-group";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { basisPointsToPercentText, percentTextToBasisPoints } from "@/lib/deductions";
import { paiseToRupeeInput, rupeeInputToPaise } from "@/lib/money";
import { useCreateEmployerContribution, useReviseEmployerContribution, useUpdateEmployerContribution, type EmployerContribution } from "./employer-contribution-queries";

/** `add` makes a new cost, `edit` changes a version no payslip used, `version` adds a version from a date to the one given. */
export type EmployerContributionMode = "add" | "edit" | "version";

type Props = { open: boolean; mode: EmployerContributionMode; component: EmployerContribution | null; onOpenChange: (open: boolean) => void };

/** Add, edit or version an employer cost (T-754 D-086, T-900 D-357). `component` is the version being edited or followed. */
export function EmployerContributionDialog({ open, mode, component, onOpenChange }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">{open && <ContributionForm key={`${mode}-${component?.id ?? "new"}`} mode={mode} component={component} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

const valueText = (c: EmployerContribution) => (c.kind === "FLAT_PAISE" ? paiseToRupeeInput(c.value) : basisPointsToPercentText(c.value));

function ContributionForm({ mode, component, onDone }: { mode: EmployerContributionMode; component: EmployerContribution | null; onDone: () => void }) {
  const create = useCreateEmployerContribution();
  const update = useUpdateEmployerContribution();
  const revise = useReviseEmployerContribution();
  const mutation = mode === "add" ? create : mode === "edit" ? update : revise;
  // Rates, dates and name are fixed once a payslip used the version: only the end day, order and pausing change.
  const locked = mode === "edit" && component?.inUse === true;

  const [name, setName] = useState(component?.name ?? "");
  const [category, setCategory] = useState<EmployerCostCategory>(component?.category ?? "OTHER");
  const [kind, setKind] = useState<PayComponentKind>(component?.kind ?? "PERCENT_OF_GROSS");
  const [value, setValue] = useState(component ? valueText(component) : "");
  const [cap, setCap] = useState(component?.capPaise != null ? paiseToRupeeInput(component.capPaise) : "");
  const [ceiling, setCeiling] = useState(component?.wageCeilingPaise != null ? paiseToRupeeInput(component.wageCeilingPaise) : "");
  const [ceilingRule, setCeilingRule] = useState<WageCeilingRule>(component?.ceilingRule ?? "CAP_BASE");
  const [wageBase, setWageBase] = useState<WageBase>(component?.wageBase ?? "GROSS");
  const [rounding, setRounding] = useState<EmployerCostRounding>(component?.rounding ?? "PAISE_HALF_UP");
  const [types, setTypes] = useState<EmployeeType[]>(component?.appliesToEmployeeTypes ?? []);
  const [from, setFrom] = useState(mode === "version" ? "" : (component?.effectiveFrom ?? ""));
  const [to, setTo] = useState(mode === "version" ? "" : (component?.effectiveTo ?? ""));
  const [order, setOrder] = useState(String(component?.sortOrder ?? 0));
  const [active, setActive] = useState(component ? component.active : true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const percent = kind === "PERCENT_OF_GROSS";

  const usePreset = (label: string) => {
    const preset = EMPLOYER_COST_PRESETS.find((p) => p.label === label);
    if (!preset) return;
    setName(preset.name);
    setCategory(preset.category);
    setKind(preset.kind);
    setValue(basisPointsToPercentText(preset.value));
    setCeiling(preset.wageCeilingPaise === null ? "" : paiseToRupeeInput(preset.wageCeilingPaise));
    setCeilingRule(preset.ceilingRule);
    setRounding(preset.rounding);
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (mode !== "version" && !name.trim()) found.name = "Enter a name.";
    const amount = percent ? percentTextToBasisPoints(value) : rupeeInputToPaise(value);
    if (amount === null || amount === undefined || amount <= 0) {
      found.value = percent ? "Enter a percentage above 0, up to 100, with at most two decimals." : "Enter an amount in rupees above 0.";
    }
    const capPaise = percent ? rupeeInputToPaise(cap) : null;
    if (capPaise === undefined || capPaise === 0) found.capPaise = "Enter an amount in rupees above 0, or leave it empty for no cap.";
    const wageCeilingPaise = rupeeInputToPaise(ceiling);
    if (wageCeilingPaise === undefined || wageCeilingPaise === 0) found.wageCeilingPaise = "Enter an amount in rupees above 0, or leave it empty for no ceiling.";
    if (!percent && wageCeilingPaise !== null && ceilingRule === "CAP_BASE") found.ceilingRule = 'A flat amount has no wage to cap. Choose "Nothing owed above the ceiling".';
    if (mode === "version" && !from) found.effectiveFrom = "Enter the day the new version starts.";
    if (from && to && to < from) found.effectiveTo = "The end day cannot be before the start day.";
    const sortOrder = Number(order);
    if (order.trim() === "" || !Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 1000) found.sortOrder = "Enter a whole number from 0 to 1000.";
    setErrors(found);
    if (Object.keys(found).length > 0 || !amount || capPaise === undefined || wageCeilingPaise === undefined) return;

    const terms = { kind, value: amount, capPaise, category, wageCeilingPaise, ceilingRule, wageBase, rounding, appliesToEmployeeTypes: types, active, sortOrder };
    const done = () => {
      toast.success(mode === "add" ? "Employer cost added." : mode === "edit" ? "Employer cost saved." : "New version added.");
      onDone();
    };
    if (mode === "add") create.mutate({ name: name.trim(), ...terms, ...(from ? { effectiveFrom: from } : {}), effectiveTo: to || null }, { onSuccess: done });
    else if (component && mode === "version") revise.mutate({ id: component.id, body: { ...terms, effectiveFrom: from, effectiveTo: to || null } }, { onSuccess: done });
    else if (component) {
      // A version a payslip used keeps its terms: they go back unchanged, and only the end day, pausing and order differ.
      const body = locked
        ? { name: component.name, kind: component.kind, value: component.value, capPaise: component.capPaise, category: component.category, wageCeilingPaise: component.wageCeilingPaise, ceilingRule: component.ceilingRule, wageBase: component.wageBase, rounding: component.rounding, appliesToEmployeeTypes: component.appliesToEmployeeTypes, effectiveFrom: component.effectiveFrom, effectiveTo: to || null, active, sortOrder }
        : { name: name.trim(), ...terms, effectiveFrom: from || undefined, effectiveTo: to || null };
      update.mutate({ id: component.id, body }, { onSuccess: done });
    }
  };

  const title = mode === "add" ? "Add employer cost" : mode === "edit" ? "Edit employer cost" : `New version of ${component?.name ?? "cost"}`;
  return (
    <Form error={mutation.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {mode === "version"
            ? "The new version starts on the day you choose. The version it follows ends the day before. Payslips already issued keep what they have."
            : locked
              ? "A payslip already used this version, so its rates and dates are fixed. You can end it, pause it or reorder it. To change a rate, add a new version from a date."
              : "The agency pays this on top of gross pay. Payslips already issued keep the amounts they have."}
        </DialogDescription>
      </DialogHeader>
      {mode === "add" && (
        <Field id="preset" label="Start from a statutory preset" hint="Optional. Fills the fields below with a starting point; check every figure with your accountant, you can change all of them.">
          <Select onValueChange={usePreset}>
            <SelectTrigger id="preset" className="w-full">
              <SelectValue placeholder="Choose a preset" />
            </SelectTrigger>
            <SelectContent>
              {EMPLOYER_COST_PRESETS.map((preset) => (
                <SelectItem key={preset.label} value={preset.label}>
                  {preset.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
      {mode !== "version" && (
        <Field id="name" label="Name" required error={errors.name} hint="As printed on the payslip. Versions of one cost share the name.">
          <Input id="name" value={name} maxLength={PAY_COMPONENT_NAME_MAX} disabled={locked} onChange={(event) => setName(event.target.value)} />
        </Field>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="from" label="In force from" required={mode === "version"} error={errors.effectiveFrom} hint={mode === "add" ? "Leave empty for from the beginning." : undefined}>
          <Input id="from" type="date" value={from} disabled={locked} onChange={(event) => setFrom(event.target.value)} />
        </Field>
        <Field id="to" label="In force until" error={errors.effectiveTo} hint="Leave empty for no end.">
          <Input id="to" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </Field>
      </div>
      {!locked && (
        <>
          <Field id="category" label="Kind of cost" required>
            <Select value={category} onValueChange={(next) => setCategory(next as EmployerCostCategory)}>
              <SelectTrigger id="category" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EMPLOYER_COST_CATEGORIES.map((option) => (
                  <SelectItem key={option} value={option}>
                    {EMPLOYER_COST_CATEGORY_LABEL[option]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field id="kind" label="How it is worked out" required>
            <Select value={kind} onValueChange={(next) => setKind(next as PayComponentKind)}>
              <SelectTrigger id="kind" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAY_COMPONENT_KINDS.map((option) => (
                  <SelectItem key={option} value={option}>
                    {PAY_COMPONENT_KIND_LABEL[option]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field id="value" label={percent ? "Percentage of gross pay" : "Amount each month (₹)"} required error={errors.value}>
            <Input id="value" inputMode="decimal" value={value} onChange={(event) => setValue(event.target.value)} placeholder={percent ? "12" : "500"} />
          </Field>
          {percent && (
            <Field id="capPaise" label="Most per month (₹)" error={errors.capPaise} hint="Optional. Leave empty for no limit.">
              <Input id="capPaise" inputMode="decimal" value={cap} onChange={(event) => setCap(event.target.value)} placeholder="1800" />
            </Field>
          )}
          {percent && (
            <Field id="wageBase" label="Worked out on" hint="Basic wage falls back to the gross salary for a person with no basic set.">
              <Select value={wageBase} onValueChange={(next) => setWageBase(next as WageBase)}>
                <SelectTrigger id="wageBase" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {WAGE_BASES.map((option) => (
                    <SelectItem key={option} value={option}>
                      {WAGE_BASE_LABEL[option]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          <Field id="wageCeilingPaise" label="Wage ceiling each month (₹)" error={errors.wageCeilingPaise} hint="Optional. The monthly wage the rule below looks at.">
            <Input id="wageCeilingPaise" inputMode="decimal" value={ceiling} onChange={(event) => setCeiling(event.target.value)} placeholder="15000" />
          </Field>
          {ceiling.trim() !== "" && (
            <Field id="ceilingRule" label="What the ceiling does" error={errors.ceilingRule}>
              <Select value={ceilingRule} onValueChange={(next) => setCeilingRule(next as WageCeilingRule)}>
                <SelectTrigger id="ceilingRule" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {WAGE_CEILING_RULES.map((option) => (
                    <SelectItem key={option} value={option}>
                      {WAGE_CEILING_RULE_LABEL[option]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          <Field id="rounding" label="Rounding">
            <Select value={rounding} onValueChange={(next) => setRounding(next as EmployerCostRounding)}>
              <SelectTrigger id="rounding" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EMPLOYER_COST_ROUNDINGS.map((option) => (
                  <SelectItem key={option} value={option}>
                    {EMPLOYER_COST_ROUNDING_LABEL[option]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <ChoiceGroup legend="Applies to employee types" hint="Tick none for every type." options={EMPLOYEE_TYPES} labels={EMPLOYEE_TYPE_LABEL} chosen={types} onChange={setTypes} />
        </>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="sortOrder" label="Order on the payslip" error={errors.sortOrder} hint="Lowest first.">
          <Input id="sortOrder" type="number" inputMode="numeric" min={0} max={1000} step={1} value={order} onChange={(event) => setOrder(event.target.value)} />
        </Field>
        <Field id="active" label="Applies to new payslips">
          <Select value={active ? "yes" : "no"} onValueChange={(next) => setActive(next === "yes")}>
            <SelectTrigger id="active" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="yes">Yes</SelectItem>
              <SelectItem value="no">No, paused</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      </div>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
