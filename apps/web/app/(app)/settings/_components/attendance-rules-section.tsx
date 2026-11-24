"use client";

import {
  ATTENDANCE_OVERTIME_FIELDS,
  ATTENDANCE_OVERTIME_FIELD_LABEL,
  ATTENDANCE_OVERTIME_LIMITS,
  ATTENDANCE_RULE_FIELDS,
  ATTENDANCE_RULE_FIELD_LABEL,
  ATTENDANCE_RULE_LIMITS,
  DEFAULT_PAGE_SIZE,
  PAYROLL_CYCLE_REASON_MAX,
  POLICY_SCOPE_LABEL,
  type AttendanceOvertimeField,
  type AttendanceRuleField,
  type PolicyScopeKind,
} from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { Field } from "@/components/patterns/field";
import { Form } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import type { PickerOption } from "@/components/patterns/option-picker";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTime } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import {
  useAddAttendanceRule,
  useArchiveAttendanceRule,
  useAttendanceRules,
  useEffectiveAttendanceRules,
  type AttendanceRule,
} from "./attendance-rules-queries";
import { AutomationPersonPicker } from "./automation-person-picker";
import { PolicyScopeFields, scopeBody, scopeLine, scopeReady, type PolicyScopeState } from "./policy-scope-fields";

const HEADING = "attendance-rules-heading";

/** A scope for these rules is never the whole agency: that is the Configuration rows. */
const KINDS: readonly PolicyScopeKind[] = ["DEPARTMENT", "EMPLOYEE_TYPE", "EMPLOYEE"];
const START: PolicyScopeState = { kind: "DEPARTMENT", department: "", employeeType: "FULL_TIME", person: null };
/** Every value a rule set may carry: the attendance values, then overtime (T-2331). */
const FIELDS = [...ATTENDANCE_RULE_FIELDS, ...ATTENDANCE_OVERTIME_FIELDS] as const;
type FormField = AttendanceRuleField | AttendanceOvertimeField;
const LABEL: Record<FormField, string> = { ...ATTENDANCE_RULE_FIELD_LABEL, ...ATTENDANCE_OVERTIME_FIELD_LABEL };
const LIMITS: Record<FormField, { min: number; max: number }> = { ...ATTENDANCE_RULE_LIMITS, ...ATTENDANCE_OVERTIME_LIMITS };
const EMPTY_VALUES: Record<FormField, string> = {
  idleMinutes: "",
  overtimeStandardMinutes: "",
  overtimeMultiplierBp: "",
  activeHoursTargetMinutes: "",
  lunchAllowanceMinutes: "",
  teaAllowanceMinutes: "",
  lateGraceMinutes: "",
  halfDayThresholdMinutes: "",
};

/** A rule set's values in a line: only what it sets. */
function valuesLine(row: AttendanceRule): string {
  const parts = FIELDS.filter((f) => row[f] !== null).map((f) => `${LABEL[f]}: ${row[f]}`);
  return parts.join(" · ");
}

/**
 * "Attendance rules" (T-2149, D-2149, ORG-058, ORG-061, NEW-018): the active-hours target, lunch and tea allowances, the late
 * mark grace, the half-day threshold, the inactivity (Idle and auto break) threshold and overtime for a department, an employee group or one employee. A blank value is not set here and falls to the next scope, then
 * to the agency's Configuration row. Owner only. The web resolves nothing: "Check one person" prints the API's values and sources.
 */
export function AttendanceRulesSection() {
  const [page, setPage] = useState(1);
  const [archived, setArchived] = useState(false);
  const list = useAttendanceRules(page, DEFAULT_PAGE_SIZE, archived);
  useClampPage(list.data, setPage);
  const add = useAddAttendanceRule();
  const remove = useArchiveAttendanceRule();
  const [scope, setScope] = useState<PolicyScopeState>(START);
  const [values, setValues] = useState(EMPTY_VALUES);
  const [reason, setReason] = useState("");
  const [removing, setRemoving] = useState<AttendanceRule | null>(null);
  const [checkPerson, setCheckPerson] = useState<PickerOption | null>(null);
  const effective = useEffectiveAttendanceRules(checkPerson?.id ?? null);

  const anyValue = FIELDS.some((f) => values[f].trim() !== "");
  const onAdd = () => {
    const numbers = Object.fromEntries(FIELDS.map((f) => [f, values[f].trim() === "" ? null : Number(values[f])]));
    add.mutate(
      { ...numbers, ...scopeBody(scope), reason },
      {
        onSuccess: () => {
          toast.success("Attendance rules saved.");
          setValues(EMPTY_VALUES);
          setReason("");
        },
      },
    );
  };

  return (
    <section aria-labelledby={HEADING} className="grid grid-cols-1 gap-4">
      <div>
        <h2 id={HEADING} className="text-xl font-semibold tracking-tight">
          Attendance rules
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Give a department, an employee group or one employee their own hours target, break allowances, late grace, inactivity threshold or overtime. A blank value
          keeps the next rule: employee, then group, then department, then the agency&apos;s Configuration. Saving a scope again replaces
          its rules.
        </p>
      </div>
      <Form error={add.error} className="grid gap-4 rounded-xl border bg-card p-4" onSubmit={onAdd}>
        <PolicyScopeFields idPrefix="attendance-rule" value={scope} onChange={setScope} kinds={KINDS} />
        <div className="grid gap-4 sm:grid-cols-2">
          {FIELDS.map((field) => (
            <Field key={field} id={`attendance-rule-${field}`} name={field} label={LABEL[field]} hint={field.startsWith("overtime") ? "Blank keeps the payroll policy." : "Blank keeps the next rule."}>
              <Input
                id={`attendance-rule-${field}`}
                type="number"
                min={LIMITS[field].min}
                max={LIMITS[field].max}
                value={values[field]}
                onChange={(event) => setValues({ ...values, [field]: event.target.value })}
              />
            </Field>
          ))}
        </div>
        <Field id="attendance-rule-reason" name="reason" label="Reason" required>
          <Input id="attendance-rule-reason" value={reason} maxLength={PAYROLL_CYCLE_REASON_MAX} onChange={(event) => setReason(event.target.value)} />
        </Field>
        <div>
          <Button type="submit" disabled={add.isPending || !reason.trim() || !anyValue || !scopeReady(scope)}>
            {add.isPending ? "Saving…" : "Save rules"}
          </Button>
        </div>
      </Form>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant={archived ? "outline" : "secondary"} aria-pressed={!archived} onClick={() => setArchived(false)}>
          In force
        </Button>
        <Button type="button" size="sm" variant={archived ? "secondary" : "outline"} aria-pressed={archived} onClick={() => setArchived(true)}>
          History
        </Button>
      </div>
      {list.error ? (
        <LoadError error={list.error} onRetry={() => void list.refetch()} />
      ) : list.isPending || !list.data ? (
        <Skeleton className="h-12" />
      ) : list.data.items.length === 0 ? (
        <p className="rounded-md border border-dashed px-4 py-4 text-center text-sm text-muted-foreground">
          {archived ? "No replaced or removed rules yet." : "No rules yet. Everyone works under the agency's Configuration."}
        </p>
      ) : (
        <>
          <ul className="divide-y rounded-md border">
            {list.data.items.map((row) => (
              <li key={row.id} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2 text-sm">
                <div className="grid min-w-0 gap-1">
                  <span className="font-medium break-words">{scopeLine(row)}</span>
                  <span className="break-words text-xs">{valuesLine(row)}</span>
                  <span className="break-words text-xs text-muted-foreground">
                    {row.reason} · {row.createdByName} · {formatDateTime(row.createdAt)}
                    {row.archivedAt && ` · ended ${formatDateTime(row.archivedAt)}${row.archivedByName ? ` by ${row.archivedByName}` : ""}`}
                  </span>
                </div>
                {!row.archivedAt && (
                  <Button type="button" size="sm" variant="outline" onClick={() => setRemoving(row)}>
                    Remove
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {list.data.total > list.data.pageSize && <Pager page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />}
        </>
      )}

      <div className="grid gap-2 rounded-xl border bg-card p-4">
        <h3 className="text-sm font-semibold">Check one person</h3>
        <AutomationPersonPicker id="attendance-rule-check" label="Employee" selected={checkPerson} onSelect={setCheckPerson} />
        {effective.error ? (
          <LoadError error={effective.error} />
        ) : effective.data ? (
          <ul className="grid gap-1 text-sm">
            {ATTENDANCE_RULE_FIELDS.map((field) => (
              <li key={field}>
                {ATTENDANCE_RULE_FIELD_LABEL[field]}: <span className="font-medium tabular-nums">{effective.data[field].value}</span>{" "}
                <span className="text-muted-foreground">({POLICY_SCOPE_LABEL[effective.data[field].scopeKind]})</span>
              </li>
            ))}
            {ATTENDANCE_OVERTIME_FIELDS.map((field) => (
              <li key={field}>
                {ATTENDANCE_OVERTIME_FIELD_LABEL[field]}:{" "}
                <span className="font-medium tabular-nums">{effective.data[field] ?? "payroll policy"}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <ArchiveDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title="Remove these rules?"
        description={removing ? `${scopeLine(removing)} goes back to the next rule. The rules stay in the history.` : ""}
        confirmLabel="Remove"
        pendingLabel="Removing…"
        pending={remove.isPending}
        onConfirm={() =>
          removing &&
          remove.mutate(removing.id, {
            onSuccess: () => {
              toast.success("Rules removed.");
              setRemoving(null);
            },
            onError: (error) => toast.error(errorMessage(error)),
          })
        }
      />
    </section>
  );
}
