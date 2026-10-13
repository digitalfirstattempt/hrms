"use client";

import {
  canAssignRole,
  EMPLOYEE_TYPE_LABEL,
  EMPLOYEE_TYPES,
  isShiftExempt,
  PAYMENT_FREQUENCIES,
  PAYMENT_FREQUENCY_LABEL,
  REPORTS_TO,
  ROLE_LABEL,
  ROLES,
  type EmployeeType,
  type PaymentFrequency,
  type Role,
} from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { errorMessage } from "@/lib/api/errors";
import { managerOptions } from "./org";
import { useCreateEmployee, useUpdateEmployee, type Employee, type OrgNode } from "./queries";

type Me = { id: string; role: Role };

/** Roles the signed-in user may give out. The API checks it again. */
function assignableRoles(me: Me): readonly Role[] {
  return ROLES.filter((role) => canAssignRole(me.role, role));
}

/** Create (no `employee`) or edit form, in a right-hand sheet. Only shown to the Owner and Managers. */
export function EmployeeFormSheet({
  open,
  onOpenChange,
  employee,
  tree,
  me,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employee?: Employee;
  tree: OrgNode[];
  me: Me;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{employee ? "Edit employee" : "Add employee"}</SheetTitle>
          <SheetDescription>
            {employee ? "Change their profile, role or reporting line." : "Create a staff account. Share the first password with them."}
          </SheetDescription>
        </SheetHeader>
        {/* Keyed so the fields reset to this person each time the sheet opens. */}
        {open && <EmployeeForm key={employee?.id ?? "new"} employee={employee} tree={tree} me={me} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function EmployeeForm({ employee, tree, me, onDone }: { employee?: Employee; tree: OrgNode[]; me: Me; onDone: () => void }) {
  const create = useCreateEmployee();
  const update = useUpdateEmployee();
  const mutation = employee ? update : create;
  const roles = assignableRoles(me);
  const [role, setRole] = useState<Role>(employee?.role ?? "RECRUITER");
  const [reportsToId, setReportsToId] = useState(employee?.reportsTo?.id ?? "");
  const [employeeType, setEmployeeType] = useState<EmployeeType>(employee?.employeeType ?? "FULL_TIME");
  const [paymentFrequency, setPaymentFrequency] = useState<PaymentFrequency>(employee?.paymentFrequency ?? "MONTHLY");
  const managers = managerOptions(tree, me, role, employee?.id);
  const needsManager = REPORTS_TO[role] !== null;
  // With a single possible manager there is nothing to choose, so pick them.
  const managerId = reportsToId || (managers.length === 1 ? (managers[0]?.id ?? "") : "");
  const managerLabel = ROLE_LABEL[REPORTS_TO[role] ?? role].toLowerCase();

  const onRoleChange = (value: string) => {
    const next = roles.find((r) => r === value);
    if (!next) return;
    setRole(next);
    if (!managerOptions(tree, me, next, employee?.id).some((m) => m.id === reportsToId)) setReportsToId("");
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "");
    const fields = {
      name: text("name"),
      email: text("email"),
      role,
      reportsToId: needsManager ? managerId || null : null,
      joiningDate: text("joiningDate") || null,
      department: text("department") || null,
      designation: text("designation") || null,
      employeeType,
      paymentFrequency,
      shiftStart: text("shiftStart") || null,
      shiftEnd: text("shiftEnd") || null,
    };
    const onSuccess = () => {
      toast.success(employee ? "Employee updated." : "Employee added.");
      onDone();
    };
    if (employee) update.mutate({ id: employee.id, body: fields }, { onSuccess });
    else create.mutate({ ...fields, password: text("password") }, { onSuccess });
  };

  return (
    <form className="flex flex-1 flex-col" onSubmit={onSubmit} aria-describedby={mutation.isError ? "employee-error" : undefined}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <Field id="name" label="Full name" required>
          <Input id="name" name="name" defaultValue={employee?.name} autoComplete="off" required maxLength={120} />
        </Field>
        <Field id="email" label="Work email" required>
          <Input id="email" name="email" type="email" defaultValue={employee?.email} autoComplete="off" required />
        </Field>
        {!employee && (
          <Field id="password" label="First password" required hint="At least 8 characters. They sign in with it.">
            <Input id="password" name="password" type="password" autoComplete="new-password" required minLength={8} />
          </Field>
        )}
        <Field id="role" label="Role" required>
          <Select value={role} onValueChange={onRoleChange}>
            <SelectTrigger id="role" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {roles.map((r) => (
                <SelectItem key={r} value={r}>
                  {ROLE_LABEL[r]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {needsManager && (
          <Field id="reportsTo" label="Reports to" required>
            <Select value={managerId} onValueChange={setReportsToId}>
              <SelectTrigger id="reportsTo" className="w-full">
                <SelectValue placeholder={managers.length ? `Choose ${/^[aeiou]/.test(managerLabel) ? "an" : "a"} ${managerLabel}` : "No one available"} />
              </SelectTrigger>
              <SelectContent>
                {managers.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.name}
                    {m.designation ? ` · ${m.designation}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        <Field id="joiningDate" label="Joining date">
          <Input id="joiningDate" name="joiningDate" type="date" defaultValue={employee?.joiningDate ?? ""} />
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="department" label="Department">
            <Input id="department" name="department" defaultValue={employee?.department ?? ""} maxLength={80} />
          </Field>
          <Field id="designation" label="Designation">
            <Input id="designation" name="designation" defaultValue={employee?.designation ?? ""} maxLength={80} />
          </Field>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="employeeType" label="Employee type" required>
            <Select value={employeeType} onValueChange={(v) => setEmployeeType(EMPLOYEE_TYPES.find((t) => t === v) ?? employeeType)}>
              <SelectTrigger id="employeeType" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EMPLOYEE_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>
                    {EMPLOYEE_TYPE_LABEL[t]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field id="paymentFrequency" label="Payment frequency" required>
            <Select
              value={paymentFrequency}
              onValueChange={(v) => setPaymentFrequency(PAYMENT_FREQUENCIES.find((f) => f === v) ?? paymentFrequency)}
            >
              <SelectTrigger id="paymentFrequency" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAYMENT_FREQUENCIES.map((f) => (
                  <SelectItem key={f} value={f}>
                    {PAYMENT_FREQUENCY_LABEL[f]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
        <fieldset className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
          <legend className="mb-2 text-sm font-medium">Shift</legend>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
            <Field id="shiftStart" label="Starts">
              <Input id="shiftStart" name="shiftStart" type="time" defaultValue={employee?.shiftStart ?? ""} />
            </Field>
            <Field id="shiftEnd" label="Ends">
              <Input id="shiftEnd" name="shiftEnd" type="time" defaultValue={employee?.shiftEnd ?? ""} />
            </Field>
          </div>
          <p className="text-xs text-muted-foreground">
            {isShiftExempt(role)
              ? "India time. The Owner can always sign in, whatever the shift."
              : "India time. They can sign in and use the app only during it. An end before the start runs overnight. Leave both empty for no limit."}
          </p>
        </fieldset>
        {mutation.isError && (
          <p id="employee-error" role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
            {errorMessage(mutation.error)}
          </p>
        )}
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Saving…" : employee ? "Save changes" : "Add employee"}
        </Button>
      </SheetFooter>
    </form>
  );
}

function Field({ id, label, required, hint, children }: { id: string; label: string; required?: boolean; hint?: string; children: React.ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
      <Label htmlFor={id}>
        {label}
        {required && (
          <span className="text-danger" aria-hidden>
            *
          </span>
        )}
      </Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
