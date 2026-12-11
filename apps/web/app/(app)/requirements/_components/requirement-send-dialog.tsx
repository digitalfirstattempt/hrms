"use client";

import { Send } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorMessage } from "@/lib/api/errors";
import { useAssignMany, type Requirement } from "./queries";
import { RecipientChooser, toggled, type Chosen } from "./requirement-recipients";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * "Send to many" on a requirement (T-2445, CH-26, D-22445): tick many team leads and recruiters, and vendors when the caller
 * may share with vendors (`canShareVendors`, the vendors assign permission), then one request sends them all. The API checks
 * every target and refuses the whole send when one is out of reach; people and vendors already on it are skipped.
 */
export function RequirementSendDialog({
  requirement,
  open,
  onOpenChange,
  canShareVendors,
}: {
  requirement: Requirement;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canShareVendors: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Send to many</DialogTitle>
          <DialogDescription>
            {canShareVendors
              ? "Choose the team leads, recruiters and vendors to send this requirement to. Anyone already on it is left as is."
              : "Choose the team leads and recruiters to put on this requirement. Anyone already on it is left as is."}
          </DialogDescription>
        </DialogHeader>
        {open && <SendForm requirement={requirement} canShareVendors={canShareVendors} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function SendForm({ requirement, canShareVendors, onDone }: { requirement: Requirement; canShareVendors: boolean; onDone: () => void }) {
  const send = useAssignMany(requirement.id);
  const [people, setPeople] = useState<Chosen>(new Map());
  const [vendors, setVendors] = useState<Chosen>(new Map());
  const toggle = (set: React.Dispatch<React.SetStateAction<Chosen>>) => (id: string, label: string) => set((prev) => toggled(prev, id, label));
  const nothing = people.size === 0 && vendors.size === 0;

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (nothing) return;
    send.mutate(
      { userIds: [...people.keys()], vendorIds: canShareVendors ? [...vendors.keys()] : [] },
      {
        onSuccess: (result) => {
          const added = [
            result.addedUserIds.length > 0 ? plural(result.addedUserIds.length, "person", "people") : null,
            result.addedVendorIds.length > 0 ? plural(result.addedVendorIds.length, "vendor", "vendors") : null,
          ].filter(Boolean);
          const skipped = result.skippedUserIds.length + result.skippedVendorIds.length;
          toast.success(
            [added.length > 0 ? `Sent to ${added.join(" and ")}.` : "Nothing new to send.", skipped > 0 ? `${skipped} already on it.` : null]
              .filter(Boolean)
              .join(" "),
          );
          onDone();
        },
      },
    );
  };

  return (
    <form onSubmit={onSubmit} aria-label="Send to many" className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <RecipientChooser
        requirementId={requirement.id}
        people={people}
        vendors={vendors}
        onPerson={toggle(setPeople)}
        onVendor={toggle(setVendors)}
        canShareVendors={canShareVendors}
      />
      {send.error && <ErrorNote size="xs">{errorMessage(send.error)}</ErrorNote>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={nothing || send.isPending}>
          <Send /> {send.isPending ? "Sending…" : "Send"}
        </Button>
      </DialogFooter>
    </form>
  );
}
