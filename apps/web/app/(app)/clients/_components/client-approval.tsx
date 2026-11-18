"use client";

import { CLIENT_APPROVAL_REASON_MAX } from "@fa/shared";
import { Check, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { ClientApprovalBadge } from "./client-approval-badge";
import { commercialFieldLabel, commercialValue } from "./client-commercial-edits";
import { useClientApprovalChanges, useDecideApproval, type Client } from "./queries";

/**
 * A client's onboarding approval (F-098, D-222): the status, who decided and why, and the trail. The
 * Owner and the client's Manager decide (`canDecide`); an archived client only reads. The API enforces it.
 * A new client is On hold and gets no requirement until approved; its first approval makes it Active, and a
 * commercial change sends an approved client back here with the field diff on the trail (T-2052, D-2171).
 */
export function ClientApproval({ client, canDecide }: { client: Client; canDecide: boolean }) {
  const [page, setPage] = useState(1);
  // The reason form is open for a rejection, which needs one; an approval is one click.
  const [rejecting, setRejecting] = useState(false);
  const decide = useDecideApproval(client.id);
  const { data, isPending, error } = useClientApprovalChanges(client.id, page);

  const onApprove = () =>
    decide.mutate({ decision: "APPROVED" }, { onSuccess: () => toast.success("Client approved.") });

  const onReject = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
    decide.mutate(
      { decision: "REJECTED", reason },
      {
        onSuccess: () => {
          toast.success("Client rejected.");
          setRejecting(false);
        },
      },
    );
  };

  return (
    <section aria-labelledby="client-approval" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="client-approval" className="text-overline text-muted-foreground uppercase">
          Approval
        </h3>
        <ClientApprovalBadge status={client.approvalStatus} />
      </div>
      {client.approvalDecidedBy && client.approvalDecidedAt && (
        <p className="text-xs text-muted-foreground">
          Decided by {client.approvalDecidedBy.name} · {formatDateTimeWithYear(client.approvalDecidedAt)}
        </p>
      )}
      {client.approvalStatus === "REJECTED" && client.approvalReason && <p className="break-words whitespace-pre-line text-sm">{client.approvalReason}</p>}
      {canDecide && !rejecting && (
        <div className="flex flex-wrap gap-2">
          {client.approvalStatus !== "APPROVED" && (
            <Button type="button" variant="outline" size="sm" disabled={decide.isPending} onClick={onApprove}>
              <Check /> Approve
            </Button>
          )}
          {client.approvalStatus !== "REJECTED" && (
            <Button type="button" variant="outline" size="sm" onClick={() => setRejecting(true)}>
              <X /> Reject
            </Button>
          )}
        </div>
      )}
      {canDecide && !rejecting && decide.error && <ErrorNote variant="plain" size="xs">{errorMessage(decide.error)}</ErrorNote>}
      {canDecide && rejecting && (
        <Form error={decide.error} onSubmit={onReject} aria-label="Reject client" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
          <Field id="reason" label="Reason for rejection" required>
            <Textarea id="reason" name="reason" autoFocus required maxLength={CLIENT_APPROVAL_REASON_MAX} rows={3} />
          </Field>
          <FormErrorNote />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setRejecting(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={decide.isPending}>
              {decide.isPending ? "Saving…" : "Reject"}
            </Button>
          </div>
        </Form>
      )}
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-12" />
      ) : (
        data.items.length > 0 && (
          <>
            <ul className="grid gap-2">
              {data.items.map((change) => (
                <li key={change.id} className="grid gap-0.5 rounded-md border px-3 py-2 text-xs">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <ClientApprovalBadge status={change.fromStatus} />
                    <span aria-hidden>→</span>
                    <span className="sr-only">to</span>
                    <ClientApprovalBadge status={change.toStatus} />
                  </span>
                  {change.reason && <span className="break-words whitespace-pre-line">{change.reason}</span>}
                  {/* The commercial change that sent it back to pending (T-2052, D-2171); empty for roles that may not see fees. */}
                  {change.changes.length > 0 && (
                    <ul className="grid gap-0.5">
                      {change.changes.map((c) => (
                        <li key={c.field} className="break-words">
                          <span className="font-medium">{commercialFieldLabel(c.field)}</span>: {commercialValue(c.field, c.fromValue)} to {commercialValue(c.field, c.toValue)}
                        </li>
                      ))}
                    </ul>
                  )}
                  <span className="text-muted-foreground">
                    {change.changedBy.name} · {formatDateTimeWithYear(change.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
            {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
          </>
        )
      )}
    </section>
  );
}
