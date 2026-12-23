"use client";

import { INTERVIEW_RESULTS, INTERVIEW_RESULT_LABEL, INTERVIEW_STATUSES, INTERVIEW_STATUS_LABEL, type InterviewResult, type InterviewStatus } from "@fa/shared";
import { PencilLine } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useIsMobile } from "@/hooks/use-mobile";
import { useStageName } from "@/lib/pipeline-config";
import { useCurrentUser } from "@/lib/session";
import { noShowEffect, noShowHint } from "./no-show-hint";
import { moveAskedToast, resultApprovalHint, resultHint, buildQuickEditBody, isOutcomeChange, quickEditPlan } from "./interview-update";
import { useUpdateInterview, type Interview } from "./queries";

/**
 * A quick edit of a line-up row (T-2436, CH-38): status, result and remark without the full Edit sheet. A popover on
 * desktop, a bottom sheet under 768px. It sends the same `PATCH /interviews/:id` and follows the same rules as the sheet
 * (`interview-update.ts`), so the API's sentences show here as there. It never sends a new time, so no reschedule rule
 * applies; the Edit sheet stays for that. The remark is the interview's notes (D-22436).
 */
export function InterviewQuickEdit({ interview }: { interview: Interview }) {
  const mobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const name = interview.submission.candidate.name;
  const trigger = (
    <Button type="button" variant="ghost" size="icon" className="size-8 text-muted-foreground hover:text-foreground" aria-label={`Quick edit round ${interview.round} for ${name}`}>
      <PencilLine aria-hidden="true" />
    </Button>
  );
  const form = open ? <QuickEditForm interview={interview} onDone={() => setOpen(false)} /> : null;

  if (mobile) {
    return (
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>{trigger}</SheetTrigger>
        <SheetContent side="bottom" className="max-h-[85vh] overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Quick edit</SheetTitle>
            <SheetDescription>
              Round {interview.round}: {name}
            </SheetDescription>
          </SheetHeader>
          <div className="px-4 pb-4">{form}</div>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="end" className="w-[min(22rem,calc(100vw-2rem))] gap-3 p-3" aria-label={`Quick edit round ${interview.round} for ${name}`}>
        <p className="font-medium">Quick edit</p>
        {form}
      </PopoverContent>
    </Popover>
  );
}

function QuickEditForm({ interview, onDone }: { interview: Interview; onDone: () => void }) {
  const me = useCurrentUser();
  const stageLabel = useStageName();
  const update = useUpdateInterview();
  const [status, setStatus] = useState<InterviewStatus>(interview.status);
  const [result, setResult] = useState<InterviewResult | "">(interview.result ?? "");
  const [notes, setNotes] = useState(interview.notes ?? "");
  const [note, setNote] = useState("");
  const edit = { status, result, notes, note };
  const plan = quickEditPlan(me.role, interview, edit);
  const outcome = isOutcomeChange(interview, status);
  // A No show drops the candidate at an interview stage, or asks for it (T-2357a, D-22357, T-2516).
  const noShow = status === "NO_SHOW" && interview.status !== "NO_SHOW" ? noShowEffect(me.role, interview.submission) : null;
  const asks = plan.asks ?? (noShow === "drops" ? null : noShow);
  const id = (field: string) => `quick-${interview.id}-${field}`;

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    update.mutate(
      { id: interview.id, body: buildQuickEditBody(me.role, interview, edit) },
      {
        onSuccess: () => {
          toast.success(asks ? moveAskedToast(asks, interview.submission) : "Interview updated.");
          onDone();
        },
      },
    );
  };

  return (
    <Form error={update.error} className="grid gap-3" onSubmit={onSubmit} aria-describedby={update.isError ? id("error") : undefined}>
      <Field id={id("status")} name="status" label="Status" hint={noShow ? noShowHint(noShow, interview.submission, stageLabel) : undefined}>
        <Select value={status} onValueChange={(v) => setStatus(INTERVIEW_STATUSES.find((s) => s === v) ?? interview.status)}>
          <SelectTrigger id={id("status")} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {INTERVIEW_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {INTERVIEW_STATUS_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {status === "COMPLETED" && (
        <Field id={id("result")} name="result" label="Result" hint={plan.asks ? resultApprovalHint(plan.asks, interview.submission) : resultHint(stageLabel)}>
          <Select value={result || "none"} onValueChange={(v) => setResult(INTERVIEW_RESULTS.find((r) => r === v) ?? "")}>
            <SelectTrigger id={id("result")} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {!interview.result && <SelectItem value="none">No result yet</SelectItem>}
              {INTERVIEW_RESULTS.map((r) => (
                <SelectItem key={r} value={r}>
                  {INTERVIEW_RESULT_LABEL[r]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
      <Field id={id("notes")} name="notes" label="Remark">
        <Textarea id={id("notes")} rows={3} maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} />
      </Field>
      <Field
        id={id("note")}
        name="note"
        label={plan.newResult ? "Reason for this result" : outcome ? "Reason for this status" : plan.notesEdited ? "Reason for the edit" : "Reason for the change"}
        required={plan.reasonRequired}
      >
        <Input id={id("note")} maxLength={500} autoComplete="off" required={plan.reasonRequired} value={note} onChange={(event) => setNote(event.target.value)} />
      </Field>
      <FormErrorNote id={id("error")} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={update.isPending || !plan.changed}>
          {update.isPending ? "Saving…" : "Save"}
        </Button>
      </div>
    </Form>
  );
}
