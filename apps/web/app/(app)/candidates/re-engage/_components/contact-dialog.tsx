"use client";

import { REENGAGE_COOLDOWN_DAYS } from "@fa/shared";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CandidateContacts } from "../../_components/candidate-contacts";
import type { ReengagementItem } from "../../_components/queries";

/** One candidate's contact log with the form to add a contact, while the cool-down allows it. Logging closes the dialog: the row then waits out the cool-down. */
export function ContactDialog({ row, onOpenChange }: { row: ReengagementItem | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={row !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        {row && (
          <>
            <DialogHeader>
              <DialogTitle>{row.name}</DialogTitle>
              <DialogDescription>
                {row.canContact
                  ? "Call or message them, then log how it went. The log is what stops a second contact."
                  : `Already contacted. They can be contacted again ${REENGAGE_COOLDOWN_DAYS} days after the last contact, unless it ended in no response or call back later.`}
              </DialogDescription>
            </DialogHeader>
            <CandidateContacts key={row.id} candidateId={row.id} canAdd={row.canContact} onLogged={() => onOpenChange(false)} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
