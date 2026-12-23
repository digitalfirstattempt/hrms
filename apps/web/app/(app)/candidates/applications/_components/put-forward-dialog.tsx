"use client";

import { CONTACT_CHANNELS, CONTACT_CHANNEL_LABEL, type ContactChannel } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { CustomFieldInputs } from "@/components/patterns/custom-field-inputs";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import type { PickerOption } from "@/components/patterns/option-picker";
import { PrescreenAnswers, firstUnanswered, usePrescreenQuestions } from "@/components/patterns/prescreen-answers";
import { RequirementPicker } from "@/components/patterns/requirement-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCandidateFields } from "@/lib/candidate-fields";
import { candidateCode, requirementCode } from "@/lib/codes";
import { customFieldsBody, customTexts, type CustomTexts } from "@/lib/custom-fields";
import { type JobApplication, useConvertAndSubmitApplication } from "../../_components/queries";

/**
 * T-2095: make the candidate and put them forward on the application's job in one step. The caller confirms the
 * applicant said they are interested and how they spoke; that is logged as the Interested contact the pipeline needs.
 */
export function PutForwardDialog({ row, open, onOpenChange }: { row: JobApplication; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Make candidate and add to job</DialogTitle>
          <DialogDescription>
            {row.name} becomes your candidate and starts at Interested on the job you choose: the one they applied for, or another open job.
          </DialogDescription>
        </DialogHeader>
        {open && <PutForwardForm row={row} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function PutForwardForm({ row, onDone }: { row: JobApplication; onDone: () => void }) {
  const send = useConvertAndSubmitApplication();
  const [channel, setChannel] = useState<ContactChannel | "">("");
  const [confirmed, setConfirmed] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [tried, setTried] = useState(false);
  // T-2473: the job applied for by default, or another job in the caller's scope; the API checks scope and openness.
  const [choosing, setChoosing] = useState(false);
  const [other, setOther] = useState<PickerOption | null>(null);
  const target = other && other.id !== row.requirement.id ? other : null;
  const jobId = target?.id ?? row.requirement.id;
  const jobTitle = target?.title ?? row.requirement.title;
  const backToAppliedJob = () => {
    setChoosing(false);
    setOther(null);
    setAnswers({});
  };
  const questions = usePrescreenQuestions(jobId);
  // The agency's fields required at submission are filled here too, so the new candidate can be put forward (T-2406).
  const fieldList = useCandidateFields();
  const required = (fieldList.data?.items ?? []).filter((f) => f.requiredAtSubmission);
  const [typed, setTyped] = useState<CustomTexts>({});
  // A field the applicant answered on the form starts with that answer (T-2511).
  const texts = { ...customTexts(required, row.customFields), ...typed };
  const [customErrors, setCustomErrors] = useState<Record<string, string>>({});

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTried(true);
    if (!channel || !confirmed) return;
    if (!questions.data || firstUnanswered(questions.data.items, answers)) return;
    const custom = customFieldsBody(required, texts);
    setCustomErrors(custom.errors ?? {});
    if (!custom.body) return;
    const ids = new Set(questions.data.items.map((q) => q.id));
    send.mutate(
      {
        id: row.id,
        body: {
          interestedConfirmed: true,
          channel,
          answers: Object.entries(answers)
            .filter(([questionId, answer]) => ids.has(questionId) && answer.trim())
            .map(([questionId, answer]) => ({ questionId, answer })),
          ...(required.length > 0 && { customFields: custom.body }),
          ...(target && { requirementId: target.id }),
        },
      },
      {
        onSuccess: (done) => {
          toast.success(`Candidate ${done.candidate ? candidateCode(done.candidate.code) : ""} put forward to ${jobTitle}.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form onSubmit={onSubmit} error={send.error} className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {choosing ? (
        <div className="grid gap-2">
          <RequirementPicker
            selected={other}
            onSelect={(option) => {
              setOther(option);
              setAnswers({});
            }}
          />
          <div>
            <Button type="button" variant="ghost" size="sm" onClick={backToAppliedJob}>
              Use the job applied for
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid gap-1 text-sm">
          <span className="font-medium">Job</span>
          <span>
            {requirementCode(row.requirement.code)} · {row.requirement.title} (applied for)
          </span>
          <div>
            <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => setChoosing(true)}>
              Put forward to another job
            </Button>
          </div>
        </div>
      )}
      <Field id="put-forward-channel" name="channel" label="How you reached them" required error={tried && !channel ? "Choose how you reached the applicant." : null}>
        <Select value={channel} onValueChange={(v) => setChannel(v as ContactChannel)}>
          <SelectTrigger id="put-forward-channel" className="w-full">
            <SelectValue placeholder="Choose" />
          </SelectTrigger>
          <SelectContent>
            {CONTACT_CHANNELS.map((c) => (
              <SelectItem key={c} value={c}>
                {CONTACT_CHANNEL_LABEL[c]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <div className="grid gap-1">
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5 size-4 accent-primary" />
          <span>{row.name} told me they are interested in this job.</span>
        </label>
        <p className="text-xs text-muted-foreground">This is logged as an Interested contact by you, which a job needs before anyone is added.</p>
        {tried && !confirmed && (
          <ErrorNote variant="plain" size="xs">
            Confirm that the applicant told you they are interested in this job.
          </ErrorNote>
        )}
      </div>
      <PrescreenAnswers requirementId={jobId} answers={answers} onChange={setAnswers} showErrors={tried} />
      <CustomFieldInputs
        fields={required}
        texts={texts}
        errors={customErrors}
        onChange={(id, text) => {
          setTyped((prev) => ({ ...prev, [id]: text }));
          setCustomErrors((e) => ({ ...e, [id]: "" }));
        }}
      />
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={send.isPending || !questions.data || fieldList.isPending}>
          {send.isPending ? "Adding…" : "Make candidate and add"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
