"use client";

import { CONTACT_CHANNEL_LABEL, CONTACT_CHANNELS, CONTACT_NOTE_MAX } from "@fa/shared";
import { ClientFieldInputs } from "@/components/patterns/client-field-inputs";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { PrescreenAnswers } from "@/components/patterns/prescreen-answers";
import { RequiredFieldsNote } from "@/components/patterns/required-fields-note";
import { RequirementPicker } from "@/components/patterns/requirement-picker";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { AddClientQuestionButton } from "@/app/(app)/clients/_components/client-questions-inline";
import { InterviewInputs } from "../pipeline/_components/interview-inputs";
import { clientFieldsOf, withClientField } from "../pipeline/_components/interested-flow";
import { CANDIDATE_STATUS_LABEL, CANDIDATE_STATUSES, CLIENT_FIELD_PROBLEM, statusNeedsReason, type StatusChoice } from "./candidate-status";

/** The client field sentences of `problems`, by field id. */
function clientFieldProblems(problems: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(problems)
      .filter(([key]) => key.startsWith(CLIENT_FIELD_PROBLEM))
      .map(([key, problem]) => [key.slice(CLIENT_FIELD_PROBLEM.length), problem]),
  );
}

/**
 * The status part of the wizard's "Source and resume" step (T-2442, D-22442, CH-31): Interested or Not interested, as
 * the contact log records it, plus Call back later, No response and Not connected (T-2458). Interested picks the requirement
 * right here (the Add to pipeline picker), shows that client's required fields, its own questions (with "Add question" for
 * the Owner and Managers, T-2460), its pre-screening questions and the optional interview; every other outcome asks for the reason.
 */
export function CandidateStatusFields({
  value,
  onChange,
  problems,
  showErrors,
}: {
  value: StatusChoice;
  onChange: (next: Partial<StatusChoice>) => void;
  problems: Readonly<Record<string, string>>;
  /** After a try: mark the mandatory pre-screening questions still blank. */
  showErrors: boolean;
}) {
  const requirement = value.requirement;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <fieldset className="grid grid-cols-[minmax(0,1fr)] gap-2">
        <legend className="mb-2 text-sm leading-none font-medium">Candidate status</legend>
        <div role="radiogroup" aria-label="Candidate status" className="flex flex-wrap gap-x-6 gap-y-2">
          {CANDIDATE_STATUSES.map((status) => (
            <label key={status} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
              <input
                type="radio"
                name="candidateStatus"
                value={status}
                className="size-4 accent-primary"
                checked={value.status === status}
                onChange={() => onChange({ status })}
              />
              {CANDIDATE_STATUS_LABEL[status]}
            </label>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">Saved as the candidate&apos;s first contact. Interested also puts them forward for a requirement.</p>
      </fieldset>

      {value.status !== "unset" && (
        <Field id="statusChannel" label="How you reached them" required>
          <Select value={value.channel} onValueChange={(v) => onChange({ channel: CONTACT_CHANNELS.find((c) => c === v) ?? "CALL" })}>
            <SelectTrigger id="statusChannel" className="w-full">
              <SelectValue />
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
      )}

      {statusNeedsReason(value.status) && (
        <Field id="statusReason" label="Reason" required error={problems.statusReason}>
          <Textarea
            id="statusReason"
            rows={3}
            maxLength={CONTACT_NOTE_MAX}
            placeholder={value.status === "NOT_INTERESTED" ? "Happy where they are, not looking to move" : "Switched off, asked to call after 6 pm"}
            value={value.reason}
            onChange={(event) => onChange({ reason: event.target.value })}
          />
        </Field>
      )}

      {value.status === "INTERESTED" && (
        <>
          <RequirementPicker
            required
            selected={requirement}
            onSelect={(chosen) => onChange({ requirement: chosen, answers: {}, clientAnswers: {} })}
            error={problems.requirement}
          />
          {requirement && <RequiredFieldsNote fields={requirement.requiredFields ?? []} />}
          {problems.requiredFields && <ErrorNote tone="warning">{problems.requiredFields}</ErrorNote>}
          {requirement && (
            <ClientFieldInputs
              idPrefix="status"
              fields={clientFieldsOf(requirement)}
              answers={value.clientAnswers}
              errors={clientFieldProblems(problems)}
              onChange={(fieldId, answer) => onChange({ clientAnswers: { ...value.clientAnswers, [fieldId]: answer } })}
            />
          )}
          {requirement?.clientId && (
            // T-2460: the Owner or the client's Manager adds a question here; statusProblems then asks a required one.
            <AddClientQuestionButton clientId={requirement.clientId} onAdded={(field) => onChange({ requirement: withClientField(requirement, field) })} />
          )}
          <PrescreenAnswers requirementId={requirement?.id ?? null} answers={value.answers} onChange={(answers) => onChange({ answers })} showErrors={showErrors} />
          {requirement && (
            <InterviewInputs
              idPrefix="status"
              value={{ day: value.interviewDay, time: value.interviewTime, mode: value.interviewMode, interviewer: value.interviewer, location: value.interviewLocation }}
              onChange={(next) =>
                onChange({
                  ...(next.day !== undefined ? { interviewDay: next.day } : {}),
                  ...(next.time !== undefined ? { interviewTime: next.time } : {}),
                  ...(next.mode !== undefined ? { interviewMode: next.mode } : {}),
                  ...(next.interviewer !== undefined ? { interviewer: next.interviewer } : {}),
                  ...(next.location !== undefined ? { interviewLocation: next.location } : {}),
                })
              }
              error={problems.interview}
            />
          )}
        </>
      )}
    </div>
  );
}
