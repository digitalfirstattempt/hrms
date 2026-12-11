"use client";

import { ROLE_LABEL } from "@fa/shared";
import { UserMinus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorMessage } from "@/lib/api/errors";
import { useCurrentUser } from "@/lib/session";
import { useUnassignMany, type Requirement } from "./queries";

/**
 * "Remove many" on a requirement (T-2454, D-22454): tick the people who come off it, then one request removes them all. Only
 * `removable` people are listed (the ones the API would let the caller remove); the API checks them again and refuses the whole
 * request when one is out of reach. Their candidates and submissions stay.
 */
export function RequirementRemoveDialog({
  requirement,
  removable,
  open,
  onOpenChange,
}: {
  requirement: Requirement;
  /** The ids of the assignees the caller may remove. */
  removable: Set<string>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const me = useCurrentUser();
  const remove = useUnassignMany(requirement.id);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const people = requirement.assignments.filter((a) => removable.has(a.user.id));
  const toggle = (userId: string) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  const close = () => {
    setTicked(new Set());
    onOpenChange(false);
  };
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (ticked.size === 0) return;
    remove.mutate(
      { userIds: [...ticked] },
      {
        onSuccess: (result) => {
          const n = result.removedUserIds.length;
          toast.success(n === 0 ? "No one was on it any more." : `${n} ${n === 1 ? "person" : "people"} removed.`);
          close();
        },
      },
    );
  };
  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && close()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Remove many</DialogTitle>
          <DialogDescription>Choose the people who come off this requirement. Their candidates and submissions stay.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} aria-label="Remove many" className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <fieldset className="grid gap-1">
            <legend className="mb-1 text-sm font-medium">
              Assigned <span className="font-normal text-muted-foreground">({ticked.size} chosen)</span>
            </legend>
            {people.length === 0 ? (
              <p className="text-xs text-muted-foreground">No one you can remove.</p>
            ) : (
              <ul className="grid gap-1">
                {people.map((a) => (
                  <li key={a.user.id}>
                    <label className="flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-sm has-[:checked]:bg-muted">
                      <input type="checkbox" className="size-4 accent-primary" checked={ticked.has(a.user.id)} onChange={() => toggle(a.user.id)} />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{a.user.id === me.id ? `${a.user.name} (you)` : a.user.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">{ROLE_LABEL[a.user.role]}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </fieldset>
          {remove.error && <ErrorNote size="xs">{errorMessage(remove.error)}</ErrorNote>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" disabled={ticked.size === 0 || remove.isPending}>
              <UserMinus /> {remove.isPending ? "Removing…" : "Remove"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
