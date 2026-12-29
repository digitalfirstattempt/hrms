"use client";

import { DEFAULT_PAGE_SIZE, DEFAULT_WEEKLY_OFF_DAYS, PAYROLL_CYCLE_REASON_MAX, type PolicyScopeKind } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import { useAddWeeklyOffOverride, useArchiveWeeklyOffOverride, useWeeklyOffOverrides, type WeeklyOffOverride } from "./leave-policy-queries";
import { PolicyScopeFields, scopeBody, scopeLine, scopeReady, type PolicyScopeState } from "./policy-scope-fields";
import { WeekdayChecks, weekdaysLine } from "./weekday-checks";

/** Never the whole agency: that is the Weekly offs card. */
const KINDS: readonly PolicyScopeKind[] = ["DEPARTMENT", "EMPLOYEE_TYPE", "EMPLOYEE"];
const START: PolicyScopeState = { kind: "DEPARTMENT", department: "", employeeType: "FULL_TIME", person: null };

/**
 * Weekly offs of a department, an employee group or one employee (T-2331a, D-22331a). They replace the agency's days for the
 * people they reach, the most specific one first; the API resolves them for leave, attendance and payroll.
 */
export function WeeklyOffOverridesCard() {
  const [page, setPage] = useState(1);
  const [archived, setArchived] = useState(false);
  const list = useWeeklyOffOverrides(page, DEFAULT_PAGE_SIZE, archived);
  useClampPage(list.data, setPage);
  const add = useAddWeeklyOffOverride();
  const remove = useArchiveWeeklyOffOverride();
  const [scope, setScope] = useState<PolicyScopeState>(START);
  const [days, setDays] = useState<number[]>([...DEFAULT_WEEKLY_OFF_DAYS]);
  const [reason, setReason] = useState("");
  const [removing, setRemoving] = useState<WeeklyOffOverride | null>(null);

  const show = (history: boolean) => {
    setArchived(history);
    setPage(1);
  };
  const onAdd = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    add.mutate(
      { ...scopeBody(scope), days, reason },
      {
        onSuccess: () => {
          toast.success("Weekly offs saved.");
          setDays([...DEFAULT_WEEKLY_OFF_DAYS]);
          setReason("");
        },
      },
    );
  };

  return (
    <div className="grid gap-4 rounded-xl border bg-card p-4">
      <div>
        <h3 className="text-base font-semibold">Weekly offs for some people</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Give a department, an employee group or one employee their own weekly offs instead of the agency&apos;s. Attendance, new leave
          requests and payslips not yet generated follow the new days, past months included. Leave already asked for and payslips already
          generated keep theirs.
        </p>
      </div>
      <Form error={add.error} className="grid gap-4" onSubmit={onAdd}>
        <PolicyScopeFields idPrefix="weekly-off" value={scope} onChange={setScope} kinds={KINDS} />
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">Weekly off days</legend>
          <WeekdayChecks days={days} onChange={setDays} />
          <p className="text-xs text-muted-foreground">
            {days.length === 7 ? "At least one day of the week must be a working day." : days.length === 0 ? "None ticked: no weekly off for these people." : `Off on ${weekdaysLine(days)}.`}
          </p>
        </fieldset>
        <Field id="weekly-off-reason" name="reason" label="Reason" required>
          <Input id="weekly-off-reason" value={reason} maxLength={PAYROLL_CYCLE_REASON_MAX} onChange={(event) => setReason(event.target.value)} />
        </Field>
        <FormErrorNote />
        <div>
          <Button type="submit" disabled={add.isPending || !reason.trim() || days.length === 7 || !scopeReady(scope)}>
            {add.isPending ? "Saving…" : "Save weekly offs"}
          </Button>
        </div>
      </Form>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant={archived ? "outline" : "secondary"} aria-pressed={!archived} onClick={() => show(false)}>
          In force
        </Button>
        <Button type="button" size="sm" variant={archived ? "secondary" : "outline"} aria-pressed={archived} onClick={() => show(true)}>
          History
        </Button>
      </div>
      {list.error ? (
        <LoadError error={list.error} compact onRetry={() => void list.refetch()} />
      ) : list.isPending || !list.data ? (
        <Skeleton className="h-12" />
      ) : list.data.items.length === 0 ? (
        <p className="rounded-md border border-dashed px-4 py-4 text-center text-sm text-muted-foreground">
          {archived ? "Nothing replaced or removed yet." : "None yet. Everyone has the agency's weekly offs."}
        </p>
      ) : (
        <>
          <ul className="divide-y rounded-md border">
            {list.data.items.map((row) => (
              <li key={row.id} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2 text-sm">
                <div className="grid min-w-0 gap-1">
                  <span className="font-medium break-words">{scopeLine(row)}</span>
                  <span className="text-xs">{weekdaysLine(row.days)}</span>
                  <span className="break-words text-xs text-muted-foreground">
                    {row.reason} · {row.createdByName} · {formatDateTimeWithYear(row.createdAt)}
                    {row.archivedAt && ` · ended ${formatDateTimeWithYear(row.archivedAt)}${row.archivedByName ? ` by ${row.archivedByName}` : ""}`}
                  </span>
                </div>
                {!row.archivedAt && (
                  <Button type="button" size="sm" variant="outline" aria-label={`Remove weekly offs of ${scopeLine(row)}`} onClick={() => setRemoving(row)}>
                    Remove
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {list.data.total > list.data.pageSize && <Pager page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />}
        </>
      )}

      <ArchiveDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title="Remove these weekly offs?"
        description={removing ? `${scopeLine(removing)} goes back to the next rule, or the agency's weekly offs. These stay in the history.` : ""}
        confirmLabel="Remove"
        pendingLabel="Removing…"
        pending={remove.isPending}
        onConfirm={() =>
          removing &&
          remove.mutate(removing.id, {
            onSuccess: () => {
              toast.success("Weekly offs removed.");
              setRemoving(null);
            },
            onError: (error) => toast.error(errorMessage(error)),
          })
        }
      />
    </div>
  );
}
