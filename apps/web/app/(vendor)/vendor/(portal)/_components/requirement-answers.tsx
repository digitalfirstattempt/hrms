"use client";

import { useEffect } from "react";
import { RequiredFieldsNote } from "@/components/patterns/required-fields-note";
import { CustomFieldInputs } from "@/components/patterns/custom-field-inputs";
import { ClientFieldInputs } from "@/components/patterns/client-field-inputs";
import { Field } from "@/components/patterns/field";
import { useSettledSearch } from "@/components/patterns/option-picker";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { clientAnswersBody, clientFieldErrors } from "@/lib/client-field-answers";
import { customFieldsBody, type CustomTexts } from "@/lib/custom-fields";
import { requirementLabel, withSelected } from "./format";
import { type AssignedRequirement, PICKER_SIZE, type RequirementPayload, useRequirementChoices } from "./queries";

export type Question = AssignedRequirement["prescreenQuestions"][number];
export type RequiredCustomField = AssignedRequirement["requiredCustomFields"][number];
export type ClientField = AssignedRequirement["clientFields"][number];
/**
 * `job` is the assigned requirement itself: the submit wizard pins its client, location and salary (T-2375).
 * `requiredCustomFields` are the agency's fields to fill before the candidate is put forward on it (T-2406), and
 * `clientFields` the client's own questions (T-2457a).
 */
export type Choice = { id: string; label: string; questions: Question[]; requiredFields: string[]; requiredCustomFields: RequiredCustomField[]; clientFields: ClientField[]; job: AssignedRequirement };

/** The picker's value for "none": a Select item cannot have an empty value. */
const NO_REQUIREMENT = "none";

export type Answers = Record<string, string>;

/** An assigned requirement as a picker choice: its label, questions and required fields. */
export function toChoice(item: AssignedRequirement): Choice {
  return {
    id: item.id,
    label: requirementLabel(item),
    questions: item.prescreenQuestions,
    requiredFields: item.requiredSubmissionFields,
    requiredCustomFields: item.requiredCustomFields,
    clientFields: item.clientFields,
    job: item,
  };
}

/**
 * The request for putting a candidate forward on `choice` (T-2406): the answered questions, the answers to the client's
 * own questions when any is given (T-2457a; `clientProblem` checks them first) and, when the job has required custom
 * fields, their values. `errors` (a text that is not a number) blocks the send, by the field.
 */
export function requirementPayload(
  choice: Choice,
  answers: Answers,
  texts: CustomTexts,
  clientAnswers: Answers,
): { payload: RequirementPayload; errors?: undefined } | { payload?: undefined; errors: Record<string, string> } {
  const clientFieldAnswers = clientAnswersBody(choice.clientFields, clientAnswers);
  const base = { id: choice.id, answers: answersBody(choice.questions, answers), ...(clientFieldAnswers && { clientFieldAnswers }) };
  if (choice.requiredCustomFields.length === 0) return { payload: base };
  const custom = customFieldsBody(choice.requiredCustomFields, texts);
  return custom.body ? { payload: { ...base, customFields: custom.body } } : { errors: custom.errors };
}

/** What the API takes: only the questions that were answered. */
export function answersBody(questions: Question[], answers: Answers) {
  return questions.map((q) => ({ questionId: q.id, answer: (answers[q.id] ?? "").trim() })).filter((a) => a.answer !== "");
}

/** The first mandatory question left blank, as a sentence, or null. */
export function blankQuestion(questions: Question[], answers: Answers) {
  const blank = questions.find((q) => q.mandatory && (answers[q.id] ?? "").trim() === "");
  return blank ? `Answer “${blank.text}”.` : null;
}

/** The first of the client's own questions with a missing or wrong answer, as a sentence, or null (T-2457a). */
export function clientProblem(fields: ClientField[], answers: Answers): string | null {
  return Object.values(clientFieldErrors(fields, answers))[0] ?? null;
}

/** The agency's required fields that are blank or do not fit their type, a sentence by field id (T-2507); empty when nothing blocks. */
export function customFieldProblems(fields: RequiredCustomField[], texts: CustomTexts): Record<string, string> {
  const { body, errors } = customFieldsBody(fields, texts);
  const problems: Record<string, string> = {};
  for (const field of fields) {
    // With a wrong number there is no body, so each field is read on its own.
    const blank = (body ?? customFieldsBody([field], texts).body)?.[field.id] === null;
    if (blank) problems[field.id] = `Fill in ${field.label}.`;
    else if (errors?.[field.id]) problems[field.id] = errors[field.id];
  }
  return problems;
}

/** What `RequirementAnswers` compares to see that a refetch changed the chosen job's questions. */
function askedOf(choice: Choice) {
  return JSON.stringify([choice.questions, choice.clientFields]);
}

/**
 * The requirement picker and that requirement's pre-screening questions (T-701, T-708, T-881), shared by the submit form
 * and "Put forward". The questions are read from the live list by id, so a refetch after the API said they changed
 * shows the new ones; typed answers stay. `optional` adds "No specific requirement" (the submit form).
 */
export function RequirementAnswers({
  value,
  onChange,
  answers,
  onAnswers,
  questionError,
  optional,
  hint,
  customTexts = {},
  onCustomTexts,
  customErrors = {},
  clientAnswers,
  onClientAnswers,
  showClientErrors,
}: {
  value: Choice | null;
  onChange: (choice: Choice | null) => void;
  answers: Answers;
  onAnswers: (answers: Answers) => void;
  questionError?: string | null;
  optional?: boolean;
  hint?: string;
  /** The typed values of the job's required custom fields (T-2406); the parent turns them into the request with `requirementPayload`. */
  customTexts?: CustomTexts;
  onCustomTexts?: (texts: CustomTexts) => void;
  customErrors?: Record<string, string>;
  /** The answers to the client's own questions (T-2457a), by field id; `showClientErrors` marks the ones that block. */
  clientAnswers: Answers;
  onClientAnswers: (answers: Answers) => void;
  showClientErrors: boolean;
}) {
  // The picker shows only when the vendor has assigned requirements, and gets a search box once there are more than a
  // page of them, so none is out of reach (T-719).
  const search = useSettledSearch();
  const requirements = useRequirementChoices(search.q);
  const live = requirements.data?.items ?? [];
  const choices = withSelected(live.map(toChoice), value);
  const shown = value ? (choices.find((c) => c.id === value.id) ?? value) : null;
  const showPicker = requirements.data !== undefined && (requirements.data.total > 0 || search.typed !== "");
  const showSearch = search.typed !== "" || (requirements.data?.total ?? 0) > PICKER_SIZE;
  // A refetch can change the chosen requirement's questions or its client's (staff added or archived one): hand the parent the live list.
  const liveQuestions = shown ? askedOf(shown) : null;
  useEffect(() => {
    if (shown && value && askedOf(value) !== liveQuestions) onChange(shown);
  }, [shown, value, liveQuestions, onChange]);
  if (!showPicker) return null;

  return (
    <>
      <Field id="requirement" name="requirementId" label="Requirement" required={!optional} hint={hint}>
        {showSearch && (
          <Input
            type="search"
            aria-label="Search your requirements"
            placeholder="Search job title or location"
            value={search.typed}
            onChange={(event) => search.setTyped(event.target.value)}
            // Enter in the search box must not submit the form.
            onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
          />
        )}
        <Select
          value={shown?.id ?? (optional ? NO_REQUIREMENT : "")}
          onValueChange={(id) => {
            onChange(choices.find((choice) => choice.id === id) ?? null);
            onAnswers({});
          }}
        >
          <SelectTrigger id="requirement" className="w-full">
            <SelectValue placeholder="Choose" />
          </SelectTrigger>
          <SelectContent>
            {optional && <SelectItem value={NO_REQUIREMENT}>No specific requirement</SelectItem>}
            {choices.map((choice) => (
              <SelectItem key={choice.id} value={choice.id}>
                {choice.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {shown && <RequiredFieldsNote fields={shown.requiredFields} lead="Required when submitting" />}
      {shown && shown.questions.length > 0 && (
        <fieldset className="grid min-w-0 gap-3 rounded-md border p-3">
          <legend className="px-1 text-sm font-medium">Questions for this requirement</legend>
          {shown.questions.map((q) => (
            <Field key={q.id} id={`q-${q.id}`} label={q.text} required={q.mandatory}>
              {q.type === "YES_NO" ? (
                <Select value={answers[q.id] ?? ""} onValueChange={(next) => onAnswers({ ...answers, [q.id]: next })}>
                  <SelectTrigger id={`q-${q.id}`} className="w-full">
                    <SelectValue placeholder="Choose" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="YES">Yes</SelectItem>
                    <SelectItem value="NO">No</SelectItem>
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  id={`q-${q.id}`}
                  inputMode={q.type === "NUMBER" ? "decimal" : undefined}
                  autoComplete="off"
                  maxLength={500}
                  value={answers[q.id] ?? ""}
                  onChange={(event) => onAnswers({ ...answers, [q.id]: event.target.value })}
                />
              )}
            </Field>
          ))}
          {questionError && (
            <p role="alert" className="text-xs text-danger">
              {questionError}
            </p>
          )}
        </fieldset>
      )}
      {shown && (
        <ClientFieldInputs
          idPrefix="vendor"
          fields={shown.clientFields}
          answers={clientAnswers}
          errors={showClientErrors ? clientFieldErrors(shown.clientFields, clientAnswers) : {}}
          onChange={(id, text) => onClientAnswers({ ...clientAnswers, [id]: text })}
        />
      )}
      {shown && onCustomTexts && (
        <CustomFieldInputs
          fields={shown.requiredCustomFields.map((f) => ({ ...f, requiredAtSubmission: true }))}
          texts={customTexts}
          errors={customErrors}
          onChange={(id, text) => onCustomTexts({ ...customTexts, [id]: text })}
        />
      )}
    </>
  );
}
