"use client";

import { DEFAULT_PAGE_SIZE, INTEGRATIONS_MAX, WEBHOOK_EVENT_LABEL } from "@fa/shared";
import { Archive, KeyRound, List, Pause, Pencil, Play, Plug, Plus, Send } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { IntegrationDeliveriesDialog } from "./integration-deliveries-dialog";
import { IntegrationDialog } from "./integration-dialog";
import {
  useArchiveIntegration,
  useIntegrations,
  useRotateSecret,
  useSendTest,
  useSetIntegrationActive,
  type Integration,
  type IntegrationSecret,
} from "./integration-queries";
import { IntegrationSecretDialog } from "./integration-secret-dialog";

/**
 * Owner-only "Integrations and webhooks" (T-872, F-139, D-303 to D-305): the outside systems that receive signed event
 * messages, each one's events, a one-time signing secret, a test message and the delivery log. The API checks the address
 * and signs and retries; this only shows and asks.
 */
export function IntegrationsSection() {
  const [page, setPage] = useState(1);
  const { data, error, isPending, refetch } = useIntegrations(page, DEFAULT_PAGE_SIZE);
  const [editing, setEditing] = useState<{ integration: Integration | null } | null>(null);
  const [secret, setSecret] = useState<IntegrationSecret | null>(null);
  const [logOf, setLogOf] = useState<Integration | null>(null);
  const [archiving, setArchiving] = useState<Integration | null>(null);
  const [rotating, setRotating] = useState<Integration | null>(null);
  const archive = useArchiveIntegration();
  const rotate = useRotateSecret();
  const setActive = useSetIntegrationActive();
  const test = useSendTest();
  const full = (data?.total ?? 0) >= INTEGRATIONS_MAX;

  const onArchive = () => {
    if (!archiving) return;
    archive.mutate(archiving.id, {
      onSuccess: () => {
        toast.success(`${archiving.name} archived.`);
        setArchiving(null);
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };
  const onRotate = () => {
    if (!rotating) return;
    rotate.mutate(rotating.id, {
      onSuccess: (done) => {
        setRotating(null);
        setSecret(done);
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };
  const onTest = (integration: Integration) =>
    test.mutate(integration.id, {
      onSuccess: (d) => (d.status === "DELIVERED" ? toast.success("The receiver accepted the test message.") : toast.error(d.lastError ?? "The test message was not accepted.")),
      onError: (err) => toast.error(errorMessage(err)),
    });
  const onToggle = (integration: Integration) =>
    setActive.mutate(
      { id: integration.id, active: !integration.active },
      { onSuccess: () => toast.success(integration.active ? `${integration.name} paused.` : `${integration.name} resumed.`), onError: (err) => toast.error(errorMessage(err)) },
    );

  return (
    <section aria-labelledby="integrations-heading" className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="integrations-heading" className="text-xl font-semibold tracking-tight">
            Integrations and webhooks
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Send a signed message to another system when something happens here. Each message carries ids and the new state only. A message that is not accepted is tried again later, up to 5 times.
          </p>
        </div>
        <Button onClick={() => setEditing({ integration: null })} disabled={full} title={full ? `At most ${INTEGRATIONS_MAX} integrations` : undefined}>
          <Plus /> Add integration
        </Button>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <div className="grid gap-3" aria-busy="true">
          <Skeleton className="h-24 rounded-xl" />
          <Skeleton className="h-24 rounded-xl" />
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState icon={Plug} title="No integrations" hint="Add one to send events to another system." compact />
      ) : (
        <div className="rounded-xl border bg-card">
          <ul className="divide-y">
            {data.items.map((integration) => (
              <li key={integration.id} className="grid gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {integration.name}
                    <StatusBadge tone={integration.active ? "success" : "neutral"}>{integration.active ? "Active" : "Paused"}</StatusBadge>
                  </p>
                  <p className="mt-1 break-all font-mono text-xs text-muted-foreground">{integration.targetUrl}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{integration.events.map((e) => WEBHOOK_EVENT_LABEL[e]).join(", ")}</p>
                  <p className="tabular mt-1 text-xs text-muted-foreground">
                    Secret ends in {integration.secretHint} · {integration.pendingCount} waiting ·{" "}
                    <span className={integration.failedCount > 0 ? "font-medium text-danger" : undefined}>{integration.failedCount} failed</span>
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => setEditing({ integration })} aria-label={`Edit ${integration.name}`}>
                    <Pencil /> Edit
                  </Button>
                  <Button variant="outline" size="sm" disabled={!integration.active || test.isPending} onClick={() => onTest(integration)} aria-label={`Send test to ${integration.name}`}>
                    <Send /> Send test
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setLogOf(integration)} aria-label={`Deliveries of ${integration.name}`}>
                    <List /> Deliveries
                  </Button>
                  <Button variant="outline" size="sm" disabled={setActive.isPending} onClick={() => onToggle(integration)} aria-label={`${integration.active ? "Pause" : "Resume"} ${integration.name}`}>
                    {integration.active ? <Pause /> : <Play />} {integration.active ? "Pause" : "Resume"}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setRotating(integration)} aria-label={`New secret for ${integration.name}`}>
                    <KeyRound /> New secret
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setArchiving(integration)} aria-label={`Archive ${integration.name}`}>
                    <Archive /> Archive
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </div>
        </div>
      )}
      <IntegrationDialog open={editing !== null} integration={editing?.integration ?? null} onOpenChange={(open) => !open && setEditing(null)} onCreated={setSecret} />
      <IntegrationSecretDialog integration={secret} onClose={() => setSecret(null)} />
      <IntegrationDeliveriesDialog integration={logOf} onClose={() => setLogOf(null)} />
      <ArchiveDialog
        open={rotating !== null}
        onOpenChange={(open) => !open && setRotating(null)}
        title={`Replace the secret of ${rotating?.name ?? "this integration"}?`}
        description="The old secret stops working at once. Give the receiver the new one before it checks the next message."
        confirmLabel="Replace secret"
        pendingLabel="Replacing…"
        pending={rotate.isPending}
        onConfirm={onRotate}
      />
      <ArchiveDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={`Archive ${archiving?.name ?? "integration"}?`}
        description="Nothing more is sent to it, and messages still waiting are marked failed. It cannot be resumed."
        confirmLabel="Archive"
        pending={archive.isPending}
        onConfirm={onArchive}
      />
    </section>
  );
}
