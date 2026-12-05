"use client";

import { canReassignCandidate, ROLE_LABEL } from "@fa/shared";
import { UserRoundPen } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { OptionPicker, useSettledSearch, type PickerOption } from "@/components/patterns/option-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useCurrentUser } from "@/lib/session";
import { useReassignCandidate, useReassignOptions } from "./queries";

/**
 * "Reassign" on the candidate detail (T-2446, CH-09): the Owner or a Manager hands the candidate to another recruiter.
 * The picker lists only the people the API offers for this candidate (never the current owner); the API checks both
 * again on save and its refusal shows in the dialog. Hidden for roles that may not reassign (`canReassignCandidate`):
 * TL, Recruiter and Accounts never see it or ask for the options.
 */
export function CandidateReassign({ candidateId, name, ownerName }: { candidateId: string; name: string; ownerName: string }) {
  const me = useCurrentUser();
  if (!canReassignCandidate(me.role)) return null;
  return <ReassignAction candidateId={candidateId} name={name} ownerName={ownerName} />;
}

function ReassignAction({ candidateId, name, ownerName }: { candidateId: string; name: string; ownerName: string }) {
  const [open, setOpen] = useState(false);
  const search = useSettledSearch();
  const options = useReassignOptions(candidateId, search.q, open);
  const reassign = useReassignCandidate();
  const [picked, setPicked] = useState<PickerOption | null>(null);

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setPicked(null);
      search.setTyped("");
      reassign.reset();
    }
  };

  const items = options.data?.items.map((p) => ({ id: p.id, title: p.name, detail: ROLE_LABEL[p.role] }));

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        <UserRoundPen /> Reassign
      </Button>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reassign {name}</DialogTitle>
            <DialogDescription>Owned by {ownerName} now. The new owner works the candidate from here on; the change is logged.</DialogDescription>
          </DialogHeader>
          <Form
            onSubmit={(event) => {
              event.preventDefault();
              if (!picked) return;
              reassign.mutate(
                { id: candidateId, ownerId: picked.id },
                {
                  onSuccess: (saved) => {
                    onOpenChange(false);
                    toast.success(`${name} reassigned to ${saved.owner.name}.`);
                  },
                },
              );
            }}
            error={reassign.error}
            className="grid gap-3"
          >
            <OptionPicker
              id="reassign-owner"
              label="New owner"
              placeholder="Search by name"
              selected={picked}
              onSelect={setPicked}
              typed={search.typed}
              onType={search.setTyped}
              loadError={options.error}
              isPending={options.isPending}
              options={items}
              emptyHint="No one you can hand this candidate to matches."
            />
            <FormErrorNote />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={picked === null || reassign.isPending}>
                {reassign.isPending ? "Reassigning…" : "Reassign candidate"}
              </Button>
            </DialogFooter>
          </Form>
        </DialogContent>
      </Dialog>
    </>
  );
}
