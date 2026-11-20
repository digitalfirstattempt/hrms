"use client";

import {
  DEFAULT_PAGE_SIZE,
  NOTIFICATION_EMAIL_STATUSES,
  NOTIFICATION_EMAIL_STATUS_LABEL,
  NOTIFICATION_KINDS,
  NOTIFICATION_KIND_LABEL,
  type NotificationEmailStatus,
  type NotificationKind,
} from "@fa/shared";
import { Mail } from "lucide-react";
import { useState } from "react";
import { DateRangeFilter } from "@/components/patterns/date-filter";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import { useNotificationEmails, type NotificationEmailFilters } from "./notification-event-queries";

const ALL = "all";
const TONE: Record<NotificationEmailStatus, Tone> = { PENDING: "warning", SENT: "success", SKIPPED: "neutral", FAILED: "danger" };

/**
 * Owner-only "Email send log" (T-2168, D-2168): every notification email of the agency, newest first, with whom it
 * went to, the kind, how it stands and the reason it was skipped or failed. Filters for kind, status and dates; the
 * API pages and checks who may read it.
 */
export function NotificationEmailLogSection() {
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<NotificationEmailFilters>({});
  const { data, error, isPending, refetch } = useNotificationEmails(page, DEFAULT_PAGE_SIZE, filters);
  useClampPage(data, setPage);
  const filtered = Object.values(filters).some(Boolean);

  const change = (next: NotificationEmailFilters) => {
    setFilters((current) => ({ ...current, ...next }));
    setPage(1);
  };

  return (
    <section aria-labelledby="notification-email-log-heading" className="grid grid-cols-1 gap-4">
      <div>
        <h2 id="notification-email-log-heading" className="text-xl font-semibold tracking-tight">
          Email send log
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Every notification email, whether it was sent, and why it was skipped or failed. Sent means the mail server accepted it.
        </p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start">
        <Select value={filters.kind ?? ALL} onValueChange={(v) => change({ kind: v === ALL ? undefined : (v as NotificationKind) })}>
          <SelectTrigger className="w-full sm:w-60" aria-label="Filter by notification">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All notifications</SelectItem>
            {NOTIFICATION_KINDS.map((k) => (
              <SelectItem key={k} value={k}>
                {NOTIFICATION_KIND_LABEL[k]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={filters.status ?? ALL} onValueChange={(v) => change({ status: v === ALL ? undefined : (v as NotificationEmailStatus) })}>
          <SelectTrigger className="w-full sm:w-44" aria-label="Filter by status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Every status</SelectItem>
            {NOTIFICATION_EMAIL_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {NOTIFICATION_EMAIL_STATUS_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <DateRangeFilter
          label="Dates"
          fromLabel="Emails from date"
          toLabel="Emails to date"
          from={filters.from ?? ""}
          to={filters.to ?? ""}
          onFrom={(v) => change({ from: v || undefined })}
          onTo={(v) => change({ to: v || undefined })}
        />
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <div className="grid gap-2" aria-busy="true">
          <Skeleton className="h-14 rounded-lg" />
          <Skeleton className="h-14 rounded-lg" />
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={Mail}
          title={filtered ? "No emails match these filters" : "No notification emails yet"}
          hint={filtered ? "Try another notification, status or dates." : "Emails appear here once a notification event has email on."}
          compact
        />
      ) : (
        <div className="rounded-xl border bg-card">
          <ul className="divide-y">
            {data.items.map((e) => (
              <li key={e.id} className="grid gap-1 px-4 py-3 text-sm">
                <p className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone={TONE[e.status]}>{NOTIFICATION_EMAIL_STATUS_LABEL[e.status]}</StatusBadge>
                  <span className="font-medium">{e.label}</span>
                  {e.reminder && <span className="text-xs text-muted-foreground">Reminder</span>}
                </p>
                <p className="min-w-0 break-words">
                  {e.recipientName} <span className="text-muted-foreground">· {e.recipientEmail}</span>
                  {e.toVendor && <span className="text-muted-foreground"> · Vendor</span>}
                  {e.ccCount > 0 && <span className="text-muted-foreground"> · CC {e.ccCount}</span>}
                </p>
                <p className="min-w-0 break-words text-muted-foreground">{e.subject}</p>
                <p className="tabular text-xs text-muted-foreground">
                  Queued {formatDateTimeWithYear(e.createdAt)}
                  {e.sentAt ? ` · sent ${formatDateTimeWithYear(e.sentAt)}` : ""}
                </p>
                {e.error && <p className="text-xs text-danger">{e.error}</p>}
              </li>
            ))}
          </ul>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </div>
        </div>
      )}
    </section>
  );
}
