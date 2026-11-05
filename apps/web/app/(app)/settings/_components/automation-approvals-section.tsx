"use client";

import { AUTOMATION_APPROVAL_STATUS_LABEL, AUTOMATION_NOTE_MAX, DEFAULT_PAGE_SIZE, type AutomationApprovalStatus } from "@fa/shared";
import { ClipboardCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { useAutomationApprovals, useDecideApproval, type AutomationApproval } from "./automation-queries";

const TONE: Record<AutomationApprovalStatus, Tone> = { PENDING: "warning", APPROVED: "success", REJECTED: "danger" };

/**
 * "Approvals for you" (T-871, D-321), for every role: what a workflow rule asked you to approve. Only the person it is addressed to
 * decides it (the API checks); the Owner also sees the others', to read.
 */
export function AutomationApprovalsSection() {
  const me = useCurrentUser();
  const [page, setPage] = useState(1);
  const { data, error, isPending, refetch } = useAutomationApprovals(page, DEFAULT_PAGE_SIZE, "");
  const [deciding, setDeciding] = useState<{ approval: AutomationApproval; approve: boolean } | null>(null);

  return (
    <section aria-labelledby="automation-approvals-heading" className="grid gap-4">
      <div>
        <h2 id="automation-approvals-heading" className="text-xl font-semibold tracking-tight">
          Approvals for you
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Questions a workflow rule asked you to approve. A decision tells the person whose rule asked and cannot be changed.</p>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-20 rounded-xl" aria-busy="true" />
      ) : data.items.length === 0 ? (
        <EmptyState icon={ClipboardCheck} title="Nothing to approve" hint="Approvals a rule asks of you appear here." compact />
      ) : (
        <div className="rounded-xl border bg-card">
          <ul className="divide-y">
            {data.items.map((approval) => (
              <li key={approval.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 text-sm">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {approval.title}
                    <StatusBadge tone={TONE[approval.status]}>{AUTOMATION_APPROVAL_STATUS_LABEL[approval.status]}</StatusBadge>
                  </p>
                  <p className="tabular mt-1 text-xs text-muted-foreground">
                    {approval.ruleName} · for {approval.approverId === me.id ? "you" : approval.approverName} · {formatDateTimeWithYear(approval.decidedAt ?? approval.createdAt)}
                  </p>
                  {approval.note && <p className="mt-1 text-xs">{approval.note}</p>}
                </div>
                {approval.status === "PENDING" && approval.approverId === me.id && (
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => setDeciding({ approval, approve: true })} aria-label={`Approve ${approval.title}`}>
                      Approve
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setDeciding({ approval, approve: false })} aria-label={`Reject ${approval.title}`}>
                      Reject
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </div>
        </div>
      )}
      <Dialog open={deciding !== null} onOpenChange={(open) => !open && setDeciding(null)}>
        <DialogContent>{deciding && <DecideForm key={deciding.approval.id} {...deciding} onDone={() => setDeciding(null)} />}</DialogContent>
      </Dialog>
    </section>
  );
}

function DecideForm({ approval, approve, onDone }: { approval: AutomationApproval; approve: boolean; onDone: () => void }) {
  const decide = useDecideApproval();
  const [note, setNote] = useState("");
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    decide.mutate(
      { id: approval.id, approve, note },
      {
        onSuccess: () => {
          toast.success(approve ? "Approved." : "Rejected.");
          onDone();
        },
      },
    );
  };
  return (
    <Form error={decide.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>{approve ? "Approve" : "Reject"}: {approval.title}</DialogTitle>
        <DialogDescription>The decision is final and tells the person whose rule asked.</DialogDescription>
      </DialogHeader>
      <Field id="decide-note" name="note" label="Note" hint="Optional.">
        <Textarea id="decide-note" value={note} maxLength={AUTOMATION_NOTE_MAX} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={decide.isPending}>
          {decide.isPending ? "Saving…" : approve ? "Approve" : "Reject"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
