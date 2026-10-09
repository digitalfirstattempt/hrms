import { FEEDBACK_STATUS_LABEL } from "@fa/shared";
import { CornerDownRight } from "lucide-react";
import type { ReactNode } from "react";
import { StatusBadge } from "@/components/patterns/status-badge";
import { formatBusinessDate, formatDateTime } from "@/lib/datetime";
import type { Feedback } from "./queries";

/** One day's feedback: who and when, the update, its review status and the reviewer's reply. */
export function FeedbackCard({ feedback, showAuthor, action }: { feedback: Feedback; showAuthor: boolean; action?: ReactNode }) {
  const reviewed = feedback.reviewedAt !== null;
  return (
    <article className="grid gap-3 rounded-xl border bg-card p-4">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          {showAuthor && <p className="font-medium">{feedback.author.name}</p>}
          <p className="text-xs text-muted-foreground">
            <time dateTime={feedback.date}>{formatBusinessDate(feedback.date)}</time>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge tone={reviewed ? "success" : "warning"}>{FEEDBACK_STATUS_LABEL[reviewed ? "REVIEWED" : "PENDING"]}</StatusBadge>
          {action}
        </div>
      </header>
      <p className="text-sm break-words whitespace-pre-line">{feedback.body}</p>
      {feedback.reviewedAt && (
        <div className="flex gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
          <CornerDownRight className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">
              Reviewed by {feedback.reviewedBy?.name ?? "your reviewer"} · {formatDateTime(feedback.reviewedAt)}
            </p>
            {feedback.reply && <p className="mt-1 break-words whitespace-pre-line">{feedback.reply}</p>}
          </div>
        </div>
      )}
    </article>
  );
}
