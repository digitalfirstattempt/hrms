"use client";

import { DEFAULT_PAGE_SIZE, REJECTION_REASONS_MAX, VENDOR_CANDIDATE_STATUS_LABEL } from "@fa/shared";
import { Archive, Ban, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { RejectionReasonDialog } from "./rejection-reason-dialog";
import { useArchiveRejectionReason, useRejectionAnalytics, useRejectionReasons, type RejectionReason } from "./rejection-reason-queries";

/**
 * Owner-only "Rejection reasons" (T-882, F-149): the list staff pick from when a candidate is dropped, what the
 * vendor is told for each, and how many dropped candidates each accounts for.
 */
export function RejectionReasonsSection() {
  const [page, setPage] = useState(1);
  const { data, error, isPending, refetch } = useRejectionReasons(page, DEFAULT_PAGE_SIZE);
  const analytics = useRejectionAnalytics();
  const [editing, setEditing] = useState<{ reason: RejectionReason | null } | null>(null);
  const [archiving, setArchiving] = useState<RejectionReason | null>(null);
  const archive = useArchiveRejectionReason();
  const full = (data?.total ?? 0) >= REJECTION_REASONS_MAX;
  const counts = new Map(analytics.data?.items.map((item) => [item.reasonId, item.count]));
  const noReason = counts.get(null) ?? 0;

  const onArchive = () => {
    if (!archiving) return;
    archive.mutate(archiving.id, {
      onSuccess: () => {
        toast.success(`${archiving.label} archived.`);
        setArchiving(null);
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  return (
    <section aria-labelledby="rejection-reasons-heading" className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="rejection-reasons-heading" className="text-xl font-semibold tracking-tight">
            Rejection reasons
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Why a candidate is dropped. Staff pick one when they move a candidate to Dropped. Vendors read the vendor feedback of the reason, never the staff note. Archiving a reason keeps it on candidates already dropped.
          </p>
        </div>
        <Button onClick={() => setEditing({ reason: null })} disabled={full} title={full ? `At most ${REJECTION_REASONS_MAX} reasons` : undefined}>
          <Plus /> Add reason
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
        <EmptyState icon={Ban} title="No rejection reasons" hint="Add one, such as Salary expectation too high, so drops carry a reason." compact />
      ) : (
        <div className="rounded-xl border bg-card">
          <ul className="divide-y">
            {data.items.map((reason) => (
              <li key={reason.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-medium">{reason.label}</p>
                  <p className="text-sm text-muted-foreground">{reason.vendorFeedback}</p>
                  <p className="tabular mt-1 text-xs text-muted-foreground">
                    {counts.get(reason.id) ?? 0} dropped · Vendor sees {VENDOR_CANDIDATE_STATUS_LABEL[reason.vendorStatus]}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => setEditing({ reason })} aria-label={`Edit ${reason.label}`}>
                    <Pencil /> Edit
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setArchiving(reason)} aria-label={`Archive ${reason.label}`}>
                    <Archive /> Archive
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3">
            <p className="tabular text-xs text-muted-foreground">{noReason} dropped with no reason</p>
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </div>
        </div>
      )}
      <RejectionReasonDialog open={editing !== null} reason={editing?.reason ?? null} onOpenChange={(open) => !open && setEditing(null)} />
      <ArchiveDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={`Archive ${archiving?.label ?? "reason"}?`}
        description="Staff can no longer pick it. Candidates already dropped for it keep it."
        confirmLabel="Archive"
        pending={archive.isPending}
        onConfirm={onArchive}
      />
    </section>
  );
}
