"use client";

import { SHIFT_NAME_MAX } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useCreateShift, useUpdateShift, type Shift } from "./shift-queries";

/** Add or edit a named shift (T-422, D-082). `shift` null with `open` = add. */
export function ShiftDialog({ open, shift, onOpenChange }: { open: boolean; shift: Shift | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>{open && <ShiftForm key={shift?.id ?? "new"} shift={shift} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function ShiftForm({ shift, onDone }: { shift: Shift | null; onDone: () => void }) {
  const create = useCreateShift();
  const update = useUpdateShift();
  const mutation = shift ? update : create;

  const [name, setName] = useState(shift?.name ?? "");
  const [start, setStart] = useState(shift?.shiftStart ?? "09:30");
  const [end, setEnd] = useState(shift?.shiftEnd ?? "18:30");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!name.trim()) found.name = "Enter a name.";
    if (!start) found.shiftStart = "Enter the start time.";
    if (!end) found.shiftEnd = "Enter the end time.";
    if (start && start === end) found.shiftEnd = "A shift can't start and end at the same time.";
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    const body = { name: name.trim(), shiftStart: start, shiftEnd: end };
    const done = () => {
      toast.success(shift ? "Shift saved." : "Shift added.");
      onDone();
    };
    if (shift) update.mutate({ id: shift.id, body }, { onSuccess: done });
    else create.mutate(body, { onSuccess: done });
  };

  return (
    <Form error={mutation.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>{shift ? "Edit shift" : "Add shift"}</DialogTitle>
        <DialogDescription>
          India time. An end before the start is an overnight shift. Changing a shift does not change people who already have it.
        </DialogDescription>
      </DialogHeader>
      <Field id="name" label="Name" required error={errors.name}>
        <Input id="name" value={name} maxLength={SHIFT_NAME_MAX} onChange={(event) => setName(event.target.value)} placeholder="Morning" />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="shiftStart" label="Starts" required error={errors.shiftStart}>
          <Input id="shiftStart" type="time" value={start} onChange={(event) => setStart(event.target.value)} />
        </Field>
        <Field id="shiftEnd" label="Ends" required error={errors.shiftEnd}>
          <Input id="shiftEnd" type="time" value={end} onChange={(event) => setEnd(event.target.value)} />
        </Field>
      </div>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
