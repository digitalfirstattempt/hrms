"use client";

import { toast } from "sonner";
import { useState } from "react";
import { ASSET_TYPE_LABEL } from "@fa/shared";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { todayInIndia } from "@/lib/datetime";
import { useTakeBackAsset, type AssetAssignment } from "./queries";

/** "Take back" an asset a person holds: the day it came back, today unless changed. The API checks the day (not before it was given out, not in the future). */
export function TakeBackDialog({
  employeeId,
  employeeName,
  assignment,
  onOpenChange,
}: {
  employeeId: string;
  employeeName: string;
  assignment: AssetAssignment | null;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={assignment !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Take back {assignment ? `${ASSET_TYPE_LABEL[assignment.asset.type].toLowerCase()} ${assignment.asset.tag}` : "asset"}?</DialogTitle>
          <DialogDescription>It leaves {employeeName}&apos;s list of things they hold and goes back to stock. The history is kept.</DialogDescription>
        </DialogHeader>
        {assignment && <TakeBackForm key={assignment.id} employeeId={employeeId} assignment={assignment} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function TakeBackForm({ employeeId, assignment, onDone }: { employeeId: string; assignment: AssetAssignment; onDone: () => void }) {
  const takeBack = useTakeBackAsset();
  const today = todayInIndia();
  const [day, setDay] = useState(today);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    takeBack.mutate(
      { employeeId, assignmentId: assignment.id, returnedOn: day || undefined },
      {
        onSuccess: () => {
          toast.success(`${assignment.asset.tag} is back in stock.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={takeBack.error} className="grid gap-4" onSubmit={onSubmit}>
      <Field id="returnedOn" label="Taken back on" required>
        <Input id="returnedOn" name="returnedOn" type="date" required value={day} min={assignment.fromDate} max={today} onChange={(event) => setDay(event.target.value)} />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={takeBack.isPending}>
          {takeBack.isPending ? "Saving…" : "Take back"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
