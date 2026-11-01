"use client";

import { MAX_TEAM_TARGET } from "@fa/shared";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatMonth } from "@/lib/datetime";
import { useSetTeamTarget, type TeamRow } from "./queries";

/** Set one team's submissions and joinings targets for a month. A target of 0 means none. */
export function TeamTargetSheet({ row, month, onOpenChange }: { row: TeamRow | null; month: string; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={row !== null} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Set team target</SheetTitle>
          <SheetDescription>{row ? `${row.teamLead.name}'s team, ${formatMonth(month)}` : "Team targets for one month."}</SheetDescription>
        </SheetHeader>
        {row && <TeamTargetForm key={`${row.teamLead.id}-${month}`} row={row} month={month} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

/** A whole number from a number input; empty is 0 (no target). The input's min and max catch the rest. */
function wholeOrZero(text: FormDataEntryValue | null) {
  const value = String(text ?? "").trim();
  return value === "" ? 0 : Number(value);
}

function TeamTargetForm({ row, month, onDone }: { row: TeamRow; month: string; onDone: () => void }) {
  const save = useSetTeamTarget();

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    save.mutate(
      {
        teamLeadId: row.teamLead.id,
        month,
        submissionsTarget: wholeOrZero(data.get("submissionsTarget")),
        joiningsTarget: wholeOrZero(data.get("joiningsTarget")),
      },
      {
        onSuccess: () => {
          toast.success(`Team target saved for ${row.teamLead.name}.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={save.error} className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <Field id="teamSubmissionsTarget" label="Team submissions target" hint="Candidates the whole team puts forward this month. Leave 0 for no target.">
          <Input id="teamSubmissionsTarget" name="submissionsTarget" type="number" inputMode="numeric" min={0} max={MAX_TEAM_TARGET} step={1} defaultValue={row.submissionsTarget} />
        </Field>
        <Field id="teamJoiningsTarget" label="Team joinings target" hint="Candidates of the team who join this month. Leave 0 for no target.">
          <Input id="teamJoiningsTarget" name="joiningsTarget" type="number" inputMode="numeric" min={0} max={MAX_TEAM_TARGET} step={1} defaultValue={row.joiningsTarget} />
        </Field>
        <FormErrorNote />
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save team target"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
