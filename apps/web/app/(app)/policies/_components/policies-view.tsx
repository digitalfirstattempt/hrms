"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { Check, History, Lock, Pencil, Plus, ScrollText, Trash2, Users } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { ErrorNote } from "@/components/patterns/error-note";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { useCan } from "@/lib/permissions";
import { PolicyFormSheet } from "./policy-form-sheet";
import { PolicyHistorySheet } from "./policy-history-sheet";
import { PolicyPendingSheet } from "./policy-pending-sheet";
import { useAcknowledgePolicy, useArchivePolicy, usePolicies, type Policy } from "./queries";

/**
 * Company policies (T-775, D-108): everyone reads them and confirms "I have read" for the current version; the Owner
 * and Managers publish, revise, archive and see who still owes a tick. The role checks here only hide controls; the
 * API decides.
 */
export function PoliciesView() {
  const me = useCurrentUser();
  const canPublish = useCan("policies", "create");
  const item = findNavItem("policies", me.role);
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  // `null` closed; `"new"` the publish form; a policy the revise form.
  const [editing, setEditing] = useState<Policy | "new" | null>(null);
  const [archiving, setArchiving] = useState<Policy | null>(null);
  const [pendingFor, setPendingFor] = useState<Policy | null>(null);
  const [historyOf, setHistoryOf] = useState<Policy | null>(null);
  const { data, isPending, error, isFetching } = usePolicies({ q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  const archive = useArchivePolicy();

  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }

  const closeArchive = () => setArchiving(null);

  return (
    <>
      <PageHeader
        title={item.title}
        description={item.purpose}
        actions={
          canPublish && (
            <Button onClick={() => setEditing("new")}>
              <Plus /> Publish policy
            </Button>
          )
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search policies" label="Search policies" />

        {error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <div className="grid gap-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-40 rounded-xl" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState
            icon={ScrollText}
            title={q ? "No policies match your search" : "No policies yet"}
            hint={q ? "Try a different word." : canPublish ? "Publish the first one so everyone can read and confirm it." : "Policies your company publishes show up here."}
          />
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3" aria-busy={isFetching}>
            {data.items.map((policy) => (
              <PolicyCard
                key={policy.id}
                policy={policy}
                onRevise={() => setEditing(policy)}
                onArchive={() => setArchiving(policy)}
                onPending={() => setPendingFor(policy)}
                onHistory={() => setHistoryOf(policy)}
              />
            ))}
            <Pager
              page={data.page}
              pageSize={data.pageSize}
              total={data.total}
              onPage={(value) => setParams({ page: value > 1 ? String(value) : null })}
            />
          </div>
        )}
      </div>
      <PolicyFormSheet open={editing !== null} policy={editing === "new" ? null : editing} onOpenChange={(open) => !open && setEditing(null)} />
      <PolicyPendingSheet policy={pendingFor} onOpenChange={(open) => !open && setPendingFor(null)} />
      <PolicyHistorySheet policy={historyOf} onOpenChange={(open) => !open && setHistoryOf(null)} />
      <ArchiveDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && closeArchive()}
        title="Remove this policy?"
        description={archiving ? `"${archiving.title}" will no longer show for anyone. Its history and acknowledgements are kept.` : ""}
        confirmLabel="Remove policy"
        pendingLabel="Removing…"
        pending={archive.isPending}
        onConfirm={() => {
          if (!archiving) return;
          archive.mutate(archiving.id, {
            onSuccess: () => {
              toast.success("Policy removed.");
              closeArchive();
            },
            onError: (e) => toast.error(errorMessage(e)),
          });
        }}
      />
    </>
  );
}

function PolicyCard({
  policy,
  onRevise,
  onArchive,
  onPending,
  onHistory,
}: {
  policy: Policy;
  onRevise: () => void;
  onArchive: () => void;
  onPending: () => void;
  onHistory: () => void;
}) {
  const acknowledge = useAcknowledgePolicy();
  const canRevise = useCan("policies", "edit");
  const canRemove = useCan("policies", "delete");
  const seesRecords = useCan("policy_records", "view");

  return (
    <article className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-card p-4" aria-labelledby={`policy-${policy.id}`}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id={`policy-${policy.id}`} className="text-base font-semibold break-words">
            {policy.title}
          </h2>
          <p className="text-xs text-muted-foreground">
            Version {policy.version} · {policy.createdBy.name} · {ROLE_LABEL[policy.createdBy.role]} · Published{" "}
            <time dateTime={policy.updatedAt}>{formatDateTimeWithYear(policy.updatedAt)}</time>
          </p>
        </div>
        {policy.acknowledgedAt ? <StatusBadge tone="success">Read</StatusBadge> : <StatusBadge tone="warning">Needs your confirmation</StatusBadge>}
      </header>
      <p className="text-sm break-words whitespace-pre-line">{policy.body}</p>
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        {policy.acknowledgedAt ? (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <Check className="size-4 shrink-0 text-success" aria-hidden />
            <span>
              You confirmed version {policy.version} on <time dateTime={policy.acknowledgedAt}>{formatDateTimeWithYear(policy.acknowledgedAt)}</time>.
            </span>
          </p>
        ) : (
          <div className="grid gap-1">
            <Button
              className="justify-self-start"
              disabled={acknowledge.isPending}
              onClick={() => acknowledge.mutate({ id: policy.id, version: policy.version }, { onSuccess: () => toast.success("Thanks, noted.") })}
            >
              <Check /> {acknowledge.isPending ? "Saving…" : "I have read this policy"}
            </Button>
            {acknowledge.isError && (
              <ErrorNote variant="plain" size="xs">
                {errorMessage(acknowledge.error)}
              </ErrorNote>
            )}
          </div>
        )}
        {(seesRecords || canRevise || canRemove) && (
          <div className="flex flex-wrap gap-1">
            {seesRecords && (
              <>
                <Button variant="ghost" size="sm" onClick={onPending}>
                  <Users /> {policy.pendingCount ?? 0} pending
                </Button>
                <Button variant="ghost" size="sm" onClick={onHistory}>
                  <History /> History
                </Button>
              </>
            )}
            {canRevise && (
              <Button variant="ghost" size="sm" onClick={onRevise}>
                <Pencil /> Revise
              </Button>
            )}
            {canRemove && (
              <Button variant="ghost" size="icon-sm" aria-label={`Remove ${policy.title}`} onClick={onArchive}>
                <Trash2 />
              </Button>
            )}
          </div>
        )}
      </footer>
    </article>
  );
}
