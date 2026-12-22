"use client";

import { Archive } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { mutateThen } from "@/lib/mutate-then";
import { useArchiveEmployee } from "./queries";

/**
 * Archives a person who left (T-2507): `POST /employees/:id/archive`. They can no longer sign in; their records stay. The API
 * refuses while someone reports to them or they still own a client or vendor, and its sentence shows in the dialog.
 */
export function EmployeeArchive({ employeeId, employeeName, onArchived }: { employeeId: string; employeeName: string; onArchived: () => void }) {
  const [open, setOpen] = useState(false);
  const archive = useArchiveEmployee();

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) archive.reset();
  }

  return (
    <section aria-labelledby={`archive-${employeeId}`} className="grid gap-2">
      <h3 id={`archive-${employeeId}`} className="text-sm font-semibold">
        Leaving the company
      </h3>
      <p className="text-xs text-muted-foreground">Archive {employeeName} on their last day. They can no longer sign in, and their records stay.</p>
      <div>
        <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
          <Archive /> Archive employee
        </Button>
      </div>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <Form
            error={archive.error}
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void mutateThen(archive, employeeId, {
                onSuccess: () => {
                  toast.success(`${employeeName} is archived.`);
                  onOpenChange(false);
                  onArchived();
                },
              });
            }}
          >
            <DialogHeader>
              <DialogTitle>{`Archive ${employeeName}?`}</DialogTitle>
              <DialogDescription>They can no longer sign in. Their records stay under Archived. You can&apos;t undo this here.</DialogDescription>
            </DialogHeader>
            <FormErrorNote />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" disabled={archive.isPending}>
                {archive.isPending ? "Archiving…" : "Archive"}
              </Button>
            </DialogFooter>
          </Form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
