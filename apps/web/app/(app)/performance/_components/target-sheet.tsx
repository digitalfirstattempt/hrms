"use client";

import { MAX_DAILY_TARGET, MAX_MONTHLY_TARGET } from "@fa/shared";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatMonth } from "@/lib/datetime";
import { useSetTarget, type LeaderboardRow } from "./queries";

/** Set one recruiter's submissions and joinings targets for a month. A target of 0 means none. */
export function TargetSheet({ row, month, onOpenChange }: { row: LeaderboardRow | null; month: string; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={row !== null} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Set targets</SheetTitle>
          <SheetDescription>{row ? `${row.name}, ${formatMonth(month)}` : "Targets for one month."}</SheetDescription>
        </SheetHeader>
        {row && <TargetForm key={`${row.userId}-${month}`} row={row} month={month} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

/** A whole number from a number input; empty is 0 (no target). The input's min and max catch the rest. */
function wholeOrZero(text: FormDataEntryValue | null) {
  const value = String(text ?? "").trim();
  return value === "" ? 0 : Number(value);
}

function TargetForm({ row, month, onDone }: { row: LeaderboardRow; month: string; onDone: () => void }) {
  const save = useSetTarget();

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    save.mutate(
      {
        userId: row.userId,
        month,
        submissionsTarget: wholeOrZero(data.get("submissionsTarget")),
        joiningsTarget: wholeOrZero(data.get("joiningsTarget")),
        dailySubmissionsTarget: wholeOrZero(data.get("dailySubmissionsTarget")),
        dailyJoiningsTarget: wholeOrZero(data.get("dailyJoiningsTarget")),
      },
      {
        onSuccess: () => {
          toast.success(`Targets saved for ${row.name}.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={save.error} className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <Field id="submissionsTarget" label="Submissions target" hint="Candidates put forward this month. Leave 0 for no target.">
          <Input id="submissionsTarget" name="submissionsTarget" type="number" inputMode="numeric" min={0} max={MAX_MONTHLY_TARGET} step={1} defaultValue={row.submissionsTarget} />
        </Field>
        <Field id="joiningsTarget" label="Joinings target" hint="Candidates who join this month. Leave 0 for no target.">
          <Input id="joiningsTarget" name="joiningsTarget" type="number" inputMode="numeric" min={0} max={MAX_MONTHLY_TARGET} step={1} defaultValue={row.joiningsTarget} />
        </Field>
        <Field id="dailySubmissionsTarget" label="Daily submissions target" hint="Candidates put forward each day of the month. Leave 0 for no daily goal.">
          <Input id="dailySubmissionsTarget" name="dailySubmissionsTarget" type="number" inputMode="numeric" min={0} max={MAX_DAILY_TARGET} step={1} defaultValue={row.dailySubmissionsTarget} />
        </Field>
        <Field id="dailyJoiningsTarget" label="Daily joinings target" hint="Candidates who join each day of the month. Leave 0 for no daily goal.">
          <Input id="dailyJoiningsTarget" name="dailyJoiningsTarget" type="number" inputMode="numeric" min={0} max={MAX_DAILY_TARGET} step={1} defaultValue={row.dailyJoiningsTarget} />
        </Field>
        <FormErrorNote />
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save targets"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
