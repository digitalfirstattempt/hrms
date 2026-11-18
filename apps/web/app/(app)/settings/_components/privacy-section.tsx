"use client";

import {
  PRIVACY_NOTE_MAX,
  PRIVACY_REQUEST_KIND_LABEL,
  PRIVACY_REQUEST_STATUSES,
  PRIVACY_REQUEST_STATUS_LABEL,
  type PrivacyRequestStatus,
} from "@fa/shared";
import { Download, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { Field } from "@/components/patterns/field";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { exportPrivacyData, usePrivacyRequests, usePrivacyReview, useResolvePrivacyRequest, type PrivacyRequest } from "./privacy-queries";

/**
 * Owner-only "Candidate privacy" (T-839, F-106, D-262, D-263): the queue of candidates' requests to see or erase their data, and the list of
 * candidates nobody has touched for the review period. The API checks, exports and erases; this only shows them.
 */
export function PrivacySection() {
  const [status, setStatus] = useState<PrivacyRequestStatus>("OPEN");
  const [page, setPage] = useState(1);
  const { data, error, isPending, refetch } = usePrivacyRequests(status, page);
  const [resolving, setResolving] = useState<{ request: PrivacyRequest; action: "complete" | "reject" } | null>(null);

  const onExport = async (request: PrivacyRequest) => {
    try {
      const copy = await exportPrivacyData(request.id);
      const url = URL.createObjectURL(new Blob([JSON.stringify(copy, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `${request.candidate.code}-data.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <section aria-labelledby="privacy-heading" className="grid gap-4">
      <div>
        <h2 id="privacy-heading" className="text-xl font-semibold tracking-tight">
          Candidate privacy
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          A candidate can ask for a copy of their data or for it to be erased. Each request is due 30 days after it is logged. Erasing blanks the candidate’s name, phone, email, notes and resume, and the job applications sent with their phone or email;
          their submissions and invoices stay, without the personal details.
        </p>
      </div>
      <div className="w-full sm:w-48">
        <Select
          value={status}
          onValueChange={(v) => {
            setStatus(v as PrivacyRequestStatus);
            setPage(1);
          }}
        >
          <SelectTrigger aria-label="Request status" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PRIVACY_REQUEST_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {PRIVACY_REQUEST_STATUS_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-24 rounded-xl" />
      ) : data.items.length === 0 ? (
        <EmptyState icon={ShieldCheck} title="No requests" hint="Nothing here." />
      ) : (
        <>
          <ul className="grid gap-3">
            {data.items.map((r) => (
              <li key={r.id} className="grid gap-2 rounded-xl border bg-card p-4 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="grid min-w-0 gap-0.5">
                    <span className="font-medium">
                      {PRIVACY_REQUEST_KIND_LABEL[r.kind]} · <span className="font-mono">{r.candidate.code}</span> {r.candidate.erased ? "(erased)" : r.candidate.name}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      Logged {formatDateTimeWithYear(r.createdAt)} by {r.requestedBy.name}
                      {r.status === "OPEN" ? ` · due ${formatDateTimeWithYear(r.dueAt)}` : r.resolvedBy ? ` · ${PRIVACY_REQUEST_STATUS_LABEL[r.status].toLowerCase()} by ${r.resolvedBy.name}` : ""}
                    </span>
                    {r.note && <span className="break-words">{r.note}</span>}
                    {r.resolutionNote && <span className="break-words text-muted-foreground">{r.resolutionNote}</span>}
                  </div>
                  <StatusBadge tone={r.overdue ? "danger" : r.status === "OPEN" ? "warning" : r.status === "COMPLETED" ? "success" : "neutral"}>
                    {r.overdue ? "Overdue" : PRIVACY_REQUEST_STATUS_LABEL[r.status]}
                  </StatusBadge>
                </div>
                {r.status === "OPEN" && (
                  <div className="flex flex-wrap gap-2">
                    {r.kind === "ACCESS" && (
                      <Button type="button" variant="outline" size="sm" onClick={() => void onExport(r)}>
                        <Download /> Download data
                      </Button>
                    )}
                    <Button type="button" size="sm" onClick={() => setResolving({ request: r, action: "complete" })}>
                      {r.kind === "ERASURE" ? "Erase data" : "Mark done"}
                    </Button>
                    <Button type="button" variant="outline" size="sm" onClick={() => setResolving({ request: r, action: "reject" })}>
                      Decline
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
      <ReviewCard />
      <ResolveDialog resolving={resolving} onClose={() => setResolving(null)} />
    </section>
  );
}

function ReviewCard() {
  const [page, setPage] = useState(1);
  const { data, error, isPending, refetch } = usePrivacyReview(page);
  return (
    <div className="grid gap-3 rounded-xl border bg-card p-4">
      <div>
        <h3 className="font-medium">Candidates to review</h3>
        <p className="text-sm text-muted-foreground">
          {data
            ? `Nobody has touched these candidates for ${data.days} days. Nothing is deleted by itself: open one, and log an erasure request if their data should go. Change the period under Configuration.`
            : "Candidates nobody has touched for the review period."}
        </p>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No candidate is due for review.</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="min-w-0 break-words">
                  <span className="font-mono">{c.code}</span> {c.name} · {c.owner.name}
                </span>
                <span className="text-xs text-muted-foreground">Last changed {formatDateTimeWithYear(c.lastChangedAt)}</span>
              </li>
            ))}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
    </div>
  );
}

function ResolveDialog({ resolving, onClose }: { resolving: { request: PrivacyRequest; action: "complete" | "reject" } | null; onClose: () => void }) {
  const resolve = useResolvePrivacyRequest();
  const [note, setNote] = useState("");
  const erase = resolving?.action === "complete" && resolving.request.kind === "ERASURE";
  const reject = resolving?.action === "reject";

  const close = () => {
    setNote("");
    resolve.reset();
    onClose();
  };
  const onConfirm = () => {
    if (!resolving) return;
    resolve.mutate(
      { id: resolving.request.id, action: resolving.action, note: note.trim() || null },
      {
        onSuccess: () => {
          toast.success(reject ? "Request declined." : erase ? "Candidate data erased." : "Request marked done.");
          close();
        },
      },
    );
  };

  return (
    <Dialog open={resolving !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{reject ? "Decline this request?" : erase ? "Erase this candidate’s data?" : "Mark this request done?"}</DialogTitle>
          <DialogDescription>
            {erase
              ? "The name, phone, email, notes and resume are removed for good and cannot be brought back, and so is what they typed on job applications with their phone or email. The candidate is archived. Their submissions and invoices stay."
              : reject
                ? "Say why. The candidate’s record is not changed."
                : "Record how you answered, for example that you emailed the copy."}
          </DialogDescription>
        </DialogHeader>
        <Field id="resolution-note" label={reject ? "Reason" : "Note"} required={reject} hint={reject ? undefined : "Optional."} error={resolve.error ? errorMessage(resolve.error) : null}>
          <Textarea id="resolution-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={PRIVACY_NOTE_MAX} rows={3} />
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button type="button" variant={erase ? "destructive" : "default"} disabled={resolve.isPending || (reject && note.trim() === "")} onClick={onConfirm}>
            {resolve.isPending ? "Saving…" : reject ? "Decline request" : erase ? "Erase data" : "Mark done"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
