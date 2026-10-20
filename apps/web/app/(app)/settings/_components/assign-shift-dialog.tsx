"use client";

import { SHIFT_ASSIGN_MAX } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { useEmployees } from "@/app/(app)/employees/_components/queries";
import { useAssignShift, type Shift } from "./shift-queries";

const PAGE_SIZE = 10;

/** Give one named shift to several people at once (T-422, D-082). The choice survives paging. */
export function AssignShiftDialog({ shift, onOpenChange }: { shift: Shift | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={shift !== null} onOpenChange={onOpenChange}>
      <DialogContent>{shift && <AssignForm key={shift.id} shift={shift} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function AssignForm({ shift, onDone }: { shift: Shift; onDone: () => void }) {
  const [page, setPage] = useState(1);
  const [chosen, setChosen] = useState<Map<string, string>>(new Map());
  const { data, error, isPending, refetch } = useEmployees({ page, pageSize: PAGE_SIZE });
  const assign = useAssignShift();

  const toggle = (id: string, name: string) =>
    setChosen((current) => {
      const next = new Map(current);
      if (next.has(id)) next.delete(id);
      else next.set(id, name);
      return next;
    });

  const onAssign = () =>
    assign.mutate(
      { id: shift.id, userIds: [...chosen.keys()] },
      {
        onSuccess: ({ assigned }) => {
          toast.success(`${shift.name} given to ${assigned} ${assigned === 1 ? "person" : "people"}.`);
          onDone();
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );

  const over = chosen.size > SHIFT_ASSIGN_MAX;

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Give “{shift.name}” to people</DialogTitle>
        <DialogDescription>
          {shift.shiftStart} to {shift.shiftEnd}, India time. It replaces their current shift and applies at once.
        </DialogDescription>
      </DialogHeader>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <div className="grid gap-2" aria-busy="true">
          <Skeleton className="h-10 rounded-lg" />
          <Skeleton className="h-10 rounded-lg" />
          <Skeleton className="h-10 rounded-lg" />
        </div>
      ) : (
        <div className="grid gap-3">
          <ul className="divide-y rounded-xl border">
            {data.items.map((person) => (
              <li key={person.id}>
                <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={chosen.has(person.id)}
                    onChange={() => toggle(person.id, person.name)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{person.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {person.shiftStart && person.shiftEnd ? `Now ${person.shiftStart} to ${person.shiftEnd}` : "No shift"}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </div>
      )}
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {chosen.size === 0 ? "Choose at least one person." : `${chosen.size} chosen.`}
        {over && ` At most ${SHIFT_ASSIGN_MAX} at a time.`}
      </p>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="button" onClick={onAssign} disabled={chosen.size === 0 || over || assign.isPending}>
          {assign.isPending ? "Saving…" : "Give shift"}
        </Button>
      </DialogFooter>
    </div>
  );
}
