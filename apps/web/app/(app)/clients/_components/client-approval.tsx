"use client";

import { CLIENT_APPROVAL_REASON_MAX, type ClientApprovalDecision } from "@fa/shared";
import { Check, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { ClientApprovalBadge } from "./client-approval-badge";
import { useClientApprovalChanges, useDecideApproval, type Client } from "./queries";

/**
 * A client's onboarding approval (F-098, D-222): the status, who decided and why, and the trail. The
 * Owner and the client's Manager decide (`canDecide`); an archived client only reads. The API enforces it.
 */
export function ClientApproval({ client, canDecide }: { client: Client; canDecide: boolean }) {
  const [page, setPage] = useState(1);
  // The decision whose reason form is open: a rejection needs a reason, an approval takes an optional one.
  const [deciding, setDeciding] = useState<ClientApprovalDecision | null>(null);
  const decide = useDecideApproval(client.id);
  const { data, isPending, error } = useClientApprovalChanges(client.id, page);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!deciding) return;
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
    decide.mutate(
      { decision: deciding, reason: reason || undefined },
      {
        onSuccess: () => {
          toast.success(deciding === "APPROVED" ? "Client approved." : "Client rejected.");
          setDeciding(null);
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
      {canDecide && deciding === null && (
        <div className="flex flex-wrap gap-2">
          {client.approvalStatus !== "APPROVED" && (
            <Button type="button" variant="outline" size="sm" onClick={() => setDeciding("APPROVED")}>
              <Check /> Approve
            </Button>
          )}
          {client.approvalStatus !== "REJECTED" && (
            <Button type="button" variant="outline" size="sm" onClick={() => setDeciding("REJECTED")}>
              <X /> Reject
            </Button>
          )}
        </div>
      )}
      {canDecide && deciding !== null && (
        <Form
          error={decide.error}
          onSubmit={onSubmit}
          aria-label={deciding === "APPROVED" ? "Approve client" : "Reject client"}
          className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3"
        >
          <Field id="reason" label={deciding === "APPROVED" ? "Note (optional)" : "Reason for rejection"} required={deciding === "REJECTED"}>
            <Textarea id="reason" name="reason" autoFocus required={deciding === "REJECTED"} maxLength={CLIENT_APPROVAL_REASON_MAX} rows={3} />
          </Field>
          <FormErrorNote />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setDeciding(null)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={decide.isPending}>
              {decide.isPending ? "Saving…" : deciding === "APPROVED" ? "Approve" : "Reject"}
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
