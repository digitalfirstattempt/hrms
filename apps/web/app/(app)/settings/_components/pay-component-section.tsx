"use client";

import { DEFAULT_PAGE_SIZE, PAY_COMPONENT_KIND_LABEL } from "@fa/shared";
import { Archive, Pencil, Plus, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate } from "@/lib/datetime";
import { describeApplies, describeRate, describeVersion } from "@/lib/deductions";
import { useClampPage } from "@/lib/pagination";
import type { PagedQuery, PayComponent } from "./pay-component-types";

type Props = {
  /** "deduction" or "earning": ids and the dialog titles. */
  noun: string;
  title: string;
  description: string;
  icon: LucideIcon;
  emptyHint: string;
  archiveDescription: string;
  max: number;
  useList: (page: number, pageSize: number) => PagedQuery<PayComponent>;
  useArchive: () => { mutate: (id: string, options: { onSuccess: () => void; onError: (error: unknown) => void }) => void; isPending: boolean };
  /** The add/edit dialog, given what is being edited (null = add) and how to close it. */
  renderDialog: (state: { open: boolean; component: PayComponent | null; onOpenChange: (open: boolean) => void }) => ReactNode;
  changeLog: ReactNode;
};

/**
 * An Owner-only Settings panel for one kind of pay component (deductions T-505 D-077, earnings T-750 D-083): the list,
 * add, edit, pause and archive, with its change log under it. The two panels differ only in words, hooks and the dialog.
 */
export function PayComponentSection({ noun, title, description, icon, emptyHint, archiveDescription, max, useList, useArchive, renderDialog, changeLog }: Props) {
  const [page, setPage] = useState(1);
  const { data, error, isPending, refetch } = useList(page, DEFAULT_PAGE_SIZE);
  useClampPage(data, setPage);
  const [editing, setEditing] = useState<{ component: PayComponent | null } | null>(null);
  const [archiving, setArchiving] = useState<PayComponent | null>(null);
  const archive = useArchive();
  // A versioned list counts rows, not components, so only the API says when the limit is reached (T-2337).
  const full = !data?.items.some((c) => c.version !== undefined) && (data?.total ?? 0) >= max;
  const headingId = `${noun}s-heading`;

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
    <section aria-labelledby={headingId} className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id={headingId} className="text-xl font-semibold tracking-tight">
            {title}
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{description}</p>
        </div>
        <Button onClick={() => setEditing({ component: null })} disabled={full} title={full ? `At most ${max} ${noun}s` : undefined}>
          <Plus /> Add {noun}
        </Button>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending || !data ? (
        <div className="grid gap-3" aria-busy="true">
          <Skeleton className="h-16 rounded-xl" />
          <Skeleton className="h-16 rounded-xl" />
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState icon={icon} title={`No ${noun}s`} hint={emptyHint} compact />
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
                    {PAY_COMPONENT_KIND_LABEL[component.kind]}: {describeRate({ ...component, yearlyCapPaise: component.yearlyCapPaise ?? null })}
                    {component.appliesToRoles && <span> · Applies to: {describeApplies(component)}</span>}
                  </p>
                  {component.version !== undefined && <p className="text-xs text-muted-foreground">{describeVersion(component, formatBusinessDate)}</p>}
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
      {changeLog}
      {renderDialog({ open: editing !== null, component: editing?.component ?? null, onOpenChange: (open) => !open && setEditing(null) })}
      <ArchiveDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={`Archive ${archiving?.name ?? noun}?`}
        description={archiveDescription}
        confirmLabel="Archive"
        pending={archive.isPending}
        onConfirm={onArchive}
      />
    </section>
  );
}
