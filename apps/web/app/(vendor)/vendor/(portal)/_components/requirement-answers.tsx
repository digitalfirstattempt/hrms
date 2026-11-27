"use client";

import { useEffect } from "react";
import { RequiredFieldsNote } from "@/components/patterns/required-fields-note";
import { Field } from "@/components/patterns/field";
import { useSettledSearch } from "@/components/patterns/option-picker";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { requirementLabel, withSelected } from "./format";
import { type AssignedRequirement, PICKER_SIZE, useRequirementChoices } from "./queries";

export type Question = AssignedRequirement["prescreenQuestions"][number];
/** `job` is the assigned requirement itself: the submit wizard pins its client, location and salary (T-2375). */
export type Choice = { id: string; label: string; questions: Question[]; requiredFields: string[]; job: AssignedRequirement };

/** The picker's value for "none": a Select item cannot have an empty value. */
const NO_REQUIREMENT = "none";

export type Answers = Record<string, string>;

/** An assigned requirement as a picker choice: its label, questions and required fields. */
export function toChoice(item: AssignedRequirement): Choice {
  return { id: item.id, label: requirementLabel(item), questions: item.prescreenQuestions, requiredFields: item.requiredSubmissionFields, job: item };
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
}: {
  value: Choice | null;
  onChange: (choice: Choice | null) => void;
  answers: Answers;
  onAnswers: (answers: Answers) => void;
  questionError?: string | null;
  optional?: boolean;
  hint?: string;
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
  // A refetch can change the chosen requirement's questions (staff added or archived one): hand the parent the live list.
  const liveQuestions = shown ? JSON.stringify(shown.questions) : null;
  useEffect(() => {
    if (shown && value && JSON.stringify(value.questions) !== liveQuestions) onChange(shown);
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
    </>
  );
}
