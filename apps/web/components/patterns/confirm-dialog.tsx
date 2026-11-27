"use client";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/**
 * The one confirm dialog (PT-10, T-2387, D-22387): a title ("Please confirm"), one sentence on the consequence, Cancel
 * and the confirm button. `tone` is `primary` (default) or `destructive` for an action that removes or ends something.
 * The confirm button is disabled and shows `pendingLabel` while the request runs. `ArchiveDialog` is built on it.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title = "Please confirm",
  description,
  confirmLabel,
  pendingLabel = "Working…",
  cancelLabel = "Cancel",
  tone = "primary",
  pending,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  /** One sentence: what happens when the user confirms. */
  description: string;
  confirmLabel: string;
  /** Button text while the request runs; defaults to "Working…". */
  pendingLabel?: string;
  cancelLabel?: string;
  tone?: "primary" | "destructive";
  pending: boolean;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {cancelLabel}
          </Button>
          <Button type="button" variant={tone === "destructive" ? "destructive" : "default"} disabled={pending} onClick={onConfirm}>
            {pending ? pendingLabel : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
