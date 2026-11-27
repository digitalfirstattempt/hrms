"use client";

import { ConfirmDialog } from "@/components/patterns/confirm-dialog";

/**
 * Confirms archiving a record (a client, a contact, a requirement): `ConfirmDialog` with the destructive button.
 * Records are archived, not deleted; there is no undo yet.
 */
export function ArchiveDialog({
  pendingLabel = "Archiving…",
  ...props
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  /** Button text while the request runs; defaults to "Archiving…". */
  pendingLabel?: string;
  pending: boolean;
  onConfirm: () => void;
}) {
  return <ConfirmDialog {...props} pendingLabel={pendingLabel} tone="destructive" />;
}
