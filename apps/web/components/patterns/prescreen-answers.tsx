"use client";

import { MAX_PRESCREEN_QUESTIONS, PRESCREEN_ANSWER_MAX } from "@fa/shared";
import { useQuery } from "@tanstack/react-query";
import { Field } from "@/components/patterns/field";
import { LoadError } from "@/components/patterns/load-error";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type PrescreenQuestion = components["schemas"]["PrescreenQuestionResponse"];

/**
 * A requirement's live pre-screening questions (`GET /requirements/:id/prescreen-questions`, T-888). Under the
 * `requirements` slug, so any requirement save refreshes it. `requirementId` null waits for a choice.
 */
export function usePrescreenQuestions(requirementId: string | null) {
  return useQuery({
    queryKey: ["requirements", "prescreen", requirementId],
    queryFn: () =>
      unwrap(
        api.GET("/requirements/{requirementId}/prescreen-questions", {
          params: { path: { requirementId: requirementId ?? "" }, query: { pageSize: MAX_PRESCREEN_QUESTIONS } },
        }),
      ),
    enabled: requirementId !== null,
  });
}

/** The first mandatory question the answers leave blank, or null. */
export function firstUnanswered(questions: PrescreenQuestion[], answers: Record<string, string>): PrescreenQuestion | null {
  return questions.find((q) => q.mandatory && !(answers[q.id] ?? "").trim()) ?? null;
}

/**
 * The questions of the chosen requirement with an input each, in "Add to pipeline" (T-888). The recruiter sees no answer key.
 * Yes or no is two radio buttons, a number a number box, anything else text. `answers` is keyed by question id.
 */
export function PrescreenAnswers({
  requirementId,
  answers,
  onChange,
  showErrors,
}: {
  requirementId: string | null;
  answers: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
  /** After a submit attempt: mark the mandatory questions still blank. */
  showErrors: boolean;
}) {
  const { data, error, isPending } = usePrescreenQuestions(requirementId);
  if (requirementId === null) return null;
  if (error) return <LoadError error={error} compact />;
  if (isPending) return <Skeleton className="h-16" />;
  if (data.items.length === 0) return null;

  const set = (id: string, value: string) => onChange({ ...answers, [id]: value });

  return (
    <fieldset className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <legend className="text-sm font-semibold">Pre-screening</legend>
      {data.items.map((q) => {
        const id = `prescreen-${q.id}`;
        const value = answers[q.id] ?? "";
        const error = showErrors && q.mandatory && !value.trim() ? "Answer this question." : null;
        return (
          <Field key={q.id} id={id} label={q.text} required={q.mandatory} error={error}>
            {q.type === "YES_NO" ? (
              <div id={id} role="radiogroup" aria-labelledby={`${id}-label`} className="flex gap-4">
                {(["YES", "NO"] as const).map((option) => (
                  <label key={option} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name={id}
                      className="size-4 accent-primary"
                      checked={value === option}
                      onChange={() => set(q.id, option)}
                    />
                    {option === "YES" ? "Yes" : "No"}
                  </label>
                ))}
              </div>
            ) : (
              <Input
                id={id}
                type={q.type === "NUMBER" ? "number" : "text"}
                inputMode={q.type === "NUMBER" ? "decimal" : undefined}
                maxLength={PRESCREEN_ANSWER_MAX}
                value={value}
                onChange={(e) => set(q.id, e.target.value)}
                autoComplete="off"
                className={q.type === "NUMBER" ? "tabular" : undefined}
              />
            )}
          </Field>
        );
      })}
    </fieldset>
  );
}
