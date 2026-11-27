import Image from "next/image";
import { Check, Download, Eye, FileText, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

export type DocumentReviewStatus = "pending" | "verified" | "rejected";

export const DOCUMENT_STATUS_LABEL: Record<DocumentReviewStatus, string> = {
  pending: "Pending review",
  verified: "Verified",
  rejected: "Rejected",
};

const DOCUMENT_STATUS_TONE: Record<DocumentReviewStatus, Tone> = {
  pending: "warning",
  verified: "success",
  rejected: "danger",
};

type DocumentCardProps = {
  name: string;
  /** Marks the name with "*". */
  required?: boolean;
  /** Already masked by the API ("XXXX XXXX 1234"); the card never masks. */
  maskedNumber?: string | null;
  status: DocumentReviewStatus;
  /** An image preview; a file icon shows without it. */
  thumbnailUrl?: string | null;
  onView?: () => void;
  onDownload?: () => void;
  /** A reviewer's green Verify; left out, no button. */
  onVerify?: () => void;
  onReject?: () => void;
  verifying?: boolean;
  rejecting?: boolean;
};

/**
 * One uploaded document under review (PT-12, T-2385, D-22385): thumbnail or file icon, name (required marked),
 * the masked number, the status pill, View and Download, and a reviewer's Verify and Reject. It only renders: each
 * button shows when its handler is passed, and while one review action runs both are disabled.
 */
export function DocumentCard({
  name,
  required,
  maskedNumber,
  status,
  thumbnailUrl,
  onView,
  onDownload,
  onVerify,
  onReject,
  verifying,
  rejecting,
}: DocumentCardProps) {
  const reviewing = Boolean(verifying || rejecting);
  const hasFileActions = Boolean(onView || onDownload);
  const hasReview = Boolean(onVerify || onReject);
  return (
    <article aria-label={name} className="flex flex-col gap-3 rounded-xl border bg-card p-3">
      <div className="flex items-start gap-3">
        <div className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-muted">
          {thumbnailUrl ? (
            <Image src={thumbnailUrl} alt="" width={56} height={56} unoptimized className="size-full object-cover" />
          ) : (
            <FileText className="size-6 text-muted-foreground" aria-hidden="true" />
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <p className="truncate text-sm font-medium">
            {name}
            {required && (
              <span className="text-danger" aria-label="required">
                {" "}
                *
              </span>
            )}
          </p>
          <p className="truncate font-mono text-xs text-muted-foreground">{maskedNumber || "—"}</p>
          <StatusBadge tone={DOCUMENT_STATUS_TONE[status]}>{DOCUMENT_STATUS_LABEL[status]}</StatusBadge>
        </div>
      </div>
      {(hasFileActions || hasReview) && (
        <div className="flex flex-wrap gap-2">
          {onView && (
            <Button variant="outline" size="sm" onClick={onView}>
              <Eye aria-hidden="true" />
              View
            </Button>
          )}
          {onDownload && (
            <Button variant="outline" size="sm" onClick={onDownload}>
              <Download aria-hidden="true" />
              Download
            </Button>
          )}
          {onVerify && (
            <Button size="sm" onClick={onVerify} disabled={reviewing} className="bg-success text-background hover:bg-success/90">
              <Check aria-hidden="true" />
              {verifying ? "Verifying…" : "Verify"}
            </Button>
          )}
          {onReject && (
            <Button variant="destructive" size="sm" onClick={onReject} disabled={reviewing}>
              <X aria-hidden="true" />
              {rejecting ? "Rejecting…" : "Reject"}
            </Button>
          )}
        </div>
      )}
    </article>
  );
}
