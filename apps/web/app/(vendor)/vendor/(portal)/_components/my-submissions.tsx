"use client";

import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { FileUp, Inbox } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { Pager } from "@/components/patterns/pager";
import { StageLabelBadge, StatusBadge } from "@/components/patterns/status-badge";
import { LoadError } from "@/components/patterns/load-error";
import { SearchBox } from "@/components/patterns/search-box";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate, kolkataDay } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { RESUME_ACCEPT, resumeProblem } from "@/lib/resume-file";
import { formatExperienceMonths, noticeLabel } from "./format";
import { PutForwardDialog } from "./put-forward-dialog";
import { SubmissionCallStatus } from "./submission-call-status";
import { SubmissionStatus } from "./submission-status";
import { NOT_PUT_FORWARD_LABEL, vendorStageLabel } from "./submission-timeline";
import { SubmissionTimelineSheet } from "./submission-timeline-sheet";
import { useSubmissions, useUploadResume, type VendorSubmission } from "./queries";

const NONE = <span className="text-muted-foreground">—</span>;

/**
 * "My submissions" (T-701, D-041): only the candidates this vendor submitted, with where they are
 * in the pipeline, the call status staff logged (T-2528) and the remark staff left for the vendor. No staff name is ever
 * in the response. Search and page live in the URL, and so does the candidate whose read-only status timeline is open
 * (`?open=<id>`, T-2375, D-22375: a row's "View timeline", the submit wizard and the dashboard link to it).
 */
export function MySubmissions() {
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const { data, isPending, error, isFetching } = useSubmissions({ q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });

  const [forwarding, setForwarding] = useState<VendorSubmission | null>(null);
  // The open candidate is read from the page shown; an id that is not on it opens nothing.
  const openId = searchParams.get("open");
  const opened = (openId && data?.items.find((item) => item.id === openId)) || null;

  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  return (
    <Card id="submissions" className="scroll-mt-4">
      <CardHeader>
        <CardTitle className="text-base">My submissions</CardTitle>
        <CardDescription>Candidates you submitted and where they are now.</CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search name, phone or email" label="Search submissions" />
        {error ? (
          <LoadError error={error} compact />
        ) : isPending ? (
          <div className="grid gap-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState
            icon={Inbox}
            title={q ? "No submissions match this search" : "No submissions yet"}
            hint={q ? "Try another name, phone or email." : "Candidates you submit show up here with their progress."}
          />
        ) : (
          <div className="rounded-xl border">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Candidate</TableHead>
                  <TableHead className="text-overline uppercase">Profile</TableHead>
                  <TableHead className="text-overline uppercase">Submitted</TableHead>
                  <TableHead className="text-overline uppercase">Call status</TableHead>
                  <TableHead className="text-overline uppercase">Status</TableHead>
                  <TableHead className="text-overline uppercase">DOJ</TableHead>
                  <TableHead className="text-overline uppercase">Remarks</TableHead>
                  <TableHead className="text-overline uppercase">Resume</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((submission) => (
                  <SubmissionRow key={submission.id} submission={submission} onPutForward={setForwarding} onTimeline={(id) => setParams({ open: id })} />
                ))}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
            </div>
          </div>
        )}
      </CardContent>
      <PutForwardDialog submission={forwarding} onOpenChange={(open) => !open && setForwarding(null)} />
      <SubmissionTimelineSheet submission={opened} onOpenChange={(open) => !open && setParams({ open: null })} />
    </Card>
  );
}

function SubmissionRow({
  submission,
  onPutForward,
  onTimeline,
}: {
  submission: VendorSubmission;
  onPutForward: (submission: VendorSubmission) => void;
  onTimeline: (id: string) => void;
}) {
  const timeline = (
    <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => onTimeline(submission.id)} aria-label={`View the status timeline of ${submission.name}`}>
      View timeline
    </Button>
  );
  // Qualification, industry and current company (T-2561); the agency's own questions are in the row's dialog.
  const background = [submission.education, submission.sector, submission.currentCompany].filter((text) => text?.trim()).join(" · ");
  const experience = formatExperienceMonths(submission.experienceMonths);
  return (
    <TableRow>
      <TableCell>
        <span className="block font-medium">{submission.name}</span>
        <span className="tabular block text-xs text-muted-foreground">{submission.phone}</span>
      </TableCell>
      <TableCell className="whitespace-nowrap">
        <span className="block">{[submission.currentLocation, experience].filter(Boolean).join(" · ") || NONE}</span>
        <span className="tabular block text-xs text-muted-foreground">
          {submission.currentCtcPaise === null ? "" : formatPaise(submission.currentCtcPaise)}
          {submission.noticePeriodDays !== null && ` · ${noticeLabel(submission.noticePeriodDays)}`}
        </span>
        {background && <span className="block max-w-56 text-xs break-words whitespace-normal text-muted-foreground">{background}</span>}
      </TableCell>
      <TableCell className="whitespace-nowrap">{formatBusinessDate(kolkataDay(submission.submittedAt))}</TableCell>
      <TableCell>
        <SubmissionCallStatus submission={submission} />
      </TableCell>
      <TableCell>
        {submission.stage ? (
          <div className="grid justify-items-start gap-1">
            <StageLabelBadge stage={submission.stage} label={vendorStageLabel(submission.stage, submission.stageLabel)} />
            <SubmissionStatus submission={submission} />
            {timeline}
          </div>
        ) : (
          <div className="grid justify-items-start gap-1">
            <StatusBadge tone="warning">{NOT_PUT_FORWARD_LABEL}</StatusBadge>
            <Button type="button" variant="outline" size="sm" onClick={() => onPutForward(submission)}>
              Put forward
            </Button>
            {timeline}
          </div>
        )}
      </TableCell>
      <TableCell className="whitespace-nowrap tabular">{formatBusinessDate(submission.joiningDate)}</TableCell>
      <TableCell className="max-w-56 whitespace-normal">
        {submission.rejection && (
          <span className="block">{submission.rejection.vendorFeedback}</span>
        )}
        {submission.remark ?? (submission.rejection ? null : NONE)}
      </TableCell>
      <TableCell>
        <ResumeCell submission={submission} />
      </TableCell>
    </TableRow>
  );
}

/** The resume's file name, or a button to add one when the first upload did not go through. */
function ResumeCell({ submission }: { submission: VendorSubmission }) {
  const upload = useUploadResume();
  const input = useRef<HTMLInputElement>(null);
  if (submission.resume) return <span className="block max-w-40 truncate text-sm">{submission.resume.fileName}</span>;

  const onPick = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const problem = resumeProblem(file);
    if (problem) {
      toast.error(problem);
      return;
    }
    upload.mutate(
      { id: submission.id, file },
      { onSuccess: () => toast.success(`Resume added for ${submission.name}.`), onError: (e) => toast.error(errorMessage(e)) },
    );
  };

  return (
    <>
      <input ref={input} type="file" accept={RESUME_ACCEPT} className="sr-only" tabIndex={-1} aria-label={`Resume for ${submission.name}`} onChange={onPick} />
      <Button type="button" variant="outline" size="sm" disabled={upload.isPending} onClick={() => input.current?.click()}>
        <FileUp /> {upload.isPending ? "Uploading…" : "Add resume"}
      </Button>
    </>
  );
}
