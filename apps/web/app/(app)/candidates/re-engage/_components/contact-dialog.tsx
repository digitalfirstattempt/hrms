"use client";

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
                  : "A new contact is not allowed now. The log below says why."}
              </DialogDescription>
            </DialogHeader>
            <CandidateContacts key={row.id} candidateId={row.id} candidateName={row.name} canAdd onLogged={() => onOpenChange(false)} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
