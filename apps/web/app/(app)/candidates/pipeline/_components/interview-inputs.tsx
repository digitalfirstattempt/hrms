"use client";

import { INTERVIEW_MODE_LABEL, INTERVIEW_MODES, type InterviewMode } from "@fa/shared";
import { Field } from "@/components/patterns/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { todayInIndia } from "@/lib/datetime";

export type InterviewValue = { day: string; time: string; mode: InterviewMode | "" };

/**
 * The optional round 1 of a new submission (T-2157): a date, a time in India (empty = not known yet) and the mode.
 * Add to pipeline and the add-candidate wizard's Interested choice (T-2442) share it; `idPrefix` keeps the ids apart.
 */
export function InterviewInputs({
  idPrefix,
  value,
  onChange,
  error,
}: {
  idPrefix: string;
  value: InterviewValue;
  onChange: (next: Partial<InterviewValue>) => void;
  error?: string;
}) {
  return (
    <fieldset className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <legend className="mb-2 text-sm font-medium">Interview (optional)</legend>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
        <Field id={`${idPrefix}-interview-day`} label="Interview date" hint="Schedules round 1 with this submission." error={error}>
          <Input id={`${idPrefix}-interview-day`} type="date" min={todayInIndia()} value={value.day} onChange={(event) => onChange({ day: event.target.value })} />
        </Field>
        <Field id={`${idPrefix}-interview-time`} label="Time (India)" hint="Leave empty if not known yet.">
          <Input id={`${idPrefix}-interview-time`} type="time" value={value.time} onChange={(event) => onChange({ time: event.target.value })} />
        </Field>
      </div>
      <Field id={`${idPrefix}-interview-mode`} label="Mode">
        <Select value={value.mode || "none"} onValueChange={(v) => onChange({ mode: INTERVIEW_MODES.find((m) => m === v) ?? "" })}>
          <SelectTrigger id={`${idPrefix}-interview-mode`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Not recorded</SelectItem>
            {INTERVIEW_MODES.map((m) => (
              <SelectItem key={m} value={m}>
                {INTERVIEW_MODE_LABEL[m]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
    </fieldset>
  );
}
