"use client";

import {
  MAX_PRESCREEN_QUESTIONS,
  PRESCREEN_NUMBER_MAX,
  PRESCREEN_QUESTION_TYPE_LABEL,
  PRESCREEN_QUESTION_TYPES,
  PRESCREEN_SCORE_MAX,
  PRESCREEN_TEXT_MAX,
  canSeePrescreenCriteria,
  type PrescreenQuestionType,
} from "@fa/shared";
import { Archive, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { usePrescreenQuestions, type PrescreenQuestion } from "@/components/patterns/prescreen-answers";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { useCurrentUser } from "@/lib/session";
import { useCan } from "@/lib/permissions";
import { useArchivePrescreenQuestion, useCreatePrescreenQuestion, useUpdatePrescreenQuestion } from "./queries";

/** What a question needs to be right: the answer key line shown to the roles that see it. */
function criterionLabel(q: PrescreenQuestion): string | null {
  if (q.expectedYes != null) return `Expected: ${q.expectedYes ? "Yes" : "No"}`;
  if (q.minNumber != null) return `Minimum: ${q.minNumber}`;
  return null;
}

/**
 * A requirement's pre-screening questions (T-888, F-155), inside its detail sheet. Everyone who reads the requirement reads
 * the questions; a Recruiter does not get the answer key. Owner and Managers add, edit and archive.
 */
export function PrescreenQuestions({ requirementId, canEdit }: { requirementId: string; canEdit: boolean }) {
  const me = useCurrentUser();
  const { data, error } = usePrescreenQuestions(requirementId);
  const archive = useArchivePrescreenQuestion(requirementId);
  const [editing, setEditing] = useState<PrescreenQuestion | "new" | null>(null);
  const [removing, setRemoving] = useState<PrescreenQuestion | null>(null);
  const showKey = canSeePrescreenCriteria(me.role);
  const canAdd = useCan("prescreening", "create") && canEdit;
  const canChange = useCan("prescreening", "edit") && canEdit;
  const canRemove = useCan("prescreening", "delete") && canEdit;
  const full = (data?.total ?? 0) >= MAX_PRESCREEN_QUESTIONS;

  return (
    <section aria-labelledby="prescreen-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h3 id="prescreen-heading" className="text-sm font-semibold">
        Pre-screening questions <span className="tabular font-normal text-muted-foreground">({data?.total ?? 0})</span>
      </h3>
      <p className="text-xs text-muted-foreground">Recruiters answer these before they put a candidate forward for this job.</p>
      {error ? (
        <LoadError error={error} compact />
      ) : !data ? (
        <Skeleton className="h-12" />
      ) : data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No questions yet.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {data.items.map((q) => (
            <li key={q.id} className="flex items-start gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium break-words">{q.text}</p>
                <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  <span>{PRESCREEN_QUESTION_TYPE_LABEL[q.type]}</span>
                  {q.mandatory && <StatusBadge tone="neutral">Required</StatusBadge>}
                  {q.knockout && <StatusBadge tone="danger">Knockout</StatusBadge>}
                  {showKey && criterionLabel(q) && <span>{criterionLabel(q)}</span>}
                  {showKey && q.score ? <span className="tabular">{q.score} points</span> : null}
                </p>
              </div>
              {(canChange || canRemove) && (
                <div className="flex shrink-0 gap-1">
                  {canChange && (
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`Edit ${q.text}`} onClick={() => setEditing(q)}>
                      <Pencil />
                    </Button>
                  )}
                  {canRemove && (
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`Archive ${q.text}`} onClick={() => setRemoving(q)}>
                      <Archive />
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {canAdd &&
        (full ? (
          <p className="text-xs text-muted-foreground">A requirement can have at most {MAX_PRESCREEN_QUESTIONS} questions.</p>
        ) : (
          <Button type="button" variant="outline" className="justify-self-start" onClick={() => setEditing("new")}>
            <Plus /> Add question
          </Button>
        ))}
      {editing && <QuestionDialog key={editing === "new" ? "new" : editing.id} requirementId={requirementId} question={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      <ArchiveDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title="Archive this question?"
        description="Recruiters are no longer asked it. Answers already given keep the question as it was asked."
        confirmLabel="Archive question"
        pending={archive.isPending}
        onConfirm={() => {
          if (!removing) return;
          archive.mutate(removing.id, {
            onSuccess: () => {
              toast.success("Question archived.");
              setRemoving(null);
            },
            onError: (e) => toast.error(errorMessage(e)),
          });
        }}
      />
    </section>
  );
}

function QuestionDialog({ requirementId, question, onClose }: { requirementId: string; question: PrescreenQuestion | null; onClose: () => void }) {
  const create = useCreatePrescreenQuestion(requirementId);
  const update = useUpdatePrescreenQuestion(requirementId);
  const save = question ? update : create;
  const [type, setType] = useState<PrescreenQuestionType>(question?.type ?? "YES_NO");
  const [mandatory, setMandatory] = useState(question?.mandatory ?? false);
  const [knockout, setKnockout] = useState(question?.knockout ?? false);
  // "none" = no expected answer (yes or no questions only).
  const [expected, setExpected] = useState<"none" | "yes" | "no">(question?.expectedYes == null ? "none" : question.expectedYes ? "yes" : "no");

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const minimum = text("minNumber");
    const fields = {
      text: text("text"),
      mandatory: mandatory || knockout,
      knockout,
      expectedYes: type === "YES_NO" && expected !== "none" ? expected === "yes" : null,
      minNumber: type === "NUMBER" && minimum !== "" ? Number(minimum) : null,
      score: Number(text("score") || 0),
    };
    const done = () => {
      toast.success(question ? "Question updated." : "Question added.");
      onClose();
    };
    if (question) update.mutate({ id: question.id, body: fields }, { onSuccess: done });
    else create.mutate({ ...fields, type }, { onSuccess: done });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{question ? "Edit question" : "Add question"}</DialogTitle>
          <DialogDescription>Set what passes and what it is worth. Recruiters never see the answer key.</DialogDescription>
        </DialogHeader>
        <Form error={save.error} onSubmit={onSubmit} className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <Field id="text" label="Question" required>
            <Input id="text" name="text" required maxLength={PRESCREEN_TEXT_MAX} defaultValue={question?.text} placeholder="Can you work night shifts?" autoComplete="off" />
          </Field>
          <Field id="type" label="Answered as" hint={question ? "The type cannot change once the question is added." : undefined}>
            <Select value={type} onValueChange={(v) => setType(PRESCREEN_QUESTION_TYPES.find((t) => t === v) ?? "YES_NO")} disabled={question !== null}>
              <SelectTrigger id="type" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PRESCREEN_QUESTION_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>
                    {PRESCREEN_QUESTION_TYPE_LABEL[t]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {type === "YES_NO" && (
            <Field id="expected" name="expectedYes" label="Passing answer">
              <Select value={expected} onValueChange={(v) => setExpected(v === "yes" || v === "no" ? v : "none")}>
                <SelectTrigger id="expected" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Any answer</SelectItem>
                  <SelectItem value="yes">Yes</SelectItem>
                  <SelectItem value="no">No</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          )}
          {type === "NUMBER" && (
            <Field id="minNumber" label="Lowest passing number" hint="Leave empty to accept any number.">
              <Input id="minNumber" name="minNumber" type="number" min={0} max={PRESCREEN_NUMBER_MAX} step={1} defaultValue={question?.minNumber ?? ""} className="tabular" />
            </Field>
          )}
          <Field id="score" label="Points when it passes" hint={`0 to ${PRESCREEN_SCORE_MAX}. Needs a passing answer.`}>
            <Input id="score" name="score" type="number" min={0} max={PRESCREEN_SCORE_MAX} step={1} defaultValue={question?.score ?? 0} className="tabular" />
          </Field>
          <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-primary" checked={mandatory || knockout} disabled={knockout} onChange={(e) => setMandatory(e.target.checked)} />
            Required: the recruiter must answer it
          </label>
          <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-primary" checked={knockout} onChange={(e) => setKnockout(e.target.checked)} />
            Knockout: refuse the candidate when the answer does not pass
          </label>
          <FormErrorNote />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? "Saving…" : "Save question"}
            </Button>
          </DialogFooter>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
