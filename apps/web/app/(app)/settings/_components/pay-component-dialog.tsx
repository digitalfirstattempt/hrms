"use client";

import { DEDUCTION_CATEGORIES, DEDUCTION_CATEGORY_LABEL, EMPLOYEE_TYPES, EMPLOYEE_TYPE_LABEL, PAY_COMPONENT_KINDS, PAY_COMPONENT_KIND_LABEL, PAY_COMPONENT_NAME_MAX, ROLES, ROLE_LABEL, type DeductionCategory, type EmployeeType, type PayComponentKind, type Role } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { ChoiceGroup } from "@/components/patterns/choice-group";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { basisPointsToPercentText, departmentsError, effectiveFromError, parseDepartments, percentTextToBasisPoints } from "@/lib/deductions";
import { todayInIndia } from "@/lib/datetime";
import { paiseToRupeeInput, rupeeInputToPaise } from "@/lib/money";
import type { PayComponent, PayComponentBody, SaveMutation } from "./pay-component-types";

type Props = {
  open: boolean;
  component: PayComponent | null;
  onOpenChange: (open: boolean) => void;
  /** "deduction", "earning" or "contribution": the words on the form. */
  noun: string;
  /** What the component does to gross pay: "Taken off" or "Added to". */
  action: string;
  /** The label of the "use it on new payslips" select; defaults to `${action} new payslips`. */
  activeLabel?: string;
  /** A deduction may have a yearly limit by law (T-753, D-079); an earning has none. */
  yearlyLimit: boolean;
  /** A deduction may apply to only some roles or employee types (T-752, D-085); an earning applies to everyone. */
  applicability?: boolean;
  /** A deduction carries a statutory kind: the EPFO file reads the employee PF share by it (T-1340, D-1123). */
  statutoryKind?: boolean;
  /** A deduction is effective-dated and may be limited to departments (T-2337, D-22337): an edit makes a new version. */
  versioned?: boolean;
  placeholders: { percent: string; flat: string; cap: string; yearlyCap: string };
  create: SaveMutation<PayComponentBody>;
  update: SaveMutation<{ id: string; body: PayComponentBody }>;
};

/** Add or edit a deduction or an earning (T-505 D-077, T-750 D-083). `component` null with `open` = add. */
export function PayComponentDialog({ open, component, onOpenChange, ...form }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>{open && <PayComponentForm key={component?.id ?? "new"} component={component} onDone={() => onOpenChange(false)} {...form} />}</DialogContent>
    </Dialog>
  );
}

function PayComponentForm({ component, onDone, noun, action, activeLabel, yearlyLimit, applicability = false, statutoryKind = false, versioned = false, placeholders, create, update }: Omit<Props, "open" | "onOpenChange"> & { onDone: () => void }) {
  const mutation = component ? update : create;

  const [name, setName] = useState(component?.name ?? "");
  const [kind, setKind] = useState<PayComponentKind>(component?.kind ?? "PERCENT_OF_GROSS");
  const [value, setValue] = useState(component ? (component.kind === "FLAT_PAISE" ? paiseToRupeeInput(component.value) : basisPointsToPercentText(component.value)) : "");
  const [cap, setCap] = useState(component?.capPaise != null ? paiseToRupeeInput(component.capPaise) : "");
  const [yearlyCap, setYearlyCap] = useState(component?.yearlyCapPaise != null ? paiseToRupeeInput(component.yearlyCapPaise) : "");
  const [category, setCategory] = useState<DeductionCategory>(component?.category ?? "OTHER");
  const [roles, setRoles] = useState<Role[]>(component?.appliesToRoles ?? []);
  const [types, setTypes] = useState<EmployeeType[]>(component?.appliesToEmployeeTypes ?? []);
  const [departments, setDepartments] = useState((component?.appliesToDepartments ?? []).join(", "));
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [order, setOrder] = useState(String(component?.sortOrder ?? 0));
  const [active, setActive] = useState(component ? component.active : true);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const Noun = noun.charAt(0).toUpperCase() + noun.slice(1);
  const percent = kind === "PERCENT_OF_GROSS";

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!name.trim()) found.name = "Enter a name.";
    const amount = percent ? percentTextToBasisPoints(value) : rupeeInputToPaise(value);
    if (amount === null || amount === undefined || amount <= 0) {
      found.value = percent ? "Enter a percentage above 0, up to 100, with at most two decimals." : "Enter an amount in rupees above 0.";
    }
    const capPaise = percent ? rupeeInputToPaise(cap) : null;
    if (capPaise === undefined || capPaise === 0) found.capPaise = "Enter an amount in rupees above 0, or leave it empty for no cap.";
    const yearlyCapPaise = yearlyLimit ? rupeeInputToPaise(yearlyCap) : null;
    if (yearlyCapPaise === undefined || yearlyCapPaise === 0) found.yearlyCapPaise = "Enter an amount in rupees above 0, or leave it empty for no yearly limit.";
    const sortOrder = Number(order);
    if (order.trim() === "" || !Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 1000) found.sortOrder = "Enter a whole number from 0 to 1000.";
    if (versioned) {
      const departmentProblem = departmentsError(departments);
      if (departmentProblem) found.departments = departmentProblem;
      const dateProblem = effectiveFromError(effectiveFrom, todayInIndia(), component !== null);
      if (dateProblem) found.effectiveFrom = dateProblem;
    }
    setErrors(found);
    if (Object.keys(found).length > 0 || !amount || capPaise === undefined || yearlyCapPaise === undefined) return;

    const body: PayComponentBody = { name: name.trim(), kind, value: amount, capPaise, active, sortOrder, ...(yearlyLimit ? { yearlyCapPaise } : {}), ...(statutoryKind ? { category } : {}), ...(applicability ? { appliesToRoles: roles, appliesToEmployeeTypes: types } : {}), ...(versioned ? { appliesToDepartments: parseDepartments(departments), ...(effectiveFrom ? { effectiveFrom } : {}) } : {}) };
    const done = () => {
      toast.success(component ? `${Noun} saved.` : `${Noun} added.`);
      onDone();
    };
    if (component) update.mutate({ id: component.id, body }, { onSuccess: done });
    else create.mutate(body, { onSuccess: done });
  };

  return (
    <Form error={mutation.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>{component ? `Edit ${noun}` : `Add ${noun}`}</DialogTitle>
        <DialogDescription>
          {versioned && component
            ? `${action} gross pay from the day you choose. A change is saved as a new version; payroll for earlier months keeps the rule it used.`
            : `${action} gross pay on every payslip written from now on. Payslips already issued keep the amounts they have.`}
        </DialogDescription>
      </DialogHeader>
      <Field id="name" label="Name" required error={errors.name} hint="As printed on the payslip.">
        <Input id="name" value={name} maxLength={PAY_COMPONENT_NAME_MAX} onChange={(event) => setName(event.target.value)} />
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
        <Input id="value" inputMode="decimal" value={value} onChange={(event) => setValue(event.target.value)} placeholder={percent ? placeholders.percent : placeholders.flat} />
      </Field>
      {percent && (
        <Field id="capPaise" label="Most per month (₹)" error={errors.capPaise} hint="Optional. Leave empty for no limit.">
          <Input id="capPaise" inputMode="decimal" value={cap} onChange={(event) => setCap(event.target.value)} placeholder={placeholders.cap} />
        </Field>
      )}
      {yearlyLimit && (
      <Field id="yearlyCapPaise" label="Most per financial year (₹)" error={errors.yearlyCapPaise} hint="Optional. For a yearly limit by law: it stops once a person has paid this much from 1 April to 31 March.">
        <Input id="yearlyCapPaise" inputMode="decimal" value={yearlyCap} onChange={(event) => setYearlyCap(event.target.value)} placeholder={placeholders.yearlyCap} />
      </Field>
      )}
      {statutoryKind && (
        <Field id="category" label="Statutory kind" hint="Mark the employee's own PF so the EPFO ECR file can carry it. Leave as Other for everything else.">
          <Select value={category} onValueChange={(next) => setCategory(next as DeductionCategory)}>
            <SelectTrigger id="category" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DEDUCTION_CATEGORIES.map((option) => (
                <SelectItem key={option} value={option}>
                  {DEDUCTION_CATEGORY_LABEL[option]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
      {applicability && (
        <>
          <ChoiceGroup legend="Applies to roles" hint="Tick none for every role." options={ROLES} labels={ROLE_LABEL} chosen={roles} onChange={setRoles} />
          <ChoiceGroup legend="Applies to employee types" hint="Tick none for every type." options={EMPLOYEE_TYPES} labels={EMPLOYEE_TYPE_LABEL} chosen={types} onChange={setTypes} />
        </>
      )}
      {versioned && (
        <>
          <Field id="departments" label="Applies to departments" error={errors.departments} hint="Optional. Separate with commas, as on the employee profile. Leave empty for every department. A person's own exception still wins.">
            <Input id="departments" value={departments} onChange={(event) => setDepartments(event.target.value)} placeholder="Sales, Operations" />
          </Field>
          <Field id="effectiveFrom" label="Effective from" error={errors.effectiveFrom} hint={component ? "Optional. Leave empty for the first day of next month. Today or later." : "Optional. Leave empty to apply to every payroll month."}>
            <Input id="effectiveFrom" type="date" min={component ? todayInIndia() : undefined} value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} />
          </Field>
        </>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="sortOrder" label="Order on the payslip" error={errors.sortOrder} hint="Lowest first.">
          <Input id="sortOrder" type="number" inputMode="numeric" min={0} max={1000} step={1} value={order} onChange={(event) => setOrder(event.target.value)} />
        </Field>
        <Field id="active" label={activeLabel ?? `${action} new payslips`}>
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
