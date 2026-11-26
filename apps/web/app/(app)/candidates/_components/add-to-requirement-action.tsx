"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useCurrentUser } from "@/lib/session";
import { AddSubmissionSheet } from "../pipeline/_components/add-submission-sheet";
import { addToRequirementShown, mayAddToRequirement } from "../pipeline/_components/interested-flow";
import { useDuplicateCheck } from "../pipeline/_components/queries";

/**
 * Add to requirement on the candidate detail (T-2356a): once the sheet opened by an Interested contact is dismissed, this
 * opens the same guided flow again with the candidate fixed. It shows only while the candidate's newest contact is
 * Interested and the person may add submissions; the API checks both again on save.
 */
export function AddToRequirementAction({ candidate, archived }: { candidate: { id: string; name: string }; archived: boolean }) {
  const me = useCurrentUser();
  const [open, setOpen] = useState(false);
  const may = mayAddToRequirement(me.role, archived);
  // The candidate-only duplicate check carries the newest contact outcome; it is not asked for when the person may not add.
  const gate = useDuplicateCheck(may ? candidate.id : null, null).data;
  if (!addToRequirementShown({ role: me.role, archived, lastContactOutcome: gate?.lastContactOutcome })) return null;
  return (
    <>
      <Button type="button" size="sm" className="w-fit" onClick={() => setOpen(true)}>
        <Plus /> Add to requirement
      </Button>
      <AddSubmissionSheet open={open} candidate={candidate} onOpenChange={setOpen} onSaved={() => setOpen(false)} />
    </>
  );
}
