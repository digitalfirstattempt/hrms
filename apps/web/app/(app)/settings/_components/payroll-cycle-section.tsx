"use client";

import {
  DEFAULT_PAGE_SIZE,
  OVERTIME_STANDARD_MINUTES_DEFAULT,
  OVERTIME_STANDARD_MINUTES_MAX,
  OVERTIME_STANDARD_MINUTES_MIN,
  PAYROLL_CYCLE_POLICY_WRITE_ROLES,
  PAYROLL_CYCLE_REASON_MAX,
  PAYROLL_CYCLE_START_DAY_MAX,
} from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { currentMonthInIndia, formatBusinessDate, todayInIndia } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { useAddPayrollCyclePolicy, usePayrollCycleForMonth, usePayrollCyclePolicies } from "./payroll-cycle-queries";
import { AGENCY_SCOPE, PolicyScopeFields, scopeBody, scopeLine, scopeReady, type PolicyScopeState } from "./policy-scope-fields";

const HEADING = "payroll-cycle-heading";

/** Overtime pay choices (T-1911, D-1911): basis points of the hourly rate; "none" = overtime is not paid. */
const OVERTIME_CHOICES = [
  { value: "none", label: "Overtime is not paid" },
  { value: "10000", label: "1 times the hourly rate" },
  { value: "12500", label: "1.25 times" },
  { value: "15000", label: "1.5 times" },
  { value: "20000", label: "2 times" },
] as const;

/** A version's rules in a sentence for the list. */
function rulesLine(row: { overtimeMultiplierBp: number | null; overtimeStandardMinutes: number; unpaidLeaveDeducts: boolean }) {
  const overtime =
    row.overtimeMultiplierBp === null
      ? "overtime not paid"
      : `overtime at ${row.overtimeMultiplierBp / 10000} times past ${row.overtimeStandardMinutes / 60} hours a day`;
  return `${overtime}, unpaid leave ${row.unpaidLeaveDeducts ? "takes pay off" : "takes nothing off"}`;
}

/**
 * "Payroll cycle" (T-1636, D-1161): dated versions of the cycle rules. The Owner adds a version with an effective date today
 * or later and a reason; earlier cycles keep the version they ran with. Accounts reads. The web decides nothing: the dates of
 * the current month's cycle and the version in force are the API's.
 */
export function PayrollCycleSection() {
  const { role } = useCurrentUser();
  const canEdit = (PAYROLL_CYCLE_POLICY_WRITE_ROLES as readonly string[]).includes(role);
  const [page, setPage] = useState(1);
  const list = usePayrollCyclePolicies(page, DEFAULT_PAGE_SIZE);
  useClampPage(list.data, setPage);
  const month = currentMonthInIndia();
  const current = usePayrollCycleForMonth(month);
  const add = useAddPayrollCyclePolicy();
  const [effectiveFrom, setEffectiveFrom] = useState(todayInIndia());
  const [startDay, setStartDay] = useState("1");
  const [reason, setReason] = useState("");
  const [overtime, setOvertime] = useState("none");
  const [standardMinutes, setStandardMinutes] = useState(String(OVERTIME_STANDARD_MINUTES_DEFAULT));
  const [leaveDeducts, setLeaveDeducts] = useState(true);
  const [scope, setScope] = useState<PolicyScopeState>(AGENCY_SCOPE);

  const onAdd = () => {
    add.mutate(
      {
        effectiveFrom,
        cycleStartDay: Number(startDay),
        overtimeMultiplierBp: overtime === "none" ? null : Number(overtime),
        overtimeStandardMinutes: Number(standardMinutes),
        unpaidLeaveDeducts: leaveDeducts,
        reason,
        ...scopeBody(scope),
      },
      {
        onSuccess: () => {
          toast.success("Payroll cycle version added.");
          setReason("");
        },
      },
    );
  };

  return (
    <section aria-labelledby={HEADING} className="grid gap-4">
      <div>
        <h2 id={HEADING} className="text-xl font-semibold tracking-tight">
          Payroll cycle
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          The day a payroll cycle starts. A change is a new version with an effective date; cycles before it keep the rules they ran with. A
          version can apply to a department, an employee group or one employee; each person runs on the most specific one.
        </p>
      </div>
      {current.data && (
        <p className="rounded-md border bg-card px-3 py-2 text-sm">
          This month&apos;s cycle runs <span className="font-medium">{formatBusinessDate(current.data.first)}</span> to{" "}
          <span className="font-medium">{formatBusinessDate(current.data.last)}</span>
          {current.data.version === null ? " (calendar month, no version set)." : ` (version ${current.data.version}).`} People with their own
          version may run on another cycle.
        </p>
      )}
      {canEdit && (
        <Form error={add.error} className="grid gap-4 rounded-xl border bg-card p-4" onSubmit={onAdd}>
          <PolicyScopeFields idPrefix="payroll-cycle" value={scope} onChange={setScope} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="effectiveFrom" label="Effective from" required hint="Today or later.">
              <Input id="effectiveFrom" type="date" value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} />
            </Field>
            <Field id="cycleStartDay" label="Cycle starts on day" required hint="1 is the calendar month; 26 means the 26th to the 25th.">
              <Input
                id="cycleStartDay"
                type="number"
                min={1}
                max={PAYROLL_CYCLE_START_DAY_MAX}
                value={startDay}
                onChange={(event) => setStartDay(event.target.value)}
              />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="overtimeMultiplierBp" label="Overtime" hint="Worked time past the standard day, from attendance.">
              <Select value={overtime} onValueChange={setOvertime}>
                <SelectTrigger id="overtimeMultiplierBp" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {OVERTIME_CHOICES.map((choice) => (
                    <SelectItem key={choice.value} value={choice.value}>
                      {choice.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id="overtimeStandardMinutes" label="Standard day (minutes)" hint="Minutes past this count as overtime.">
              <Input
                id="overtimeStandardMinutes"
                type="number"
                min={OVERTIME_STANDARD_MINUTES_MIN}
                max={OVERTIME_STANDARD_MINUTES_MAX}
                value={standardMinutes}
                onChange={(event) => setStandardMinutes(event.target.value)}
              />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={leaveDeducts} onChange={(event) => setLeaveDeducts(event.target.checked)} />
            Approved unpaid leave takes pay off
          </label>
          <Field id="reason" label="Reason" required>
            <Input id="reason" value={reason} maxLength={PAYROLL_CYCLE_REASON_MAX} onChange={(event) => setReason(event.target.value)} />
          </Field>
          <div>
            <Button type="submit" disabled={add.isPending || !reason.trim() || !effectiveFrom || !scopeReady(scope)}>
              {add.isPending ? "Adding…" : "Add version"}
            </Button>
          </div>
        </Form>
      )}
      {list.error ? (
        <LoadError error={list.error} onRetry={() => void list.refetch()} />
      ) : list.isPending || !list.data ? (
        <Skeleton className="h-12" />
      ) : list.data.items.length === 0 ? (
        <p className="rounded-md border border-dashed px-4 py-4 text-center text-sm text-muted-foreground">No versions yet. Payroll runs on the calendar month.</p>
      ) : (
        <>
          <ul className="divide-y rounded-md border">
            {list.data.items.map((row) => (
              <li key={row.id} className="grid gap-1 px-3 py-2 text-sm">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">Version {row.version}</span>
                  <span>
                    from {formatBusinessDate(row.effectiveFrom)}, cycle starts on day {row.cycleStartDay}
                  </span>
                  {row.inForce && <Badge variant="secondary">In force</Badge>}
                </span>
                <span className="break-words text-xs">{scopeLine(row)}</span>
                <span className="break-words text-xs text-muted-foreground">{rulesLine(row)}</span>
                <span className="break-words text-xs text-muted-foreground">
                  {row.reason} · {row.createdByName}
                </span>
              </li>
            ))}
          </ul>
          {list.data.total > list.data.pageSize && <Pager page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />}
        </>
      )}
    </section>
  );
}
