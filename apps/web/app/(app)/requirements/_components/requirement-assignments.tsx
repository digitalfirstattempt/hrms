"use client";

import { ROLE_LABEL, isOwner } from "@fa/shared";
import { UserMinus, UserPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTime } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { assignableFor } from "./format";
import { useAssign, useRecruitingStaff, useUnassign, type Requirement } from "./queries";

type Assignment = Requirement["assignments"][number];

/** At most this many people on one requirement (`MAX_ASSIGNEES` in the API, D-015). */
const MAX_ASSIGNEES = 50;

/**
 * Who works on a requirement, inside its detail sheet. Owner, Managers and TLs assign and remove
 * people in their own line (D-015); everyone else reads the list.
 */
export function RequirementAssignments({ requirement, canAssign }: { requirement: Requirement; canAssign: boolean }) {
  const me = useCurrentUser();
  const { staff, error: staffError } = useRecruitingStaff(canAssign);
  const assign = useAssign(requirement.id);
  const unassign = useUnassign(requirement.id);
  const [userId, setUserId] = useState("");
  const [removing, setRemoving] = useState<Assignment | null>(null);

  const assignable = staff ? assignableFor(me, staff) : [];
  const assignableIds = new Set(assignable.map((p) => p.id));
  const assignedIds = new Set(requirement.assignments.map((a) => a.user.id));
  const options = assignable.filter((p) => !assignedIds.has(p.id));
  const full = requirement.assignments.length >= MAX_ASSIGNEES;

  const nameOf = (user: { id: string; name: string }) => (user.id === me.id ? `${user.name} (you)` : user.name);

  const onAssign = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!userId) return;
    assign.mutate(userId, {
      onSuccess: () => {
        const person = options.find((p) => p.id === userId);
        toast.success(person ? `${person.name} assigned.` : "Assigned.");
        setUserId("");
      },
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  const onRemove = () => {
    if (!removing) return;
    unassign.mutate(removing.user.id, {
      onSuccess: () => {
        toast.success(`${removing.user.name} removed.`);
        setRemoving(null);
      },
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  return (
    <section aria-labelledby="assignments-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h3 id="assignments-heading" className="text-sm font-semibold">
        Assigned <span className="tabular font-normal text-muted-foreground">({requirement.assignments.length})</span>
      </h3>
      {requirement.assignments.length === 0 ? (
        <p className="text-sm text-muted-foreground">No one is assigned yet.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {requirement.assignments.map((a) => (
            <li key={a.user.id} className="flex items-center gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {nameOf(a.user)} <span className="font-normal text-muted-foreground">· {ROLE_LABEL[a.user.role]}</span>
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  By {nameOf(a.assignedBy)} · {formatDateTime(a.assignedAt)}
                </p>
              </div>
              {canAssign && (isOwner(me.role) || assignableIds.has(a.user.id)) && (
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${a.user.name}`} onClick={() => setRemoving(a)}>
                  <UserMinus />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canAssign && (
        <form onSubmit={onAssign} className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <Label htmlFor="assignee">Assign a team lead or recruiter</Label>
          <div className="flex gap-2">
            <Select value={userId} onValueChange={setUserId} disabled={!staff || options.length === 0 || full}>
              <SelectTrigger id="assignee" className="min-w-0 flex-1">
                <SelectValue placeholder={!staff ? "Loading people…" : options.length === 0 ? "No one left to assign" : "Choose a person"} />
              </SelectTrigger>
              <SelectContent>
                {options.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {nameOf(p)} · {ROLE_LABEL[p.role]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button type="submit" variant="outline" disabled={!userId || assign.isPending}>
              <UserPlus /> {assign.isPending ? "Assigning…" : "Assign"}
            </Button>
          </div>
          {full && <p className="text-xs text-muted-foreground">A requirement can have at most {MAX_ASSIGNEES} people assigned.</p>}
          {staffError && <p className="text-xs text-danger">{errorMessage(staffError)}</p>}
        </form>
      )}
      <Dialog open={removing !== null} onOpenChange={(isOpen) => !isOpen && setRemoving(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove {removing?.user.name}?</DialogTitle>
            <DialogDescription>They come off this requirement. Their candidates and submissions stay.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRemoving(null)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" disabled={unassign.isPending} onClick={onRemove}>
              {unassign.isPending ? "Removing…" : "Remove"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
