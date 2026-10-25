"use client";

import { DEFAULT_PAGE_SIZE, PAY_COMPONENT_ACTION_LABEL } from "@fa/shared";
import { Archive, Pencil, Plus, UserRoundX } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { describeRate } from "@/lib/deductions";
import { useClampPage } from "@/lib/pagination";
import { DeductionOverrideDialog } from "./deduction-override-dialog";
import {
  useArchiveDeductionOverride,
  useDeductionOverrideChanges,
  useDeductionOverrides,
  type DeductionOverride,
} from "./deduction-override-queries";

type Terms = Pick<DeductionOverride, "exempt" | "kind" | "value" | "capPaise">;

/** What an exception does: "Exempt" or the rate the person pays instead. */
function describeTerms({ exempt, kind, value, capPaise }: Terms): string {
  return exempt || kind === null || value === null ? "Exempt" : describeRate({ kind, value, capPaise, yearlyCapPaise: null });
}

/**
 * Owner-only "Deduction exceptions" (T-752, D-085): a person exempt from a deduction, or paying a different rate.
 * It beats the deduction's role and employee-type limits. The next payroll run reads it; issued payslips keep theirs.
 */
export function DeductionOverridesSection() {
  const [page, setPage] = useState(1);
  const { data, error, isPending, refetch } = useDeductionOverrides(page, DEFAULT_PAGE_SIZE);
  useClampPage(data, setPage);
  const [editing, setEditing] = useState<{ override: DeductionOverride | null } | null>(null);
  const [archiving, setArchiving] = useState<DeductionOverride | null>(null);
  const archive = useArchiveDeductionOverride();

  const onArchive = () => {
    if (!archiving) return;
    archive.mutate(archiving.id, {
      onSuccess: () => {
        toast.success("Exception removed.");
        setArchiving(null);
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  return (
    <section aria-labelledby="deduction-overrides-heading" className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="deduction-overrides-heading" className="text-xl font-semibold tracking-tight">
            Deduction exceptions
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Exempt one person from a deduction, or give them a different rate. An exception wins over the deduction&apos;s role and employee-type limits. It applies to payslips written after it and is logged below.
          </p>
        </div>
        <Button onClick={() => setEditing({ override: null })}>
          <Plus /> Add exception
        </Button>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending || !data ? (
        <div className="grid gap-3" aria-busy="true">
          <Skeleton className="h-16 rounded-xl" />
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState icon={UserRoundX} title="No exceptions" hint="Everyone a deduction applies to pays its standard rate." compact />
      ) : (
        <div className="rounded-xl border bg-card">
          <ul className="divide-y">
            {data.items.map((override) => (
              <li key={override.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {override.user.name}
                    <Badge variant="secondary">{override.component.name}</Badge>
                  </p>
                  <p className="text-sm text-muted-foreground">{describeTerms(override)}</p>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => setEditing({ override })} aria-label={`Edit exception for ${override.user.name}`}>
                    <Pencil /> Edit
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setArchiving(override)} aria-label={`Remove exception for ${override.user.name}`}>
                    <Archive /> Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </div>
        </div>
      )}
      <OverrideLog />
      <DeductionOverrideDialog open={editing !== null} override={editing?.override ?? null} onOpenChange={(open) => !open && setEditing(null)} />
      <ArchiveDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title="Remove this exception?"
        description="Payslips written from now on use the deduction's own rule for this person again. Payslips already issued keep what they have."
        confirmLabel="Remove"
        pending={archive.isPending}
        onConfirm={onArchive}
      />
    </section>
  );
}

function OverrideLog() {
  const [page, setPage] = useState(1);
  const { data, error, isPending, refetch } = useDeductionOverrideChanges(page, DEFAULT_PAGE_SIZE);
  return (
    <section aria-labelledby="deduction-override-log-heading" className="grid gap-3">
      <h3 id="deduction-override-log-heading" className="text-overline text-muted-foreground uppercase">
        Change log
      </h3>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending || !data ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">No changes yet. Adding, changing or removing an exception shows here.</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((change) => (
              <li key={change.id} className="grid gap-0.5 rounded-md border px-3 py-2 text-xs">
                <span>
                  <span className="font-medium">{PAY_COMPONENT_ACTION_LABEL[change.action]}</span> {change.user.name}: {change.component.name}
                </span>
                <span className="text-muted-foreground">
                  {change.action === "UPDATED" && change.from ? `${describeTerms(change.from)} → ${describeTerms(change.to)}` : describeTerms(change.to)}
                </span>
                <span className="text-muted-foreground">
                  {change.changedBy.name} · {formatDateTimeWithYear(change.createdAt)}
                </span>
              </li>
            ))}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
    </section>
  );
}
