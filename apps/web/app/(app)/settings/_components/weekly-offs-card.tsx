"use client";

import { WEEKDAY_LABEL } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useSetWeeklyOffs, useWeeklyOffs, type WeeklyOffs } from "./leave-policy-queries";

/** Monday first, as the attendance calendar is; the stored numbers are 0 = Sunday to 6 = Saturday. */
const ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

export function WeeklyOffsCard() {
  const { data, error, isPending, refetch } = useWeeklyOffs();
  return (
    <div className="rounded-xl border bg-card p-4">
      <h3 className="text-base font-semibold">Weekly offs</h3>
      <p className="mt-1 text-sm text-muted-foreground">Days of the week that are off for everyone. They are not counted as leave.</p>
      <div className="mt-3">
        {error ? <LoadError error={error} compact onRetry={() => void refetch()} /> : isPending ? <Skeleton className="h-16" /> : <WeeklyOffsForm key={data.updatedAt ?? "default"} current={data} />}
      </div>
    </div>
  );
}

function WeeklyOffsForm({ current }: { current: WeeklyOffs }) {
  const save = useSetWeeklyOffs();
  const [days, setDays] = useState<number[]>(current.days);
  const dirty = [...days].sort().join() !== [...current.days].sort().join();
  const toggle = (day: number) => setDays((prev) => (prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]));

  return (
    <Form
      error={save.error}
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate(days, { onSuccess: () => toast.success("Weekly offs saved.") });
      }}
    >
      <fieldset className="grid gap-3">
        <legend className="sr-only">Weekly off days</legend>
        <div className="flex flex-wrap gap-2">
          {ORDER.map((day) => (
            <label key={day} className="flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary-soft has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
              <input type="checkbox" className="size-4 accent-primary" checked={days.includes(day)} onChange={() => toggle(day)} />
              {WEEKDAY_LABEL[day]}
            </label>
          ))}
        </div>
        <FormErrorNote />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={!dirty || days.length === 7 || save.isPending}>
            {save.isPending ? "Saving…" : "Save"}
          </Button>
          <p className="text-xs text-muted-foreground">
            {days.length === 7
              ? "At least one day of the week must be a working day."
              : current.updatedAt && current.updatedBy
                ? `Set by ${current.updatedBy.name} on ${formatDateTimeWithYear(current.updatedAt)}.`
                : "Never changed. Sunday is off until you set it."}
          </p>
        </div>
      </fieldset>
    </Form>
  );
}
