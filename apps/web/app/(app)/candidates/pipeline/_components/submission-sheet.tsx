"use client";

import { SUBMISSION_STATUS_LABEL, canPrepareOfferLetter, type SubmissionStatus } from "@fa/shared";
import { ClipboardList, MoveRight, Pencil } from "lucide-react";
import { useState } from "react";
import Link from "next/link";
import { DetailList, type DetailItem } from "@/components/patterns/detail-list";
import { Pager } from "@/components/patterns/pager";
import { StageBadge, StatusBadge } from "@/components/patterns/status-badge";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { candidateCode, requirementCode } from "@/lib/codes";
import { ageInDays, formatAge, formatDateTime } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { moveTargetText } from "../../_components/submission-format";
import { placeName } from "./board-columns";
import { ClientAnswersDialog } from "./client-answers-dialog";
import { clientAnswerRows, mayFillClientForm } from "./interested-flow";
import { OfferLetterSection } from "./offer-letter-section";
import { EditRemarkDialog, type RemarkTarget } from "./edit-remark-dialog";
import { useEarlierAttempts, useStageChanges, useStageRemarkEdits, useSubmission, type Submission } from "./queries";
import { useStageName } from "@/lib/pipeline-config";

/** A stage name with the status within it, when there is one (T-1904). */
function withStatus(stage: string, status: SubmissionStatus | null) {
  return status ? `${stage} (${SUBMISSION_STATUS_LABEL[status]})` : stage;
}

/**
 * One candidate's place in the pipeline for one requirement, with the stage history (who, when, from, to). Without `onMove`
 * (the Candidates list, T-2510) it has no Move stage: the board keeps the move dialog.
 */
export function SubmissionSheet({
  submissionId,
  onOpenChange,
  onMove,
}: {
  submissionId: string | null;
  onOpenChange: (open: boolean) => void;
  onMove?: (submission: Submission) => void;
}) {
  return (
    <Sheet open={submissionId !== null} onOpenChange={onOpenChange}>
      <SheetContent size="lg">
        {submissionId && <SubmissionDetail key={submissionId} submissionId={submissionId} onMove={onMove} />}
      </SheetContent>
    </Sheet>
  );
}

function SubmissionDetail({ submissionId, onMove }: { submissionId: string; onMove?: (submission: Submission) => void }) {
  const stageLabel = useStageName();
  const me = useCurrentUser();
  const { data: sub, error } = useSubmission(submissionId);
  const [filling, setFilling] = useState(false);

  if (error) {
    return (
      <>
        <SheetHeader>
          <SheetTitle>Candidate</SheetTitle>
          <SheetDescription className="sr-only">The candidate could not be loaded.</SheetDescription>
        </SheetHeader>
        <SheetBody>
          <LoadError error={error} compact />
        </SheetBody>
      </>
    );
  }
  if (!sub) {
    return (
      <>
        <SheetHeader>
          <SheetTitle className="sr-only">Loading candidate</SheetTitle>
          <SheetDescription className="sr-only">Loading the candidate.</SheetDescription>
          <Skeleton className="h-6 w-48" />
        </SheetHeader>
        <SheetBody className="gap-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-8" />
          ))}
        </SheetBody>
      </>
    );
  }

  const fields: (DetailItem | false | null)[] = [
    {
      label: "Requirement",
      value: (
        <>
          {sub.requirement.title} <span className="font-mono text-xs font-normal text-muted-foreground">{requirementCode(sub.requirement.code)}</span>
        </>
      ),
    },
    { label: "Client", value: sub.requirement.client.name },
    { label: "Current company", value: sub.candidate.currentCompany },
    { label: "Worked by", value: sub.owner.name },
    sub.rejectionReason && { label: "Dropped because", value: sub.rejectionReason.label },
    { label: "In this stage", value: `${formatAge(ageInDays(sub.stageSince))} (since ${formatDateTime(sub.stageSince)})` },
    { label: "Put forward", value: formatDateTime(sub.createdAt) },
  ];

  return (
    <>
      <SheetHeader>
        <p className="font-mono text-xs text-muted-foreground">{candidateCode(sub.candidate.code)}</p>
        <div className="flex flex-wrap items-center gap-2">
          <SheetTitle>{sub.candidate.name}</SheetTitle>
          <StageBadge stage={sub.stage} />
          {sub.customStage && <StatusBadge>{sub.customStage.label}</StatusBadge>}
          {sub.status && <StatusBadge tone="info">{SUBMISSION_STATUS_LABEL[sub.status]}</StatusBadge>}
        </div>
        <SheetDescription>
          {sub.requirement.title} · {sub.requirement.client.name}
        </SheetDescription>
        {/* A row the caller may only read has no write actions (T-2513, D-22494). */}
        {sub.canMove && (
          <div className="mt-2 flex flex-wrap gap-2">
            {onMove && (
              <Button type="button" variant="outline" size="sm" onClick={() => onMove(sub)}>
                <MoveRight /> Move stage
              </Button>
            )}
            {mayFillClientForm(sub) && (
              <Button type="button" variant="outline" size="sm" onClick={() => setFilling(true)}>
                <ClipboardList /> Fill client form
              </Button>
            )}
          </div>
        )}
      </SheetHeader>
      <SheetBody>
        {sub.pendingRequest && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-warning-soft px-3 py-2 text-sm">
            <StatusBadge tone="warning">Pending approval</StatusBadge>
            <span>
              {sub.pendingRequest.requestedBy.name} asked on {formatDateTime(sub.pendingRequest.createdAt)} to move this candidate to{" "}
              {moveTargetText(sub.pendingRequest, stageLabel)}.
            </span>
            <Link href="/candidates/requests" className="font-medium underline underline-offset-2">
              Open requests
            </Link>
          </div>
        )}
        <DetailList items={fields} />
        <ClientAnswers answers={sub.clientFieldAnswers} />
        {canPrepareOfferLetter(me.role) && <OfferLetterSection submission={sub} canEdit={sub.canMove} />}
        <StageHistory submissionId={sub.id} canEdit={sub.canMove} />
        <EarlierAttempts submissionId={sub.id} />
      </SheetBody>
      <ClientAnswersDialog submission={filling ? sub : null} onOpenChange={setFilling} />
    </>
  );
}

/** The stage log, newest first, a server page at a time. `canEdit` offers Edit remark (T-2513). */
function StageHistory({ submissionId, canEdit }: { submissionId: string; canEdit: boolean }) {
  const stageLabel = useStageName();
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<RemarkTarget | null>(null);
  const { data, error, isPending } = useStageChanges(submissionId, page);

  return (
    <section aria-labelledby="history-heading" className="grid gap-3">
      <h3 id="history-heading" className="text-sm font-semibold">
        Stage history
      </h3>
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <div className="grid gap-2">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      ) : (
        <>
          <ol className="grid gap-3">
            {data.items.map((change) => (
              <li key={change.id} className="grid gap-1 border-l-2 pl-3 text-sm">
                <p>
                  {change.fromStage === null ? (
                    <>Put forward at {placeName(stageLabel(change.toStage), change.toCustomStage)}</>
                  ) : (
                    <>
                      {withStatus(placeName(stageLabel(change.fromStage), change.fromCustomStage), change.fromStatus)} →{" "}
                      {withStatus(placeName(stageLabel(change.toStage), change.toCustomStage), change.toStatus)}
                    </>
                  )}
                </p>
                <p className="text-xs text-muted-foreground">
                  {change.changedBy.name} · {formatDateTime(change.createdAt)}
                </p>
                {change.note && <p className="text-sm break-words whitespace-pre-line text-muted-foreground">{change.note}</p>}
                <div className="flex flex-wrap items-center gap-2">
                  {canEdit && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setEditing({ submissionId, changeId: change.id, note: change.note })}
                    >
                      <Pencil aria-hidden /> {change.note ? "Edit remark" : "Add remark"}
                    </Button>
                  )}
                  {change.editCount > 0 && <RemarkEdits submissionId={submissionId} changeId={change.id} count={change.editCount} />}
                </div>
              </li>
            ))}
          </ol>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
      <EditRemarkDialog target={editing} onOpenChange={(open) => !open && setEditing(null)} />
    </section>
  );
}

/** The stage log and remarks of earlier dropped attempts on the same job, shown only when there are any (T-1754). */
function EarlierAttempts({ submissionId }: { submissionId: string }) {
  const stageLabel = useStageName();
  const [page, setPage] = useState(1);
  const { data, error } = useEarlierAttempts(submissionId, page);
  if (error || !data || data.total === 0) return null;
  return (
    <section aria-labelledby="earlier-heading" className="grid gap-3">
      <h3 id="earlier-heading" className="text-sm font-semibold">
        Earlier attempts on this job
      </h3>
      <ol className="grid gap-3">
        {data.items.map((change) => (
          <li key={change.id} className="grid gap-1 border-l-2 pl-3 text-sm">
            <p>
              {change.fromStage === null ? (
                <>Put forward at {placeName(stageLabel(change.toStage), change.toCustomStage)}</>
              ) : (
                <>
                  {withStatus(placeName(stageLabel(change.fromStage), change.fromCustomStage), change.fromStatus)} →{" "}
                      {withStatus(placeName(stageLabel(change.toStage), change.toCustomStage), change.toStatus)}
                </>
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              {change.changedBy.name} · {formatDateTime(change.createdAt)}
            </p>
            {change.toStage === "DROPPED" && change.attemptRejectionReason && (
              <p className="text-xs text-muted-foreground">Reason: {change.attemptRejectionReason}</p>
            )}
            {change.note && <p className="text-sm break-words whitespace-pre-line text-muted-foreground">{change.note}</p>}
          </li>
        ))}
      </ol>
      {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </section>
  );
}

/** The edits of one remark (who, when, why, the text before and after), opened on request. */
function RemarkEdits({ submissionId, changeId, count }: { submissionId: string; changeId: string; count: number }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const { data, error, isPending } = useStageRemarkEdits(submissionId, changeId, page, open);
  return (
    <div className="grid w-full gap-2">
      <Button type="button" variant="link" size="sm" className="h-auto justify-start p-0" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Hide" : "Show"} edit history ({count})
      </Button>
      {open &&
        (error ? (
          <LoadError error={error} compact />
        ) : isPending ? (
          <Skeleton className="h-12" />
        ) : (
          <>
            <ul className="grid gap-2">
              {data.items.map((edit) => (
                <li key={edit.id} className="grid gap-0.5 rounded-md border p-2 text-xs">
                  <p className="text-muted-foreground">
                    {edit.editedBy.name} · {formatDateTime(edit.createdAt)}
                  </p>
                  <p>Reason: {edit.reason}</p>
                  <p className="break-words whitespace-pre-line text-muted-foreground">Before: {edit.previousNote ?? "No remark"}</p>
                  <p className="break-words whitespace-pre-line">After: {edit.newNote ?? "No remark"}</p>
                </li>
              ))}
            </ul>
            {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
          </>
        ))}
    </div>
  );
}


/** The answers to the client's own submission fields given when the candidate was put forward (T-2457), read-only. */
function ClientAnswers({ answers }: { answers: Submission["clientFieldAnswers"] }) {
  if (answers.length === 0) return null;
  return (
    <DetailList title="Client's questions" items={clientAnswerRows(answers)} />
  );
}
