import { Check, MessageSquareWarning, X } from "lucide-react";
import { Button } from "@/components/ui/button";

export type Decision = "changes" | "reject" | "approve";

/**
 * The decision bar of a record under review (PT-11, T-2385, D-22385): Request changes, Reject and a green Approve.
 * A button shows only when its handler is passed (the API's `can*` flags decide that); none passed, no bar. While
 * `pending` names a decision, that button says so and every button is disabled. Sticky at the bottom on a phone.
 * Each handler normally opens the PT-10 dialog that asks for the reason or confirmation.
 */
export function DecisionBar({
  onRequestChanges,
  onReject,
  onApprove,
  pending,
}: {
  onRequestChanges?: () => void;
  onReject?: () => void;
  onApprove?: () => void;
  pending?: Decision | null;
}) {
  if (!onRequestChanges && !onReject && !onApprove) return null;
  const busy = Boolean(pending);
  return (
    <div
      role="group"
      aria-label="Decision"
      className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-end gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur sm:static sm:mx-0 sm:rounded-xl sm:border sm:bg-card"
    >
      {onRequestChanges && (
        <Button variant="outline" onClick={onRequestChanges} disabled={busy}>
          <MessageSquareWarning aria-hidden="true" />
          {pending === "changes" ? "Sending…" : "Request changes"}
        </Button>
      )}
      {onReject && (
        <Button variant="destructive" onClick={onReject} disabled={busy}>
          <X aria-hidden="true" />
          {pending === "reject" ? "Rejecting…" : "Reject"}
        </Button>
      )}
      {onApprove && (
        <Button onClick={onApprove} disabled={busy} className="bg-success text-background hover:bg-success/90">
          <Check aria-hidden="true" />
          {pending === "approve" ? "Approving…" : "Approve"}
        </Button>
      )}
    </div>
  );
}
