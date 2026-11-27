"use client";

import { LoadError } from "@/components/patterns/load-error";
import { StatusTimeline } from "@/components/patterns/status-timeline";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { todayInIndia } from "@/lib/datetime";
import { submissionTimeline } from "./submission-timeline";
import { useStatusHistory, type VendorSubmission } from "./queries";

/**
 * The read-only status timeline of one candidate (T-2375, D-22375, spec V7, PT-13), opened from "My submissions"
 * (`?open=<id>`). The steps come from `submissionTimeline`; the dates from the API's status history, read when the
 * sheet opens. There is no action here: the vendor cannot change a status or schedule an interview, First Attempt does
 * both (T-1903, D-1736).
 */
export function SubmissionTimelineSheet({ submission, onOpenChange }: { submission: VendorSubmission | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={submission !== null} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        {submission && <Timeline key={submission.id} submission={submission} />}
      </SheetContent>
    </Sheet>
  );
}

function Timeline({ submission }: { submission: VendorSubmission }) {
  const history = useStatusHistory(submission.id, true);
  const timeline = history.data ? submissionTimeline(submission, history.data.items, todayInIndia()) : null;
  return (
    <>
      <SheetHeader>
        <SheetTitle>{submission.name}</SheetTitle>
        <SheetDescription>Where this candidate is now. First Attempt updates the status; you cannot change it here.</SheetDescription>
      </SheetHeader>
      <div className="grid gap-4 px-4 pb-6">
        {history.error ? (
          <LoadError error={history.error} compact onRetry={() => history.refetch()} />
        ) : timeline ? (
          <StatusTimeline
            status={timeline.status}
            steps={timeline.steps}
            note="This page shows the latest status each time you open it. A step with no date has no recorded time."
            nextSteps={timeline.nextSteps}
          />
        ) : (
          <div className="grid gap-2" aria-busy>
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-8" />
            ))}
          </div>
        )}
        {(submission.rejection || submission.remark) && (
          <div className="grid gap-1 rounded-lg border p-3 text-sm">
            <p className="font-medium">Remarks from First Attempt</p>
            {submission.rejection && <p className="break-words text-muted-foreground">{submission.rejection.vendorFeedback}</p>}
            {submission.remark && <p className="break-words text-muted-foreground">{submission.remark}</p>}
          </div>
        )}
      </div>
    </>
  );
}
