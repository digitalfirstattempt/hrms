"use client";

import { DEFAULT_PAGE_SIZE, PAYROLL_CYCLE_POLICY_WRITE_ROLES, PAYROLL_CYCLE_REASON_MAX, PAYROLL_CYCLE_START_DAY_MAX } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { currentMonthInIndia, formatBusinessDate, todayInIndia } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { useAddPayrollCyclePolicy, usePayrollCycleForMonth, usePayrollCyclePolicies } from "./payroll-cycle-queries";

const HEADING = "payroll-cycle-heading";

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

  const onAdd = () => {
    add.mutate(
      { effectiveFrom, cycleStartDay: Number(startDay), reason },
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
          The day a payroll cycle starts. A change is a new version with an effective date; cycles before it keep the rules they ran with.
        </p>
      </div>
      {current.data && (
        <p className="rounded-md border bg-card px-3 py-2 text-sm">
          This month&apos;s cycle runs <span className="font-medium">{formatBusinessDate(current.data.first)}</span> to{" "}
          <span className="font-medium">{formatBusinessDate(current.data.last)}</span>
          {current.data.version === null ? " (calendar month, no version set)." : ` (version ${current.data.version}).`}
        </p>
      )}
      {canEdit && (
        <Form error={add.error} className="grid gap-4 rounded-xl border bg-card p-4" onSubmit={onAdd}>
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
          <Field id="reason" label="Reason" required>
            <Input id="reason" value={reason} maxLength={PAYROLL_CYCLE_REASON_MAX} onChange={(event) => setReason(event.target.value)} />
          </Field>
          <div>
            <Button type="submit" disabled={add.isPending || !reason.trim() || !effectiveFrom}>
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
