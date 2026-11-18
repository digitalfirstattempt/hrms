"use client";

import { canAskReplacementDays, canDecideReplacementDays, REPLACEMENT_DAYS_REQUEST_LABEL } from "@fa/shared";
import { Check, Pencil, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import {
  useAskReplacementDays,
  useDecideReplacementDays,
  useReplacementDaysRequests,
  type ReplacementDaysRequest,
  type Requirement,
  type StatusRequestStep,
} from "./queries";

const MAX_REASON = 500;
const MAX_DAYS = 3650;

/** "30 days", or "None" for a JD without replacement days. */
export function replacementDaysText(days: number | null | undefined): string {
  if (days == null) return "None";
  return days === 1 ? "1 day" : `${days} days`;
}

/**
 * JD replacement days requests (T-1746, D-2360, Excel FLOW-043): a Team Lead asks to change the days with a reason, the
 * client's Manager or the Owner approves or rejects, and the history stays. Owner and Manager edit the days in the
 * requirement form. The API decides who may; the buttons follow the role.
 */
export function RequirementReplacementDays({ requirement, archived }: { requirement: Requirement; archived: boolean }) {
  const me = useCurrentUser();
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useReplacementDaysRequests(requirement.id, page);
  const decide = useDecideReplacementDays(requirement.id);
  const [rejecting, setRejecting] = useState<ReplacementDaysRequest | null>(null);
  const [asking, setAsking] = useState(false);
  const mayAsk = canAskReplacementDays(me.role) && !archived;
  const waiting = data?.items.some((r) => r.status === "PENDING") ?? false;

  const run = (request: ReplacementDaysRequest, step: StatusRequestStep, done: string) =>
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

  // A decider sees nothing until a Team Lead has asked once.
  if (!mayAsk && !error && !isPending && data.total === 0) return null;

  return (
    <section aria-labelledby="replacement-days-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="replacement-days-heading" className="text-overline text-muted-foreground uppercase">
          Replacement days requests
        </h3>
        {mayAsk && (
          <Button type="button" variant="outline" size="sm" disabled={waiting} onClick={() => setAsking(true)}>
            <Pencil /> Ask to change
          </Button>
        )}
      </div>
      {mayAsk && waiting && <p className="text-xs text-muted-foreground">A request is waiting for the Manager.</p>}
      {error ? (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : data.total === 0 ? (
        <p className="text-xs text-muted-foreground">Changing the replacement days needs the client&apos;s Manager to approve.</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((r) => {
              const pending = r.status === "PENDING" && !archived;
              const canDecide = pending && canDecideReplacementDays(me.role);
              const canCancel = pending && r.requestedBy.id === me.id;
              return (
                <li key={r.id} className="grid gap-1 rounded-md border px-3 py-2 text-xs">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium tabular">
                      {replacementDaysText(r.fromDays)} → {replacementDaysText(r.toDays)}
                    </span>
                    <span className="text-muted-foreground">{REPLACEMENT_DAYS_REQUEST_LABEL[r.status]}</span>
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
                          <Button type="button" size="sm" disabled={decide.isPending} onClick={() => run(r, { action: "approve" }, "Approved. The replacement days have changed.")}>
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
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent>{asking && <AskForm requirement={requirement} onDone={() => setAsking(false)} />}</DialogContent>
      </Dialog>
      <Dialog open={rejecting !== null} onOpenChange={(open) => !open && setRejecting(null)}>
        <DialogContent>
          {rejecting && (
            <RejectForm
              request={rejecting}
              title={requirement.title}
              pending={decide.isPending}
              error={decide.isError ? errorMessage(decide.error) : null}
              onCancel={() => setRejecting(null)}
              onReject={(reason) => run(rejecting, { action: "reject", reason }, "Rejected. The replacement days stay.")}
            />
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function AskForm({ requirement, onDone }: { requirement: Requirement; onDone: () => void }) {
  const ask = useAskReplacementDays(requirement.id);
  const [errors, setErrors] = useState<{ days?: string; reason?: string }>({});
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const daysText = String(form.get("days") ?? "").trim();
    const reason = String(form.get("reason") ?? "").trim();
    const next: { days?: string; reason?: string } = {};
    const days = daysText === "" ? null : Number(daysText);
    if (days !== null && (!Number.isInteger(days) || days < 0 || days > MAX_DAYS)) next.days = `Enter whole days from 0 to ${MAX_DAYS}, or leave it empty for none.`;
    if (!reason) next.reason = "Give a reason for the request.";
    setErrors(next);
    if (next.days || next.reason) return;
    ask.mutate(
      { replacementDays: days, reason },
      {
        onSuccess: () => {
          toast.success("Request sent to the Manager.");
          onDone();
        },
      },
    );
  };
  return (
    <Form error={ask.error} onSubmit={onSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Ask to change the replacement days</DialogTitle>
        <DialogDescription>
          {requirement.title} has {replacementDaysText(requirement.replacementDays).toLowerCase()} now. The client&apos;s Manager or the Owner approves the change.
        </DialogDescription>
      </DialogHeader>
      <Field id="replacement-days-ask" name="replacementDays" label="New replacement days" hint="Leave empty for none." error={errors.days}>
        <Input id="replacement-days-ask" name="days" type="number" min={0} max={MAX_DAYS} step={1} inputMode="numeric" className="tabular" />
      </Field>
      <Field id="replacement-days-reason" name="reason" label="Reason" required error={errors.reason}>
        <Textarea id="replacement-days-reason" name="reason" maxLength={MAX_REASON} rows={3} />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Close
        </Button>
        <Button type="submit" disabled={ask.isPending}>
          {ask.isPending ? "Sending…" : "Send request"}
        </Button>
      </DialogFooter>
    </Form>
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
  request: ReplacementDaysRequest;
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
        <DialogTitle>Reject the replacement days request</DialogTitle>
        <DialogDescription>
          {title} keeps {replacementDaysText(request.fromDays).toLowerCase()}. {request.requestedBy.name} sees the reason.
        </DialogDescription>
      </DialogHeader>
      <Field id="replacement-days-reject-reason" label="Reason" required error={reasonError ?? undefined}>
        <Textarea id="replacement-days-reject-reason" name="reason" maxLength={MAX_REASON} rows={3} />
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
