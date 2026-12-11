"use client";

import { ROLE_LABEL, assignWouldExceed, isOwner } from "@fa/shared";
import { ArrowLeftRight, UserMinus, UserPlus, UserRoundMinus, Users } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import type { PickerOption } from "@/components/patterns/option-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDay, formatDateTime } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { AssigneePicker } from "./assignee-picker";
import { useAssign, useAssigneeLoad, useActiveCovers, useUnassign, type Requirement } from "./queries";
import { CoverDialog } from "./requirement-covers";
import { RequirementRemoveDialog } from "./requirement-remove-dialog";
import { RequirementSendDialog } from "./requirement-send-dialog";

type Assignment = Requirement["assignments"][number];

/** At most this many people on one requirement (`MAX_ASSIGNEES` in the API, D-015). */
const MAX_ASSIGNEES = 50;

/**
 * Who works on a requirement, inside its detail sheet. Owner, Managers and TLs assign and remove
 * people in their own line (D-015); everyone else reads the list. A person covering someone says whom and until when, and
 * the Owner and Managers (`canCover`) start a cover from an assignee's row (T-2122).
 */
export function RequirementAssignments({
  requirement,
  canAssign,
  canCover = false,
  canShareVendors = false,
}: {
  requirement: Requirement;
  canAssign: boolean;
  canCover?: boolean;
  /** The vendors assign permission: the "Send to many" dialog then lists vendors too (T-2445). */
  canShareVendors?: boolean;
}) {
  const me = useCurrentUser();
  // Which assignees the caller may remove (the API leaves out anyone outside their line): only their rows get a remove button.
  const assigneeIds = requirement.assignments.map((a) => a.user.id);
  const reach = useAssigneeLoad(canAssign ? assigneeIds : []);
  const assign = useAssign(requirement.id);
  const unassign = useUnassign(requirement.id);
  const [person, setPerson] = useState<PickerOption | null>(null);
  const [removing, setRemoving] = useState<Assignment | null>(null);
  const [covering, setCovering] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [removingMany, setRemovingMany] = useState(false);
  // Who covers whom now: every running cover, not only the newest page (T-2131; the API lists them only to people who may assign).
  const covers = useActiveCovers(requirement.id, canAssign).data?.items ?? [];
  const coverOf = new Map(covers.map((c) => [c.toUser.id, c]));
  // The chosen person's load, to warn (never block) before taking them past their capacity (T-2070).
  const chosenLoad = useAssigneeLoad(person ? [person.id] : []).data?.items.find((l) => l.userId === person?.id);
  const pastCapacity = chosenLoad !== undefined && assignWouldExceed(chosenLoad.openJobs, chosenLoad.capacity);

  const reachable = new Set(reach.data?.items.map((l) => l.userId));
  // The Owner reaches everyone. Others reach only who the load lookup lists; until it answers every row gets the button and the API decides.
  const canRemove = (userId: string) => isOwner(me.role) || reach.data === undefined || reachable.has(userId);
  const removable = new Set(assigneeIds.filter(canRemove));
  const full = requirement.assignments.length >= MAX_ASSIGNEES;

  const nameOf = (user: { id: string; name: string }) => (user.id === me.id ? `${user.name} (you)` : user.name);

  const onAssign = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!person) return;
    assign.mutate(person.id, {
      onSuccess: () => {
        toast.success(`${person.title.replace(/ \(you\)$/, "")} assigned.`);
        setPerson(null);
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
          {requirement.assignments.map((a) => {
            const cover = coverOf.get(a.user.id);
            return (
            <li key={a.user.id} className="flex items-center gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {nameOf(a.user)} <span className="font-normal text-muted-foreground">· {ROLE_LABEL[a.user.role]}</span>
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  By {nameOf(a.assignedBy)} · {formatDateTime(a.assignedAt)}
                </p>
                {cover && (
                  <p className="truncate text-xs text-muted-foreground">
                    Covering {cover.fromUser.name} until {formatBusinessDay(cover.endsOn)}
                  </p>
                )}
              </div>
              {canCover && !cover && (
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Cover ${a.user.name}`} onClick={() => setCovering(a.user.id)}>
                  <ArrowLeftRight />
                </Button>
              )}
              {canAssign && canRemove(a.user.id) && (
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${a.user.name}`} onClick={() => setRemoving(a)}>
                  <UserMinus />
                </Button>
              )}
            </li>
            );
          })}
        </ul>
      )}
      {canAssign && (
        <form onSubmit={onAssign} className="grid grid-cols-[minmax(0,1fr)] gap-3">
          {full ? (
            <p className="text-xs text-muted-foreground">A requirement can have at most {MAX_ASSIGNEES} people assigned.</p>
          ) : (
            <AssigneePicker selected={person} onSelect={setPerson} requirementId={requirement.id} />
          )}
          {person && pastCapacity && chosenLoad && (
            <ErrorNote tone="warning" size="xs">
              {person.title.replace(/ \(you\)$/, "")} already works {chosenLoad.openJobs} open {chosenLoad.openJobs === 1 ? "job" : "jobs"} and their capacity is{" "}
              {chosenLoad.capacity}. Assigning takes them past it. You can still assign.
            </ErrorNote>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="outline" disabled={!person || assign.isPending}>
              <UserPlus /> {assign.isPending ? "Assigning…" : "Assign"}
            </Button>
            <Button type="button" variant="outline" onClick={() => setSending(true)}>
              <Users /> Send to many
            </Button>
            {requirement.assignments.length > 1 && (
              <Button type="button" variant="outline" onClick={() => setRemovingMany(true)}>
                <UserRoundMinus /> Remove many
              </Button>
            )}
          </div>
        </form>
      )}
      {canAssign && <RequirementSendDialog requirement={requirement} open={sending} onOpenChange={setSending} canShareVendors={canShareVendors} />}
      {canAssign && <RequirementRemoveDialog requirement={requirement} removable={removable} open={removingMany} onOpenChange={setRemovingMany} />}
      {covering && <CoverDialog requirement={requirement} fromUserId={covering} onClose={() => setCovering(null)} />}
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
