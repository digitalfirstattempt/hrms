"use client";

import { DEFAULT_PAGE_SIZE, RETENTION_CLASS_DESCRIPTION, RETENTION_CLASS_LABEL, RETENTION_TRIGGER_LABEL } from "@fa/shared";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { usePurgeExpired, useRetentionPolicies, useRetentionRuns, useSetRetentionPolicy, type RetentionPolicy } from "./retention-queries";

/**
 * Owner-only "Data retention" (T-869, F-136, D-207, D-208): how long each kind of operational data is kept, what is past
 * that now, a confirmed "delete now", and the history of every purge. Business records are archived, never listed here.
 * The API checks the days, counts the rows and deletes; this only shows them.
 */
export function RetentionSection() {
  const { data, error, isPending, refetch } = useRetentionPolicies();
  const [confirming, setConfirming] = useState(false);
  const purge = usePurgeExpired();
  const expired = data?.reduce((sum, policy) => sum + policy.expired, 0) ?? 0;

  const onConfirm = () =>
    purge.mutate(undefined, {
      onSuccess: (done) => {
        const total = done.reduce((sum, item) => sum + item.deleted, 0);
        toast.success(total === 0 ? "Nothing was past its keep time." : `Deleted ${total} ${total === 1 ? "row" : "rows"}.`);
        setConfirming(false);
      },
      onError: (err) => {
        toast.error(errorMessage(err));
        setConfirming(false);
      },
    });

  return (
    <section aria-labelledby="retention-heading" className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="retention-heading" className="text-xl font-semibold tracking-tight">
            Data retention
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            How long sign-in records, ended device sessions, read notifications and the automation run log are kept. Older rows are deleted for good, once an hour; the row-by-row details of a data migration import are cleared and its counts kept. Candidates, clients, invoices, pay and the
            other business records are never deleted here: they are archived.
          </p>
        </div>
        <Button variant="outline" onClick={() => setConfirming(true)} disabled={!data || expired === 0}>
          <Trash2 /> Delete expired data now
        </Button>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <div className="grid gap-3" aria-busy="true">
          <Skeleton className="h-28 rounded-xl" />
          <Skeleton className="h-28 rounded-xl" />
        </div>
      ) : (
        <ul className="grid gap-3">
          {data.map((policy) => (
            <li key={policy.dataClass}>
              <PolicyRow policy={policy} />
            </li>
          ))}
        </ul>
      )}
      <RunsCard />
      <ArchiveDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Delete expired data now?"
        description={`${expired} ${expired === 1 ? "row is" : "rows are"} past ${expired === 1 ? "its" : "their"} keep time. They are deleted or cleared for good and cannot be brought back. The purge is recorded in the audit trail.`}
        confirmLabel="Delete now"
        pendingLabel="Deleting…"
        pending={purge.isPending}
        onConfirm={onConfirm}
      />
    </section>
  );
}

function PolicyRow({ policy }: { policy: RetentionPolicy }) {
  const save = useSetRetentionPolicy();
  const [draft, setDraft] = useState(String(policy.days));
  const id = `retention-${policy.dataClass}`;
  const next = /^\d+$/.test(draft.trim()) ? Number(draft) : null;
  const dirty = next !== policy.days;
  const label = RETENTION_CLASS_LABEL[policy.dataClass];

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (next === null) return;
    save.mutate({ dataClass: policy.dataClass, days: next }, { onSuccess: () => toast.success(`${label} will be kept for ${next} days.`) });
  };

  return (
    <Form error={save.error} onSubmit={onSubmit} className="rounded-xl border bg-card p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1">
          <Field
            id={id}
            name="days"
            label={`${label}: keep for (days)`}
            hint={`${RETENTION_CLASS_DESCRIPTION[policy.dataClass]} From ${policy.minDays} to ${policy.maxDays} days.`}
            error={next === null ? "Enter a whole number of days." : null}
          >
            <Input
              id={id}
              type="number"
              inputMode="numeric"
              min={policy.minDays}
              max={policy.maxDays}
              step={1}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              {...invalidProps(id, next === null ? "invalid" : null)}
            />
          </Field>
        </div>
        <Button type="submit" disabled={!dirty || next === null || save.isPending}>
          {save.isPending ? "Saving…" : "Save"}
        </Button>
      </div>
      <FormErrorNote />
      <p className="mt-3 text-xs text-muted-foreground">
        {policy.updatedAt && policy.updatedByName ? `Set by ${policy.updatedByName} on ${formatDateTimeWithYear(policy.updatedAt)}. ` : "Never changed. "}
        Default: {policy.defaultDays} days. Past the keep time now: <span className="tabular font-medium text-foreground">{policy.expired}</span>.
        {policy.lastRun ? ` Last deletion: ${policy.lastRun.deleted} ${policy.lastRun.deleted === 1 ? "row" : "rows"}, ${formatDateTimeWithYear(policy.lastRun.at)}.` : ""}
      </p>
    </Form>
  );
}

function RunsCard() {
  const [page, setPage] = useState(1);
  const { data, error, isPending, refetch } = useRetentionRuns(page, DEFAULT_PAGE_SIZE);
  return (
    <div className="grid gap-3">
      <h3 className="text-base font-semibold">Deletion history</h3>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-20 rounded-xl" aria-busy="true" />
      ) : data.items.length === 0 ? (
        <EmptyState icon={Trash2} title="Nothing deleted yet" hint="Each deletion of expired data is listed here." compact />
      ) : (
        <div className="rounded-xl border bg-card">
          <ul className="divide-y">
            {data.items.map((run) => (
              <li key={run.id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="min-w-0 font-medium">
                  {RETENTION_CLASS_LABEL[run.dataClass]}: <span className="tabular">{run.deleted}</span> {run.deleted === 1 ? "row" : "rows"} older than {run.days} days
                </p>
                <p className="tabular shrink-0 text-sm text-muted-foreground">
                  {run.ranByName ? `${RETENTION_TRIGGER_LABEL[run.trigger]}: ${run.ranByName}` : RETENTION_TRIGGER_LABEL[run.trigger]} · {formatDateTimeWithYear(run.createdAt)}
                </p>
              </li>
            ))}
          </ul>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </div>
        </div>
      )}
    </div>
  );
}
