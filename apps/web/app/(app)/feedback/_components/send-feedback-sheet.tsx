"use client";

import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { useSendFeedback } from "./queries";

/** A recruiter's end-of-day update, one per day. */
export function SendFeedbackSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Send today&apos;s feedback</SheetTitle>
          <SheetDescription>Your team lead reads it and may reply. You can send one update a day.</SheetDescription>
        </SheetHeader>
        {open && <SendForm onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function SendForm({ onDone }: { onDone: () => void }) {
  const send = useSendFeedback();

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = String(new FormData(event.currentTarget).get("body") ?? "");
    send.mutate(
      { body },
      {
        onSuccess: () => {
          toast.success("Feedback sent to your team lead.");
          onDone();
        },
      },
    );
  };

  return (
    <form className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2 px-4">
        <Label htmlFor="feedback-body">
          Today&apos;s update
          <span className="text-danger" aria-hidden>
            *
          </span>
        </Label>
        <Textarea
          id="feedback-body"
          name="body"
          required
          maxLength={2000}
          rows={8}
          placeholder="Calls made, CVs submitted, interviews set, anything blocking you."
          aria-describedby={send.isError ? "feedback-error" : undefined}
        />
        {send.isError && (
          <p id="feedback-error" role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
            {errorMessage(send.error)}
          </p>
        )}
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={send.isPending}>
          {send.isPending ? "Sending…" : "Send feedback"}
        </Button>
      </SheetFooter>
    </form>
  );
}
