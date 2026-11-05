"use client";

import { DEFAULT_PAGE_SIZE, WEBHOOK_DELIVERY_STATUSES, WEBHOOK_DELIVERY_STATUS_LABEL, WEBHOOK_EVENT_LABEL, isWebhookEvent, type WebhookDeliveryStatus } from "@fa/shared";
import { List, RotateCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useDeliveries, useRetryDelivery, type Integration } from "./integration-queries";

const TONE: Record<WebhookDeliveryStatus, Tone> = { PENDING: "warning", DELIVERED: "success", FAILED: "danger" };

/** The delivery log of one integration (T-872, D-305): every try's outcome, a status filter, and "Retry" for a failed one. */
export function IntegrationDeliveriesDialog({ integration, onClose }: { integration: Integration | null; onClose: () => void }) {
  return (
    <Dialog open={integration !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">{integration && <Log key={integration.id} integration={integration} />}</DialogContent>
    </Dialog>
  );
}

function Log({ integration }: { integration: Integration }) {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<WebhookDeliveryStatus | "">("");
  const { data, error, isPending, refetch } = useDeliveries(integration.id, page, DEFAULT_PAGE_SIZE, status);
  const retry = useRetryDelivery();

  const onRetry = (deliveryId: string) =>
    retry.mutate(
      { id: integration.id, deliveryId },
      { onSuccess: () => toast.success("Back in the queue. It is sent within a few seconds."), onError: (err) => toast.error(errorMessage(err)) },
    );

  return (
    <>
      <DialogHeader>
        <DialogTitle>Deliveries: {integration.name}</DialogTitle>
        <DialogDescription>Each event is tried up to 5 times, then marked failed. Waiting ones are tried again after 1, 5, 30 and 120 minutes.</DialogDescription>
      </DialogHeader>
      <label className="flex items-center gap-2 text-sm">
        Show
        <select
          className="h-9 rounded-md border bg-background px-2 text-sm"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value as WebhookDeliveryStatus | "");
            setPage(1);
          }}
        >
          <option value="">All</option>
          {WEBHOOK_DELIVERY_STATUSES.map((s) => (
            <option key={s} value={s}>
              {WEBHOOK_DELIVERY_STATUS_LABEL[s]}
            </option>
          ))}
        </select>
      </label>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <div className="grid gap-2" aria-busy="true">
          <Skeleton className="h-14 rounded-lg" />
          <Skeleton className="h-14 rounded-lg" />
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState icon={List} title="No deliveries" hint="Events appear here when they are sent. Use Send test to try the address." compact />
      ) : (
        <div className="max-h-[50vh] overflow-y-auto rounded-xl border">
          <ul className="divide-y">
            {data.items.map((d) => (
              <li key={d.id} className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 text-sm">
                  <p className="flex flex-wrap items-center gap-2">
                    <StatusBadge tone={TONE[d.status]}>{WEBHOOK_DELIVERY_STATUS_LABEL[d.status]}</StatusBadge>
                    <span className="font-medium">{isWebhookEvent(d.event) ? WEBHOOK_EVENT_LABEL[d.event] : "Test message"}</span>
                  </p>
                  <p className="tabular mt-1 text-xs text-muted-foreground">
                    {formatDateTimeWithYear(d.createdAt)} · {d.attempts} {d.attempts === 1 ? "try" : "tries"}
                    {d.lastStatusCode ? ` · answer ${d.lastStatusCode}` : ""}
                    {d.status === "PENDING" && d.attempts > 0 ? ` · next ${formatDateTimeWithYear(d.nextAttemptAt)}` : ""}
                  </p>
                  {d.lastError && <p className="mt-1 text-xs text-danger">{d.lastError}</p>}
                </div>
                {d.status === "FAILED" && !integration.archivedAt && (
                  <Button variant="outline" size="sm" disabled={retry.isPending} onClick={() => onRetry(d.id)}>
                    <RotateCw /> Retry
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </>
  );
}
