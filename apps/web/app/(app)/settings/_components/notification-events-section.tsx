"use client";

import { ROLE_LABEL } from "@fa/shared";
import { BellRing, MailWarning, Pencil } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { NotificationEventDialog } from "./notification-event-dialog";
import { useNotificationEvents, type NotificationEvent } from "./notification-event-queries";

/** One line that says how a kind is delivered. */
function summary(e: NotificationEvent): string {
  const parts = [`In-app ${e.inApp ? "on" : "off"}`, `Email ${e.email ? "on" : "off"}`];
  const also = [...e.recipientRoles.map((r) => `every ${ROLE_LABEL[r]}`), ...e.recipients.map((p) => p.name)];
  if (also.length > 0) parts.push(`Also: ${also.join(", ")}`);
  if (e.ccEmails.length > 0) parts.push(`CC ${e.ccEmails.length}`);
  if (e.reminderAfterHours !== null) parts.push(`Reminder after ${e.reminderAfterHours} h`);
  return parts.join(" · ");
}

/**
 * Owner-only "Notification events" (T-2148, D-2148): per notification kind, in-app and email on or off, who else gets
 * it, addresses copied on the email and the reminder for an unread notice. The API checks who may change it.
 */
export function NotificationEventsSection() {
  const { data, error, isPending, refetch } = useNotificationEvents();
  const [editing, setEditing] = useState<NotificationEvent | null>(null);

  return (
    <section aria-labelledby="notification-events-heading" className="grid gap-4">
      <div>
        <h2 id="notification-events-heading" className="text-xl font-semibold tracking-tight">
          Notification events
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          How each notification reaches people: the in-app bell, email, who else gets it and who is copied. People who are not Owner or Accounts, and every copied address, see amounts as hidden.
        </p>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <div className="grid gap-3" aria-busy="true">
          <Skeleton className="h-16 rounded-xl" />
          <Skeleton className="h-16 rounded-xl" />
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState icon={BellRing} title="No notification kinds" compact />
      ) : (
        <>
          {!data.emailSetUp && (
            <p role="status" className="flex items-start gap-2 rounded-xl border bg-muted/40 px-4 py-3 text-sm">
              <MailWarning className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              Email is not set up, so emails are skipped and logged. In-app notices still go out.
            </p>
          )}
          <div className="rounded-xl border bg-card">
            <ul className="divide-y">
              {data.items.map((e) => (
                <li key={e.kind} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium">{e.label}</p>
                      {e.required && <Badge variant="outline">Required</Badge>}
                      {!e.platformEnabled && <Badge variant="secondary">Off for every agency</Badge>}
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">{summary(e)}</p>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => setEditing(e)} aria-label={`Edit ${e.label}`}>
                    <Pencil /> Edit
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
      <NotificationEventDialog event={editing} onOpenChange={(open) => !open && setEditing(null)} />
    </section>
  );
}
