"use client";

import { PIPELINE_GATE_OUTCOME, canReengage, type Role } from "@fa/shared";
import { PhoneCall } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useCurrentUser } from "@/lib/session";
import { useCan } from "@/lib/permissions";
import { AddSubmissionSheet } from "../pipeline/_components/add-submission-sheet";
import { LogContactForm } from "./log-contact-form";

/**
 * Whether the row shows Log call (T-2458): the roles that log contacts, on a candidate that is not archived, not a partner
 * agency's, whose calls are logged on Partner applications (T-2520), one the caller may change (`canEdit`, T-2529) and one the
 * API lets them contact now (`canContact`, T-2548). A hint only; the API checks each.
 */
export function logCallShown(role: Role, candidate: { archivedAt: string | null; vendor: unknown; canEdit?: boolean; canContact?: boolean }): boolean {
  return candidate.canEdit !== false && candidate.canContact !== false && canReengage(role) && candidate.archivedAt === null && !candidate.vendor;
}

/**
 * Log call from a candidate list row (T-2458, D-22458): a small dialog with the contact log's form (`POST
 * /candidates/:id/contacts`), any outcome. After Interested it goes on to Add to requirement for the candidate, like Mark
 * interested (T-2443); that step stays open when the row can no longer be contacted (T-2548). The API refuses a contact inside the cool-down; its sentence shows in the dialog.
 */
export function LogCallAction({ candidate }: { candidate: { id: string; name: string; archivedAt: string | null; vendor: { id: string } | null; canEdit?: boolean; canContact?: boolean } }) {
  const me = useCurrentUser();
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const mayLog = useCan("reengagement", "create");
  const shown = mayLog && logCallShown(me.role, candidate);
  if (!shown && !open && !adding) return null;

  return (
    <>
      {shown && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="ml-1 align-middle text-muted-foreground"
          aria-label={`Log a call with ${candidate.name}`}
          title="Log call"
          onClick={() => setOpen(true)}
        >
          <PhoneCall />
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Log a call with {candidate.name}</DialogTitle>
            <DialogDescription>Record how you reached them and what came of it. Interested goes on to pick the requirement.</DialogDescription>
          </DialogHeader>
          {open && (
            <LogContactForm
              candidateId={candidate.id}
              idPrefix={`log-call-${candidate.id}`}
              onLogged={(outcome) => {
                setOpen(false);
                if (outcome === PIPELINE_GATE_OUTCOME) setAdding(true);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      <AddSubmissionSheet open={adding} candidate={{ id: candidate.id, name: candidate.name }} onOpenChange={setAdding} onSaved={() => setAdding(false)} />
    </>
  );
}
