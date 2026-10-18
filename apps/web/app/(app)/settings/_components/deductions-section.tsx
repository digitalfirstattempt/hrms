"use client";

import { DEDUCTION_COMPONENTS_MAX, DEDUCTION_KIND_LABEL, DEFAULT_PAGE_SIZE } from "@fa/shared";
import { Archive, Pencil, Plus, ReceiptText } from "lucide-react";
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
import { describeRate } from "@/lib/deductions";
import { DeductionChangeLog } from "./deduction-change-log";
import { DeductionDialog } from "./deduction-dialog";
import { useArchiveDeduction, useDeductionComponents, type DeductionComponent } from "./deduction-queries";

/**
 * Owner-only "Payroll deductions" (T-505, D-077): the components taken off gross pay on every payslip
 * the next payroll run writes. None exist until the Owner adds them, so payslips have no deductions.
 */
export function DeductionsSection() {
  const [page, setPage] = useState(1);
  const { data, error, isPending, refetch } = useDeductionComponents(page, DEFAULT_PAGE_SIZE);
  const [editing, setEditing] = useState<{ component: DeductionComponent | null } | null>(null);
  const [archiving, setArchiving] = useState<DeductionComponent | null>(null);
  const archive = useArchiveDeduction();
  const full = (data?.total ?? 0) >= DEDUCTION_COMPONENTS_MAX;

  const onArchive = () => {
    if (!archiving) return;
    archive.mutate(archiving.id, {
      onSuccess: () => {
        toast.success(`${archiving.name} archived.`);
        setArchiving(null);
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  return (
    <section aria-labelledby="deductions-heading" className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="deductions-heading" className="text-lg font-semibold tracking-tight">
            Payroll deductions
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            What is taken off gross pay on each payslip, such as provident fund or professional tax. You enter the rates; none are built in. A change applies to payslips written after it and is logged below. A yearly limit (April to March) stops a deduction once a person has paid that much in the year.
          </p>
        </div>
        <Button onClick={() => setEditing({ component: null })} disabled={full} title={full ? `At most ${DEDUCTION_COMPONENTS_MAX} deductions` : undefined}>
          <Plus /> Add deduction
        </Button>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <div className="grid gap-3" aria-busy="true">
          <Skeleton className="h-16 rounded-xl" />
          <Skeleton className="h-16 rounded-xl" />
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState icon={ReceiptText} title="No deductions" hint="Payslips show no deductions: net pay equals gross pay. Add one to start taking it off." compact />
      ) : (
        <div className="rounded-xl border bg-card">
          <ul className="divide-y">
            {data.items.map((component) => (
              <li key={component.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {component.name}
                    {!component.active && <Badge variant="secondary">Paused</Badge>}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {DEDUCTION_KIND_LABEL[component.kind]}: {describeRate(component)}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => setEditing({ component })} aria-label={`Edit ${component.name}`}>
                    <Pencil /> Edit
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setArchiving(component)} aria-label={`Archive ${component.name}`}>
                    <Archive /> Archive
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
      <DeductionChangeLog />
      <DeductionDialog open={editing !== null} component={editing?.component ?? null} onOpenChange={(open) => !open && setEditing(null)} />
      <ArchiveDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={`Archive ${archiving?.name ?? "deduction"}?`}
        description="Payslips written from now on won't take it off. Payslips already issued keep it."
        confirmLabel="Archive"
        pending={archive.isPending}
        onConfirm={onArchive}
      />
    </section>
  );
}
