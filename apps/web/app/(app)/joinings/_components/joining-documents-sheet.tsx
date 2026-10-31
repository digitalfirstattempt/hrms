"use client";

import { JOINING_DOCUMENT_LABEL, JOINING_DOCUMENT_STATUSES, JOINING_DOCUMENT_STATUS_LABEL, canScheduleJoining, type JoiningDocumentStatus } from "@fa/shared";
import { toast } from "sonner";
import { LoadError } from "@/components/patterns/load-error";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate, formatDateTimeWithYear } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { useJoiningDocuments, useSetJoiningDocument, type Joining, type JoiningDocument } from "./queries";

const DOCUMENT_TONE: Record<JoiningDocumentStatus, Tone> = { PENDING: "warning", RECEIVED: "success", WAIVED: "neutral" };

/** The joining kit (T-768, D-114): the documents a joiner brings, and which are still pending. Writers tick them; everyone who sees the joining reads. */
export function JoiningDocumentsSheet({ joining, onOpenChange }: { joining: Joining | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={joining !== null} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader className="pr-12">
          <SheetTitle>Joining documents{joining ? `: ${joining.submission.candidate.name}` : ""}</SheetTitle>
          <SheetDescription>{joining ? `Joining on ${formatBusinessDate(joining.joiningDate)}. Mark each document when it arrives, or waive it.` : "Documents to collect."}</SheetDescription>
        </SheetHeader>
        {joining && <DocumentList key={joining.id} id={joining.id} />}
      </SheetContent>
    </Sheet>
  );
}

function DocumentList({ id }: { id: string }) {
  const me = useCurrentUser();
  const { data, isPending, error } = useJoiningDocuments(id);
  const set = useSetJoiningDocument(id);
  const canTick = canScheduleJoining(me.role);

  if (error) return <div className="px-4"><LoadError error={error} /></div>;
  if (isPending) {
    return (
      <div className="grid gap-2 px-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-14" />
        ))}
      </div>
    );
  }
  const change = (item: JoiningDocument, status: JoiningDocumentStatus) =>
    set.mutate({ documentType: item.documentType, status }, { onError: (e) => toast.error(errorMessage(e)) });

  return (
    <div className="grid gap-3 px-4 pb-4">
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {data.pendingCount === 0 ? "Every document is in." : `${data.pendingCount} of ${data.items.length} still pending.`}
      </p>
      <ul className="grid gap-2">
        {data.items.map((item) => (
          <li key={item.documentType} className="grid gap-2 rounded-lg border p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">{JOINING_DOCUMENT_LABEL[item.documentType]}</span>
              <StatusBadge tone={DOCUMENT_TONE[item.status]}>{JOINING_DOCUMENT_STATUS_LABEL[item.status]}</StatusBadge>
            </div>
            {item.tickedBy && item.tickedAt && (
              <p className="text-xs text-muted-foreground">
                {item.tickedBy.name} · {formatDateTimeWithYear(item.tickedAt)}
              </p>
            )}
            {canTick && (
              <div role="group" aria-label={`${JOINING_DOCUMENT_LABEL[item.documentType]} status`} className="flex flex-wrap gap-2">
                {JOINING_DOCUMENT_STATUSES.map((status) => (
                  <Button key={status} type="button" size="sm" variant={item.status === status ? "default" : "outline"} aria-pressed={item.status === status} disabled={set.isPending} onClick={() => item.status !== status && change(item, status)}>
                    {JOINING_DOCUMENT_STATUS_LABEL[status]}
                  </Button>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
