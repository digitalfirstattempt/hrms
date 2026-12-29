"use client";

import { CLIENT_COMMERCIAL_MODEL_LABEL, FEE_REVISION_NOTE_MAX, FEE_REVISION_STATUS_LABEL, type FeeRevisionStatus } from "@fa/shared";
import { Check, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorNote } from "@/components/patterns/error-note";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate, formatDateTimeWithYear } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { useCan } from "@/lib/permissions";
import { TermLines } from "./term-lines";
import { useDecideRevision, useFeeRevisions, type FeeRevision } from "./commercial-queries";

const TONE: Record<FeeRevisionStatus, Tone> = { PENDING: "warning", APPROVED: "success", REJECTED: "danger", CANCELLED: "neutral" };

/** "From 1 Dec 2026", "1 Dec 2026 to 31 Dec 2026", or "Replaced before it started" when a later revision took its day. */
function period(r: FeeRevision) {
  if (r.superseded) return "Replaced the day it started";
  if (r.effectiveTo) return `${formatBusinessDate(r.effectiveFrom)} to ${formatBusinessDate(r.effectiveTo)}`;
  return `From ${formatBusinessDate(r.effectiveFrom)}`;
}

function Revision({ clientId, revision, canWrite }: { clientId: string; revision: FeeRevision; canWrite: boolean }) {
  const me = useCurrentUser();
  const mayDecide = useCan("client_fee_revisions", "approve");
  const mayRequest = useCan("client_fee_revisions", "create");
  const decide = useDecideRevision(clientId);
  const [rejecting, setRejecting] = useState(false);
  const waiting = revision.status === "PENDING" && canWrite;
  const mine = revision.requestedBy.id === me.id;
  // The Owner may decide their own request; everyone else is checked by someone else (D-336).
  const canDecide = waiting && mayDecide && (!mine || me.role === "BOSS");

  const run = (decision: Parameters<typeof decide.mutate>[0]["decision"], text: string) =>
    decide.mutate(
      { id: revision.id, decision },
      {
        onSuccess: () => {
          toast.success(text);
          setRejecting(false);
        },
      },
    );

  const onReject = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    run({ action: "reject", note: String(new FormData(event.currentTarget).get("note") ?? "").trim() }, "Revision rejected.");
  };

  return (
    <li className="grid gap-1.5 rounded-md border px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          {period(revision)} · {CLIENT_COMMERCIAL_MODEL_LABEL[revision.model]}
        </span>
        <StatusBadge tone={TONE[revision.status]}>{FEE_REVISION_STATUS_LABEL[revision.status]}</StatusBadge>
      </div>
      <TermLines terms={revision} />
      <p className="break-words whitespace-pre-line text-muted-foreground">{revision.reason}</p>
      <span className="text-muted-foreground">
        Asked by {revision.requestedBy.name} · {formatDateTimeWithYear(revision.createdAt)}
      </span>
      {revision.decidedBy && revision.decidedAt && (
        <span className="text-muted-foreground">
          {FEE_REVISION_STATUS_LABEL[revision.status]} by {revision.decidedBy.name} · {formatDateTimeWithYear(revision.decidedAt)}
          {revision.decisionNote && ` · ${revision.decisionNote}`}
        </span>
      )}
      {waiting && !rejecting && (
        <div className="flex flex-wrap gap-2">
          {canDecide && (
            <>
              <Button type="button" variant="outline" size="sm" disabled={decide.isPending} onClick={() => run({ action: "approve" }, "Revision approved.")}>
                <Check /> Approve
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => setRejecting(true)}>
                <X /> Reject
              </Button>
            </>
          )}
          {mine && mayRequest && (
            <Button type="button" variant="ghost" size="sm" disabled={decide.isPending} onClick={() => run({ action: "cancel" }, "Revision cancelled.")}>
              Cancel request
            </Button>
          )}
        </div>
      )}
      {waiting && !rejecting && decide.error && (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(decide.error)}
        </ErrorNote>
      )}
      {canDecide && rejecting && (
        <Form error={decide.error} onSubmit={onReject} aria-label="Reject revision" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
          <Field id={`reject-${revision.id}`} label="Reason for rejection" required>
            <Input id={`reject-${revision.id}`} name="note" autoFocus required maxLength={FEE_REVISION_NOTE_MAX} />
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
    </li>
  );
}

/**
 * The dated revisions of a client's fee terms (T-895, F-162, D-336): each with its days in force, who
 * asked and decided, and Approve, Reject and Cancel on a waiting one. The API enforces roles and scope.
 */
export function FeeRevisions({ clientId, canWrite }: { clientId: string; canWrite: boolean }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useFeeRevisions(clientId, page);
  if (error) return <LoadError error={error} compact />;
  if (isPending) return <Skeleton className="h-16" />;
  return (
    <>
      <ul className="grid gap-2">
        {data.items.map((r) => (
          <Revision key={r.id} clientId={clientId} revision={r} canWrite={canWrite} />
        ))}
      </ul>
      {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </>
  );
}
