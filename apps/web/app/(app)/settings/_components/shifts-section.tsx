"use client";

import { DEFAULT_PAGE_SIZE, SHIFT_TEMPLATES_MAX } from "@fa/shared";
import { Archive, Clock, Pencil, Plus, Users } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { AssignShiftDialog } from "./assign-shift-dialog";
import { ShiftDialog } from "./shift-dialog";
import { useArchiveShift, useShifts, type Shift } from "./shift-queries";

/**
 * Owner-only "Shifts" (T-422, F-059, D-082): named shifts, and giving one to several people at
 * once. A person's shift is still their own start and end (D-028); a named shift is a quick way to set it.
 */
export function ShiftsSection() {
  const [page, setPage] = useState(1);
  const { data, error, isPending, refetch } = useShifts(page, DEFAULT_PAGE_SIZE);
  const [editing, setEditing] = useState<{ shift: Shift | null } | null>(null);
  const [assigning, setAssigning] = useState<Shift | null>(null);
  const [archiving, setArchiving] = useState<Shift | null>(null);
  const archive = useArchiveShift();
  const full = (data?.total ?? 0) >= SHIFT_TEMPLATES_MAX;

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
    <section aria-labelledby="shifts-heading" className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="shifts-heading" className="text-xl font-semibold tracking-tight">
            Shifts
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Name a shift once, then give it to several people at a time. Outside their shift people cannot use the app, and check-ins count lateness from its start. The shift is copied onto each person: changing or archiving it later does not move them.
          </p>
        </div>
        <Button onClick={() => setEditing({ shift: null })} disabled={full} title={full ? `At most ${SHIFT_TEMPLATES_MAX} shifts` : undefined}>
          <Plus /> Add shift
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
        <EmptyState icon={Clock} title="No named shifts" hint="Add one, such as Morning 09:30 to 18:30, then give it to your team." compact />
      ) : (
        <div className="rounded-xl border bg-card">
          <ul className="divide-y">
            {data.items.map((shift) => (
              <li key={shift.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-medium">{shift.name}</p>
                  <p className="tabular text-sm text-muted-foreground">
                    {shift.shiftStart} to {shift.shiftEnd} India time
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => setAssigning(shift)} aria-label={`Give ${shift.name} to people`}>
                    <Users /> Give to people
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setEditing({ shift })} aria-label={`Edit ${shift.name}`}>
                    <Pencil /> Edit
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setArchiving(shift)} aria-label={`Archive ${shift.name}`}>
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
      <ShiftDialog open={editing !== null} shift={editing?.shift ?? null} onOpenChange={(open) => !open && setEditing(null)} />
      <AssignShiftDialog shift={assigning} onOpenChange={(open) => !open && setAssigning(null)} />
      <ArchiveDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={`Archive ${archiving?.name ?? "shift"}?`}
        description="You can no longer give it to people. People who already have these times keep them."
        confirmLabel="Archive"
        pending={archive.isPending}
        onConfirm={onArchive}
      />
    </section>
  );
}
