"use client";

import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorMessage } from "@/lib/api/errors";
import { useArchiveAnnouncement, type Announcement } from "./queries";

/** Confirms removing an announcement. It is archived, not deleted. */
export function ArchiveAnnouncementDialog({ announcement, onOpenChange }: { announcement: Announcement | null; onOpenChange: (open: boolean) => void }) {
  const archive = useArchiveAnnouncement();
  const close = () => {
    archive.reset();
    onOpenChange(false);
  };

  const onConfirm = () => {
    if (!announcement) return;
    archive.mutate(announcement.id, {
      onSuccess: () => {
        toast.success("Announcement removed.");
        close();
      },
    });
  };

  return (
    <Dialog open={announcement !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Remove this announcement?</DialogTitle>
          <DialogDescription>
            {announcement ? `"${announcement.title}" will no longer show for anyone.` : "It will no longer show for anyone."}
          </DialogDescription>
        </DialogHeader>
        {archive.isError && (
          <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
            {errorMessage(archive.error)}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" onClick={onConfirm} disabled={archive.isPending}>
            {archive.isPending ? "Removing…" : "Remove announcement"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
