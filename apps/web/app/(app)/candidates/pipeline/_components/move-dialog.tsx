"use client";

import { APPROVAL_STAGES, MAX_PAGE_SIZE, needsStageApproval, PIPELINE_CHECK_LABEL, STAGES, stageName, type Stage } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { ErrorNote } from "@/components/patterns/error-note";
import { usePipelineConfig, useStageName } from "@/lib/pipeline-config";
import { useCurrentUser } from "@/lib/session";
import { useRejectionReasons } from "@/app/(app)/settings/_components/rejection-reason-queries";
import { useAskStageChange, useMoveSubmission, type Submission } from "./queries";

/** Longest note the API takes (`MoveSubmissionDto`). */
const MAX_NOTE = 500;

/** The select value for "no reason"; a real reason is a uuid. */
const NO_REASON = "none";

/** What to move and where to: from a card's menu, a drop on a column, or the detail sheet. */
export type MoveRequest = { submission: Submission; to: Stage };

/**
 * Confirms a stage move with an optional note. The API writes the move to the stage log. A Recruiter's move to
 * Selected, Joined or Dropped is a request instead (T-800, D-133): it asks the Team Lead or Manager and the stage
 * stays until they approve.
 */
export function MoveDialog({ request, onOpenChange }: { request: MoveRequest | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={request !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        {request && (
          <MoveForm key={`${request.submission.id}-${request.to}`} request={request} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function MoveForm({ request, onDone }: { request: MoveRequest; onDone: () => void }) {
  const stageLabel = useStageName();
  const { submission } = request;
  const me = useCurrentUser();
  const move = useMoveSubmission();
  const ask = useAskStageChange();
  const [picked, setPicked] = useState<Stage>(request.to);
  const [reasonId, setReasonId] = useState(NO_REASON);
  const config = usePipelineConfig().data?.items;
  /** Stages this candidate can move to under the agency's rules; the API checks again. */
  const reachable = STAGES.filter((s) => {
    if (s === submission.stage) return false;
    const r = config?.find((x) => x.stage === s);
    return !r || (r.enabled && (r.allowedFrom.length === 0 || r.allowedFrom.includes(submission.stage)));
  });
  // A drop onto an off stage, or rules that load after the dialog opens, can leave the pick outside the list.
  const to = reachable.includes(picked) ? picked : (reachable[0] ?? picked);
  const rule = config?.find((r) => r.stage === to);
  const noteRequired = rule?.requiredChecks.includes("NOTE") ?? false;
  const otherChecks = (rule?.requiredChecks ?? []).filter((c) => c !== "NOTE");
  const dropping = to === "DROPPED";
  const reasons = useRejectionReasons(1, MAX_PAGE_SIZE, dropping);
  const rejectionReasonId = dropping && reasonId !== NO_REASON ? reasonId : null;
  const asking = needsStageApproval(me.role, to);
  const waiting = asking ? submission.pendingRequest : null;
  const pending = move.isPending || ask.isPending;

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note") ?? "").trim();
    const approvalStage = APPROVAL_STAGES.find((s) => s === to);
    if (asking && approvalStage) {
      ask.mutate(
        { submissionId: submission.id, stage: approvalStage, note: note || null, rejectionReasonId },
        {
          onSuccess: (saved) => {
            toast.success(`Asked to move ${saved.submission.candidate.name} to ${stageLabel(saved.toStage)}. Waiting for approval.`);
            onDone();
          },
        },
      );
      return;
    }
    move.mutate(
      { id: submission.id, body: { stage: to, note: note || null, rejectionReasonId } },
      {
        onSuccess: (saved) => {
          toast.success(`${saved.candidate.name} moved to ${stageName(config, saved.stage)}.`);
          onDone();
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  };

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>
          {asking ? "Ask to move" : "Move"} {submission.candidate.name}
        </DialogTitle>
        <DialogDescription>
          {submission.requirement.title} · {submission.requirement.client.name}. Now at {stageName(config, submission.stage)}.
          {asking && ` Your Team Lead or Manager approves a move to ${stageName(config, to)} before the candidate moves.`}
        </DialogDescription>
      </DialogHeader>
      <Field id="move-stage" label="New stage" required>
        <Select value={to} onValueChange={(v) => setPicked(STAGES.find((s) => s === v) ?? to)}>
          <SelectTrigger id="move-stage" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {reachable.map((s) => (
              <SelectItem key={s} value={s}>
                {stageName(config, s)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {dropping && (
        <Field id="move-reason" label="Rejection reason" hint="Optional. The vendor who supplied the candidate is told the vendor feedback of this reason.">
          <Select value={reasonId} onValueChange={setReasonId}>
            <SelectTrigger id="move-reason" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_REASON}>No reason given</SelectItem>
              {reasons.data?.items.map((r) => (
                <SelectItem key={r.id} value={r.id}>
                  {r.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
      {otherChecks.length > 0 && (
        <ErrorNote tone="warning">
          {stageName(config, to)} needs: {otherChecks.map((c) => PIPELINE_CHECK_LABEL[c].toLowerCase()).join(", ")}.
        </ErrorNote>
      )}
      <Field id="move-note" label={asking ? "Reason" : "Note"} required={noteRequired}>
        <Textarea
          id="move-note"
          name="note"
          aria-required={noteRequired}
          maxLength={MAX_NOTE}
          rows={3}
          placeholder={asking ? "Why it should move, for the approver" : "Why it moved, for the stage history"}
        />
      </Field>
      {waiting && (
        <ErrorNote tone="warning">A request to move this candidate to {stageLabel(waiting.toStage)} is already waiting for approval.</ErrorNote>
      )}
      {(move.isError || ask.isError) && <ErrorNote>{errorMessage(move.error ?? ask.error)}</ErrorNote>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || waiting !== null}>
          {asking ? (ask.isPending ? "Asking…" : "Ask for approval") : move.isPending ? "Moving…" : "Move"}
        </Button>
      </DialogFooter>
    </form>
  );
}
