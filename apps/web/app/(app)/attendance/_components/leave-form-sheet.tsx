"use client";

import { MAX_LEAVE_DAYS } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { todayInIndia } from "@/lib/datetime";
import { balanceLabel, leaveCode } from "./format";
import { useCreateLeave, useLeaveBalances } from "./queries";

/** "Ask for leave" in a right-hand sheet. It stays pending until the person's manager (or the Owner) decides. */
export function LeaveFormSheet({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (open: boolean) => void; onDone: () => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Ask for leave</SheetTitle>
          <SheetDescription>First and last day included, up to {MAX_LEAVE_DAYS} at a time; the first or last day can be a half day. Weekly offs and holidays are not counted. Your manager approves it.</SheetDescription>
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
  const balances = useLeaveBalances();
  const [typeId, setTypeId] = useState<string | null>(null);
  // One leave type in use is chosen for the person; with several they pick.
  const types = balances.data?.items ?? [];
  const chosen = types.find((b) => b.leaveType.id === (typeId ?? (types.length === 1 ? types[0].leaveType.id : ""))) ?? null;
  const [start, setStart] = useState(todayInIndia());
  const [end, setEnd] = useState(start);
  const [startHalf, setStartHalf] = useState(false);
  const [endHalf, setEndHalf] = useState(false);
  const [endError, setEndError] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
    // `YYYY-MM-DD` strings compare in date order.
    const badEnd = end < start;
    setEndError(badEnd ? "The last day must be on or after the first day." : null);
    if (badEnd || !chosen) return;
    create.mutate(
      { leaveTypeId: chosen.leaveType.id, startDate: start, endDate: end, startHalf, endHalf: end !== start && endHalf, reason },
      {
        onSuccess: (leave) => {
          toast.success(`Leave ${leaveCode(leave.code)} sent for approval.`);
          onSaved();
        },
      },
    );
  };

  return (
    <Form error={create.error} className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <Field
          id="leaveTypeId"
          label="Leave type"
          required
          hint={chosen ? balanceLabel(chosen) : undefined}
          error={balances.isSuccess && types.length === 0 ? "No leave type is in use yet. Ask the Owner to add one in Settings." : balances.isError ? "Could not load the leave types. Close and try again." : null}
        >
          {balances.isPending ? (
            <Skeleton className="h-9" />
          ) : (
            <Select value={chosen?.leaveType.id ?? ""} onValueChange={setTypeId}>
              <SelectTrigger id="leaveTypeId" className="w-full">
                <SelectValue placeholder="Choose a leave type" />
              </SelectTrigger>
              <SelectContent>
                {types.map((b) => (
                  <SelectItem key={b.leaveType.id} value={b.leaveType.id}>
                    {b.leaveType.name}
                    {b.leaveType.paid ? "" : " (unpaid)"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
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
        <div className="flex flex-col gap-2">
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" name="startHalf" className="size-4 accent-primary" checked={startHalf} onChange={(e) => setStartHalf(e.target.checked)} />
            {end === start ? "Half day only (0.5 day)" : "First day is a half day"}
          </label>
          {end !== start && (
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" name="endHalf" className="size-4 accent-primary" checked={endHalf} onChange={(e) => setEndHalf(e.target.checked)} />
              Last day is a half day
            </label>
          )}
        </div>
        <Field id="reason" label="Reason" required>
          <Textarea id="reason" name="reason" required maxLength={500} placeholder="Family function, doctor's appointment" />
        </Field>
        <FormErrorNote />
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={create.isPending || !chosen}>
          {create.isPending ? "Sending…" : "Ask for leave"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
