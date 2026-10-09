"use client";

import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate } from "@/lib/datetime";
import { useReviewFeedback, type Feedback } from "./queries";

/** A reviewer (TL, Manager or Owner) reads a recruiter's update and marks it reviewed, with an optional reply. */
export function ReviewFeedbackSheet({ feedback, onOpenChange }: { feedback: Feedback | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={feedback !== null} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Review feedback</SheetTitle>
          <SheetDescription>
            {feedback ? `${feedback.author.name}, ${formatBusinessDate(feedback.date)}` : "Read the update and reply if you need to."}
          </SheetDescription>
        </SheetHeader>
        {feedback && <ReviewForm key={feedback.id} feedback={feedback} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function ReviewForm({ feedback, onDone }: { feedback: Feedback; onDone: () => void }) {
  const review = useReviewFeedback();

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const reply = String(new FormData(event.currentTarget).get("reply") ?? "").trim();
    review.mutate(
      { id: feedback.id, body: { reply: reply || null } },
      {
        onSuccess: () => {
          toast.success(`${feedback.author.name}'s feedback is marked reviewed.`);
          onDone();
        },
      },
    );
  };

  return (
    <form className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <p className="rounded-lg bg-muted px-3 py-2 text-sm break-words whitespace-pre-line">{feedback.body}</p>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <Label htmlFor="feedback-reply">Reply</Label>
          <Textarea
            id="feedback-reply"
            name="reply"
            maxLength={2000}
            rows={5}
            placeholder="Optional. They see it under their update."
            aria-describedby={review.isError ? "review-error" : undefined}
          />
        </div>
        {review.isError && (
          <p id="review-error" role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
            {errorMessage(review.error)}
          </p>
        )}
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={review.isPending}>
          {review.isPending ? "Saving…" : "Mark reviewed"}
        </Button>
      </SheetFooter>
    </form>
  );
}
