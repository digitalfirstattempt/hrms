"use client";

import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { todayInKolkata } from "@/lib/dates";
import { useCreateFollowUp } from "./queries";

/** "Add follow-up": a call or WhatsApp reminder for yourself, due on a date. */
export function FollowUpSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Add follow-up</SheetTitle>
          <SheetDescription>A call or WhatsApp message you need to make on a date.</SheetDescription>
        </SheetHeader>
        {open && <FollowUpForm onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function FollowUpForm({ onDone }: { onDone: () => void }) {
  const create = useCreateFollowUp();

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "");
    create.mutate(
      { title: text("title"), notes: text("notes") || null, dueDate: text("dueDate") },
      {
        onSuccess: () => {
          toast.success("Follow-up added.");
          onDone();
        },
      },
    );
  };

  return (
    <form className="flex flex-1 flex-col" onSubmit={onSubmit} aria-describedby={create.isError ? "follow-up-error" : undefined}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <div className="grid gap-2">
          <Label htmlFor="title">
            Who and why
            <span className="text-danger" aria-hidden>
              *
            </span>
          </Label>
          <Input id="title" name="title" required maxLength={200} autoComplete="off" placeholder="Call Deepa about the interview" />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="dueDate">
            Follow up on
            <span className="text-danger" aria-hidden>
              *
            </span>
          </Label>
          <Input id="dueDate" name="dueDate" type="date" required defaultValue={todayInKolkata()} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="notes">Notes</Label>
          <Textarea id="notes" name="notes" rows={3} maxLength={2000} placeholder="Phone number, what to ask" />
        </div>
        {create.isError && (
          <p id="follow-up-error" role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
            {errorMessage(create.error)}
          </p>
        )}
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? "Saving…" : "Add follow-up"}
        </Button>
      </SheetFooter>
    </form>
  );
}
