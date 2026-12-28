"use client";

import { clientDisplayName } from "@fa/shared";
import { DetailList } from "@/components/patterns/detail-list";
import { LoadError } from "@/components/patterns/load-error";
import { StatusTimeline } from "@/components/patterns/status-timeline";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { requirementCode } from "@/lib/codes";
import { askedFieldDef, customValueLabel } from "@/lib/custom-fields";
import { useCurrentVendor } from "@/lib/vendor-session";
import { SubmissionCallStatus } from "./submission-call-status";
import { submissionTimeline, vendorCallStatus } from "./submission-timeline";
import { useStatusHistory, type VendorSubmission } from "./queries";

/**
 * The read-only status timeline of one candidate (T-2375, D-22375, spec V7, PT-13), opened from "My submissions"
 * (`?open=<id>`). The steps come from `submissionTimeline`; the dates from the API's status history, read when the
 * dialog opens. Above them, the job the candidate was put forward for: its title and code, and the client as the vendor
 * job list names it ("Confidential Client" when the requirement hides it; T-2396), the call status, and
 * the details the vendor form asks, the agency's own questions included (T-2561). There is no action here: the vendor
 * cannot change a status or schedule an interview, the agency does both (T-1903, D-1736).
 */
export function SubmissionTimelineSheet({ submission, onOpenChange }: { submission: VendorSubmission | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={submission !== null} onOpenChange={onOpenChange}>
      <SheetContent>
        {submission && <Timeline key={submission.id} submission={submission} />}
      </SheetContent>
    </Sheet>
  );
}

function Timeline({ submission }: { submission: VendorSubmission }) {
  const { agencyName } = useCurrentVendor();
  const history = useStatusHistory(submission.id, true);
  const timeline = history.data ? submissionTimeline(submission, history.data.items, agencyName) : null;
  return (
    <>
      <SheetHeader>
        <SheetTitle>{submission.name}</SheetTitle>
        <SheetDescription>Where this candidate is now. {agencyName} updates the status; you cannot change it here.</SheetDescription>
      </SheetHeader>
      <SheetBody className="gap-4">
        {submission.job && (
          <section aria-label="Job and client" className="rounded-lg border p-3">
            <DetailList
              items={[
                {
                  label: "Job",
                  value: (
                    <>
                      {submission.job.title} <span className="font-mono text-xs font-normal text-muted-foreground">{requirementCode(submission.job.code)}</span>
                    </>
                  ),
                },
                { label: "Client", value: clientDisplayName(submission.job.clientName) },
              ]}
            />
          </section>
        )}
        {vendorCallStatus(submission) !== null && (
          <section aria-label="Call status" className="rounded-lg border p-3">
            <DetailList items={[{ label: "Call status", value: <SubmissionCallStatus submission={submission} /> }]} />
          </section>
        )}
        <section aria-label="Candidate details" className="grid gap-4 rounded-lg border p-3">
          <DetailList
            items={[
              { label: "Qualification", value: submission.education },
              { label: "Industry", value: submission.sector },
              { label: "Current company", value: submission.currentCompany },
            ]}
          />
          {/* A list of its own: the agency may name a question like one of the fields above. */}
          <DetailList items={submission.customFields.map((field) => ({ label: field.label, value: customValueLabel(askedFieldDef(field), field.value ?? undefined) }))} />
        </section>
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
            <p className="font-medium">Remarks from {agencyName}</p>
            {submission.rejection && <p className="break-words text-muted-foreground">{submission.rejection.vendorFeedback}</p>}
            {submission.remark && <p className="break-words text-muted-foreground">{submission.remark}</p>}
          </div>
        )}
      </SheetBody>
    </>
  );
}
