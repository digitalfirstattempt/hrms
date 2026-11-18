"use client";

import { JOB_CAPACITY_MAX, JOB_CAPACITY_MIN } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/api/errors";
import { useSetJobCapacity } from "./queries";

type Person = { id: string; name: string; ownCapacity: number | null };

/**
 * Sets one person's own workload capacity (T-2070, Owner and Manager): the open jobs they are meant to work at once. Left empty,
 * they use the agency's capacity, which the Owner sets in Settings > Configuration. The API checks the range and who may set it.
 */
export function JobCapacityDialog({ person, agencyCapacity, onClose }: { person: Person | null; agencyCapacity: number; onClose: () => void }) {
  return (
    <Dialog open={person !== null} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent>{person && <CapacityForm key={person.id} person={person} agencyCapacity={agencyCapacity} onClose={onClose} />}</DialogContent>
    </Dialog>
  );
}

function CapacityForm({ person, agencyCapacity, onClose }: { person: Person; agencyCapacity: number; onClose: () => void }) {
  const save = useSetJobCapacity();
  const [value, setValue] = useState(person.ownCapacity === null ? "" : String(person.ownCapacity));
  const [error, setError] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = value.trim();
    const capacity = text === "" ? null : Number(text);
    if (capacity !== null && (!Number.isInteger(capacity) || capacity < JOB_CAPACITY_MIN || capacity > JOB_CAPACITY_MAX)) {
      setError(`Enter a whole number from ${JOB_CAPACITY_MIN} to ${JOB_CAPACITY_MAX}, or leave it empty.`);
      return;
    }
    setError(null);
    save.mutate(
      { userId: person.id, capacity },
      {
        onSuccess: (saved) => {
          toast.success(`${person.name} now works up to ${saved.capacity} open jobs.`);
          onClose();
        },
        onError: (e) => setError(errorMessage(e)),
      },
    );
  };

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Capacity of {person.name}</DialogTitle>
        <DialogDescription>The open jobs they are meant to work at once. Leave it empty to use the agency&apos;s {agencyCapacity}.</DialogDescription>
      </DialogHeader>
      <Field id="capacity" label="Open jobs at once" error={error} hint={`From ${JOB_CAPACITY_MIN} to ${JOB_CAPACITY_MAX}.`}>
        <Input
          id="capacity"
          inputMode="numeric"
          value={value}
          placeholder={String(agencyCapacity)}
          onChange={(e) => setValue(e.target.value)}
          className="tabular"
        />
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </form>
  );
}
