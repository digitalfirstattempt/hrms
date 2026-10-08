"use client";

import type { Role } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { errorMessage } from "@/lib/api/errors";
import { managerOptions } from "./org";
import { useUpdateEmployee, type Employee, type OrgNode } from "./queries";

/** "Move to another team lead": changes a recruiter's `reportsToId` (F-051). */
export function MoveRecruiterDialog({
  recruiter,
  onOpenChange,
  tree,
  me,
}: {
  recruiter: Employee | null;
  onOpenChange: (open: boolean) => void;
  tree: OrgNode[];
  me: { id: string; role: Role };
}) {
  return (
    <Dialog open={recruiter !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Move to another team lead</DialogTitle>
          <DialogDescription>
            Their candidates and submissions stay with them; the new team lead sees them from now on.
          </DialogDescription>
        </DialogHeader>
        {recruiter && <MoveForm key={recruiter.id} recruiter={recruiter} tree={tree} me={me} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function MoveForm({ recruiter, tree, me, onDone }: { recruiter: Employee; tree: OrgNode[]; me: { id: string; role: Role }; onDone: () => void }) {
  const update = useUpdateEmployee();
  const [teamLeadId, setTeamLeadId] = useState("");
  const options = managerOptions(tree, me, "RECRUITER", recruiter.id).filter((tl) => tl.id !== recruiter.reportsTo?.id);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    update.mutate(
      { id: recruiter.id, body: { reportsToId: teamLeadId } },
      {
        onSuccess: (moved) => {
          toast.success(`${moved.name} now reports to ${moved.reportsTo?.name ?? "the new team lead"}.`);
          onDone();
        },
      },
    );
  };

  return (
    <form className="grid gap-4" onSubmit={onSubmit}>
      <div className="rounded-lg bg-muted px-3 py-2 text-sm">
        <p className="font-medium">{recruiter.name}</p>
        <p className="text-muted-foreground">Currently reports to {recruiter.reportsTo?.name ?? "no one"}</p>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
        <Label htmlFor="newTeamLead">
          New team lead
          <span className="text-danger" aria-hidden>
            *
          </span>
        </Label>
        <Select value={teamLeadId} onValueChange={setTeamLeadId}>
          <SelectTrigger id="newTeamLead" className="w-full">
            <SelectValue placeholder={options.length ? "Choose a team lead" : "No other team lead available"} />
          </SelectTrigger>
          <SelectContent>
            {options.map((tl) => (
              <SelectItem key={tl.id} value={tl.id}>
                {tl.name}
                {tl.designation ? ` · ${tl.designation}` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {update.isError && (
        <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {errorMessage(update.error)}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={!teamLeadId || update.isPending}>
          {update.isPending ? "Moving…" : "Move recruiter"}
        </Button>
      </DialogFooter>
    </form>
  );
}
