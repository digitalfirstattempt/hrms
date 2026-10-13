"use client";

import { toast } from "sonner";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useSendFeedback } from "./queries";

/** A recruiter's end-of-day update, one per day. */
export function SendFeedbackSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Send today&apos;s feedback</SheetTitle>
          <SheetDescription>Your team lead or manager reads it and may reply. You can send one update a day.</SheetDescription>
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
          toast.success("Feedback sent.");
          onDone();
        },
      },
    );
  };

  return (
    <Form error={send.error} className="flex flex-1 flex-col" onSubmit={onSubmit}>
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
        <FormErrorNote id="feedback-error" />
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={send.isPending}>
          {send.isPending ? "Sending…" : "Send feedback"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
