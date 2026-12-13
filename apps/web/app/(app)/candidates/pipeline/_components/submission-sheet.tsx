"use client";

import { SUBMISSION_STATUS_LABEL, canPrepareOfferLetter, type SubmissionStatus } from "@fa/shared";
import { ClipboardList, MoveRight, Pencil } from "lucide-react";
import { useState } from "react";
import Link from "next/link";
import { Pager } from "@/components/patterns/pager";
import { StageBadge, StatusBadge } from "@/components/patterns/status-badge";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { candidateCode, requirementCode } from "@/lib/codes";
import { ageInDays, formatAge, formatDateTime } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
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

/** One candidate's place in the pipeline for one requirement, with the stage history (who, when, from, to). */
export function SubmissionSheet({
  submissionId,
  onOpenChange,
  onMove,
}: {
  submissionId: string | null;
  onOpenChange: (open: boolean) => void;
  onMove: (submission: Submission) => void;
}) {
  return (
    <Sheet open={submissionId !== null} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        {submissionId && <SubmissionDetail key={submissionId} submissionId={submissionId} onMove={onMove} />}
      </SheetContent>
    </Sheet>
  );
}

function SubmissionDetail({ submissionId, onMove }: { submissionId: string; onMove: (submission: Submission) => void }) {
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
        <div className="mx-4">
          <LoadError error={error} compact />
        </div>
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
        <div className="grid gap-2 px-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-8" />
          ))}
        </div>
      </>
    );
  }

  const fields: [string, React.ReactNode][] = [
    [
      "Requirement",
      <span key="req">
        {sub.requirement.title} <span className="font-mono text-xs text-muted-foreground">{requirementCode(sub.requirement.code)}</span>
      </span>,
    ],
    ["Client", sub.requirement.client.name],
    ["Current company", sub.candidate.currentCompany],
    ["Worked by", sub.owner.name],
    ...(sub.rejectionReason ? [["Dropped because", sub.rejectionReason.label] as [string, React.ReactNode]] : []),
    ["In this stage", `${formatAge(ageInDays(sub.stageSince))} (since ${formatDateTime(sub.stageSince)})`],
    ["Put forward", formatDateTime(sub.createdAt)],
  ];

  return (
    <>
      <SheetHeader className="pr-12">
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
        <div className="mt-2 flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => onMove(sub)}>
            <MoveRight /> Move stage
          </Button>
          {mayFillClientForm(sub) && (
            <Button type="button" variant="outline" size="sm" onClick={() => setFilling(true)}>
              <ClipboardList /> Fill client form
            </Button>
          )}
        </div>
      </SheetHeader>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 px-4 pb-6">
        {sub.pendingRequest && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-warning-soft px-3 py-2 text-sm">
            <StatusBadge tone="warning">Pending approval</StatusBadge>
            <span>
              {sub.pendingRequest.requestedBy.name} asked on {formatDateTime(sub.pendingRequest.createdAt)} to move this candidate to{" "}
              {stageLabel(sub.pendingRequest.toStage)}.
            </span>
            <Link href="/candidates/requests" className="font-medium underline underline-offset-2">
              Open requests
            </Link>
          </div>
        )}
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          {fields.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="break-words">{value ?? <span className="text-muted-foreground">—</span>}</dd>
            </div>
          ))}
        </dl>
        <ClientAnswers answers={sub.clientFieldAnswers} />
        {canPrepareOfferLetter(me.role) && <OfferLetterSection submission={sub} />}
        <StageHistory submissionId={sub.id} />
        <EarlierAttempts submissionId={sub.id} />
      </div>
      <ClientAnswersDialog submission={filling ? sub : null} onOpenChange={setFilling} />
    </>
  );
}

/** The stage log, newest first, a server page at a time. */
function StageHistory({ submissionId }: { submissionId: string }) {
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
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setEditing({ submissionId, changeId: change.id, note: change.note })}
                  >
                    <Pencil aria-hidden /> {change.note ? "Edit remark" : "Add remark"}
                  </Button>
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
    <section aria-labelledby="client-answers-heading" className="grid gap-2">
      <h3 id="client-answers-heading" className="text-overline text-muted-foreground uppercase">
        Client&apos;s questions
      </h3>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
        {clientAnswerRows(answers).map((row, index) => (
          <div key={`${row.label}-${index}`} className="contents">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="break-words">{row.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
