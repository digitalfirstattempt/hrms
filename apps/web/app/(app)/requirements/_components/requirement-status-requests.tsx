"use client";

import { REQUIREMENT_STATUS_LABEL, REQUIREMENT_STATUS_REQUEST_LABEL } from "@fa/shared";
import { Check, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { useDecideStatusRequest, useStatusRequests, type Requirement, type StatusRequest, type StatusRequestStep } from "./queries";

const MAX_REASON = 500;

/**
 * Hold and close requests of one requirement (T-1734, T-1769, D-1734): the Manager's ask with its reason,
 * the Owner's approve or reject, and the history. The API decides who may; the buttons follow the role.
 */
export function RequirementStatusRequests({ requirement, archived }: { requirement: Requirement; archived: boolean }) {
  const me = useCurrentUser();
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useStatusRequests(requirement.id, page);
  const decide = useDecideStatusRequest(requirement.id);
  const [rejecting, setRejecting] = useState<StatusRequest | null>(null);

  const run = (request: StatusRequest, step: StatusRequestStep, done: string) =>
    decide.mutate(
      { requestId: request.id, step },
      {
        onSuccess: () => {
          toast.success(done);
          setRejecting(null);
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );

  // Nothing to show until someone has asked once.
  if (!error && !isPending && data.total === 0) return null;

  return (
    <section aria-labelledby="status-requests-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h3 id="status-requests-heading" className="text-overline text-muted-foreground uppercase">
        Hold and close requests
      </h3>
      {error ? (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((r) => {
              const waiting = r.status === "PENDING" && !archived;
              const canDecide = waiting && me.role === "BOSS";
              const canCancel = waiting && r.requestedBy.id === me.id;
              return (
                <li key={r.id} className="grid gap-1 rounded-md border px-3 py-2 text-xs">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium">{REQUIREMENT_STATUS_LABEL[r.requestedStatus]}</span>
                    <span className="text-muted-foreground">{REQUIREMENT_STATUS_REQUEST_LABEL[r.status]}</span>
                  </span>
                  <span className="break-words">Reason: {r.reason}</span>
                  <span className="text-muted-foreground">
                    {r.requestedBy.name} · {formatDateTimeWithYear(r.createdAt)}
                  </span>
                  {r.decidedAt && r.status !== "PENDING" && (
                    <span className="break-words text-muted-foreground">
                      {r.decidedBy?.name ?? "Someone"} · {formatDateTimeWithYear(r.decidedAt)}
                      {r.decisionNote ? ` · ${r.decisionNote}` : ""}
                    </span>
                  )}
                  {(canDecide || canCancel) && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {canDecide && (
                        <>
                          <Button type="button" size="sm" disabled={decide.isPending} onClick={() => run(r, { action: "approve" }, "Approved. The status has changed.")}>
                            <Check /> Approve
                          </Button>
                          <Button type="button" variant="outline" size="sm" disabled={decide.isPending} onClick={() => setRejecting(r)}>
                            <X /> Reject
                          </Button>
                        </>
                      )}
                      {canCancel && (
                        <Button type="button" variant="outline" size="sm" disabled={decide.isPending} onClick={() => run(r, { action: "cancel" }, "Request withdrawn.")}>
                          Withdraw
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
      <Dialog open={rejecting !== null} onOpenChange={(open) => !open && setRejecting(null)}>
        <DialogContent>
          {rejecting && (
            <RejectForm
              request={rejecting}
              title={requirement.title}
              pending={decide.isPending}
              error={decide.isError ? errorMessage(decide.error) : null}
              onCancel={() => setRejecting(null)}
              onReject={(reason) => run(rejecting, { action: "reject", reason }, "Rejected. The status stays.")}
            />
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function RejectForm({
  request,
  title,
  pending,
  error,
  onCancel,
  onReject,
}: {
  request: StatusRequest;
  title: string;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onReject: (reason: string) => void;
}) {
  const [reasonError, setReasonError] = useState<string | null>(null);
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
    if (!reason) {
      setReasonError("Give a reason for rejecting.");
      return;
    }
    setReasonError(null);
    onReject(reason);
  };
  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Reject the {REQUIREMENT_STATUS_LABEL[request.requestedStatus].toLowerCase()} request</DialogTitle>
        <DialogDescription>
          {title} keeps its status. {request.requestedBy.name} sees the reason.
        </DialogDescription>
      </DialogHeader>
      <Field id="status-reject-reason" label="Reason" required error={reasonError ?? undefined}>
        <Textarea id="status-reject-reason" name="reason" maxLength={MAX_REASON} rows={3} />
      </Field>
      {error && <ErrorNote>{error}</ErrorNote>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Close
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Rejecting…" : "Reject"}
        </Button>
      </DialogFooter>
    </form>
  );
}
