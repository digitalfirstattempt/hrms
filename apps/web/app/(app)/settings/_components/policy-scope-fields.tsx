"use client";

import {
  EMPLOYEE_TYPES,
  EMPLOYEE_TYPE_LABEL,
  POLICY_SCOPE_DEPARTMENT_MAX,
  POLICY_SCOPE_KINDS,
  POLICY_SCOPE_LABEL,
  type EmployeeType,
  type PolicyScopeKind,
} from "@fa/shared";
import { Field } from "@/components/patterns/field";
import type { PickerOption } from "@/components/patterns/option-picker";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AutomationPersonPicker } from "./automation-person-picker";

/** Who a scoped policy applies to, as the form holds it (T-2149, D-2149). */
export interface PolicyScopeState {
  kind: PolicyScopeKind;
  department: string;
  employeeType: EmployeeType;
  person: PickerOption | null;
}

export const AGENCY_SCOPE: PolicyScopeState = { kind: "AGENCY", department: "", employeeType: "FULL_TIME", person: null };

/** The request fields for a scope: only the one the kind names. */
export function scopeBody(scope: PolicyScopeState) {
  switch (scope.kind) {
    case "AGENCY":
      return { scopeKind: scope.kind };
    case "DEPARTMENT":
      return { scopeKind: scope.kind, department: scope.department };
    case "EMPLOYEE_TYPE":
      return { scopeKind: scope.kind, employeeType: scope.employeeType };
    case "EMPLOYEE":
      return { scopeKind: scope.kind, userId: scope.person?.id ?? null };
  }
}

/** Whether the form names everything the kind needs. */
export function scopeReady(scope: PolicyScopeState): boolean {
  if (scope.kind === "DEPARTMENT") return scope.department.trim() !== "";
  if (scope.kind === "EMPLOYEE") return scope.person !== null;
  return true;
}

/** A row's scope in words for a list: "Department: Sales", "Employee group: Intern", "Deepa". */
export function scopeLine(row: {
  scopeKind: PolicyScopeKind;
  department: string | null;
  employeeType: EmployeeType | null;
  person: { name: string } | null;
}): string {
  switch (row.scopeKind) {
    case "AGENCY":
      return POLICY_SCOPE_LABEL.AGENCY;
    case "DEPARTMENT":
      return `Department: ${row.department ?? ""}`;
    case "EMPLOYEE_TYPE":
      return `Employee group: ${row.employeeType ? EMPLOYEE_TYPE_LABEL[row.employeeType] : ""}`;
    case "EMPLOYEE":
      return `Employee: ${row.person?.name ?? "removed person"}`;
  }
}

/** The "Applies to" fields: the kind, then the department, group or person it names. */
export function PolicyScopeFields({
  idPrefix,
  value,
  onChange,
  kinds = POLICY_SCOPE_KINDS,
}: {
  idPrefix: string;
  value: PolicyScopeState;
  onChange: (next: PolicyScopeState) => void;
  kinds?: readonly PolicyScopeKind[];
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field id={`${idPrefix}-scope`} label="Applies to" required hint="The most specific rule wins: employee, then group, then department, then agency.">
        <Select value={value.kind} onValueChange={(kind) => onChange({ ...value, kind: kind as PolicyScopeKind })}>
          <SelectTrigger id={`${idPrefix}-scope`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {kinds.map((kind) => (
              <SelectItem key={kind} value={kind}>
                {POLICY_SCOPE_LABEL[kind]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {value.kind === "DEPARTMENT" && (
        <Field id={`${idPrefix}-department`} label="Department" required hint="As on the employee profile; any case.">
          <Input
            id={`${idPrefix}-department`}
            value={value.department}
            maxLength={POLICY_SCOPE_DEPARTMENT_MAX}
            onChange={(event) => onChange({ ...value, department: event.target.value })}
          />
        </Field>
      )}
      {value.kind === "EMPLOYEE_TYPE" && (
        <Field id={`${idPrefix}-group`} label="Employee group" required>
          <Select value={value.employeeType} onValueChange={(type) => onChange({ ...value, employeeType: type as EmployeeType })}>
            <SelectTrigger id={`${idPrefix}-group`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EMPLOYEE_TYPES.map((type) => (
                <SelectItem key={type} value={type}>
                  {EMPLOYEE_TYPE_LABEL[type]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
      {value.kind === "EMPLOYEE" && (
        <AutomationPersonPicker
          id={`${idPrefix}-person`}
          label="Employee"
          selected={value.person}
          onSelect={(person) => onChange({ ...value, person })}
        />
      )}
    </div>
  );
}
