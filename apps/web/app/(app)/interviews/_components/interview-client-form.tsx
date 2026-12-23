"use client";

import { LoadError } from "@/components/patterns/load-error";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { ClientAnswersDialog } from "@/app/(app)/candidates/pipeline/_components/client-answers-dialog";
import { useSubmission } from "@/app/(app)/candidates/pipeline/_components/queries";

/**
 * The board's Fill client form opened from an interview row (T-2509). The row has no questions or answers, so the
 * submission is read first; a dialog says so while it loads, or why it could not be read.
 */
export function InterviewClientForm({ submissionId, onClose }: { submissionId: string; onClose: () => void }) {
  const { data, error } = useSubmission(submissionId);
  const onOpenChange = (open: boolean) => !open && onClose();
  if (data) return <ClientAnswersDialog submission={data} onOpenChange={onOpenChange} />;
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Fill client form</DialogTitle>
          <DialogDescription>{error ? "The client form could not be opened." : "Loading the client form."}</DialogDescription>
        </DialogHeader>
        {error ? <LoadError error={error} /> : <Skeleton className="h-24" />}
      </DialogContent>
    </Dialog>
  );
}
