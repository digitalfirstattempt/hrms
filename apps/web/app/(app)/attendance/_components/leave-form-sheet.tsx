"use client";

import { MAX_LEAVE_DAYS } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field, invalidProps } from "@/components/patterns/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { todayInIndia } from "@/lib/datetime";
import { leaveCode } from "./format";
import { useCreateLeave } from "./queries";

/** "Ask for leave" in a right-hand sheet. It stays pending until the person's manager (or the Owner) decides. */
export function LeaveFormSheet({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (open: boolean) => void; onDone: () => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Ask for leave</SheetTitle>
          <SheetDescription>Whole days, first and last included, up to {MAX_LEAVE_DAYS} at a time. Your manager approves it.</SheetDescription>
        </SheetHeader>
        {open && (
          <LeaveForm
            onClose={() => onOpenChange(false)}
            onSaved={() => {
              onOpenChange(false);
              onDone();
            }}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function LeaveForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const create = useCreateLeave();
  const [start, setStart] = useState(todayInIndia());
  const [end, setEnd] = useState(start);
  const [endError, setEndError] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
    // `YYYY-MM-DD` strings compare in date order.
    const badEnd = end < start;
    setEndError(badEnd ? "The last day must be on or after the first day." : null);
    if (badEnd) return;
    create.mutate(
      { startDate: start, endDate: end, reason },
      {
        onSuccess: (leave) => {
          toast.success(`Leave ${leaveCode(leave.code)} sent for approval.`);
          onSaved();
        },
      },
    );
  };

  return (
    <form className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="startDate" label="First day" required>
            <Input
              id="startDate"
              name="startDate"
              type="date"
              required
              value={start}
              onChange={(e) => {
                setStart(e.target.value);
                // Keep the range valid: a first day after the last day moves the last day with it.
                if (e.target.value > end) setEnd(e.target.value);
              }}
            />
          </Field>
          <Field id="endDate" label="Last day" required error={endError}>
            <Input
              id="endDate"
              name="endDate"
              type="date"
              required
              value={end}
              min={start}
              onChange={(e) => setEnd(e.target.value)}
              {...invalidProps("endDate", endError)}
            />
          </Field>
        </div>
        <Field id="reason" label="Reason" required>
          <Textarea id="reason" name="reason" required maxLength={500} placeholder="Family function, doctor's appointment" />
        </Field>
        {create.isError && (
          <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
            {errorMessage(create.error)}
          </p>
        )}
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? "Sending…" : "Ask for leave"}
        </Button>
      </SheetFooter>
    </form>
  );
}
