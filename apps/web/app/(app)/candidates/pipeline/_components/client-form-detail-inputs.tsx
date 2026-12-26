"use client";

import type { ClientFormDetail } from "@fa/shared";
import { Field } from "@/components/patterns/field";
import { Input } from "@/components/ui/input";
import { todayInIndia } from "@/lib/datetime";
import type { DetailInputs } from "./client-form-details";

/**
 * One required input per detail of the client form the candidate does not have yet (T-2540, D-22533): email,
 * qualification, experience and date of birth. Saved on the candidate. Nothing renders when none is missing.
 */
export function ClientFormDetailInputs({
  idPrefix,
  missing,
  inputs,
  errors,
  onChange,
}: {
  idPrefix: string;
  missing: readonly ClientFormDetail[];
  inputs: DetailInputs;
  errors: Partial<Record<ClientFormDetail, string>>;
  onChange: (next: DetailInputs) => void;
}) {
  if (missing.length === 0) return null;
  const common = (name: keyof DetailInputs) => ({
    id: `${idPrefix}-detail-${name}`,
    value: inputs[name] ?? "",
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => onChange({ [name]: event.target.value }),
  });
  return (
    <fieldset className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <legend className="mb-2 text-sm font-medium">Missing on the candidate</legend>
      {missing.includes("email") && (
        <Field id={`${idPrefix}-detail-email`} label="Email" required error={errors.email}>
          <Input {...common("email")} inputMode="email" autoComplete="off" maxLength={254} />
        </Field>
      )}
      {missing.includes("education") && (
        <Field id={`${idPrefix}-detail-education`} label="Qualification" required error={errors.education}>
          <Input {...common("education")} maxLength={120} placeholder="B.Com" autoComplete="off" />
        </Field>
      )}
      {missing.includes("experienceMonths") && (
        <div className="grid grid-cols-2 items-start gap-4">
          <Field id={`${idPrefix}-detail-years`} label="Experience (years)" required error={errors.experienceMonths} hint="0 for a fresher.">
            <Input {...common("years")} inputMode="numeric" autoComplete="off" className="tabular" />
          </Field>
          <Field id={`${idPrefix}-detail-months`} label="Months">
            <Input {...common("months")} inputMode="numeric" autoComplete="off" className="tabular" />
          </Field>
        </div>
      )}
      {missing.includes("dateOfBirth") && (
        <Field id={`${idPrefix}-detail-dateOfBirth`} label="Date of birth" required error={errors.dateOfBirth}>
          <Input {...common("dateOfBirth")} type="date" max={todayInIndia()} className="tabular" />
        </Field>
      )}
    </fieldset>
  );
}
