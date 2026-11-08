"use client";

import { useState } from "react";
import {
  COLLECTION_FOCUSES,
  COLLECTION_FOCUS_LABEL,
  DEFAULT_PAGE_SIZE,
  ROLE_LABEL,
  canAccess,
  canResolveCollectionEscalation,
  canWriteCollections,
  findNavItem,
} from "@fa/shared";
import { Lock, PhoneCall } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { StatCard } from "@/components/patterns/stat-card";
import { InvoiceStandingBadge } from "@/components/patterns/invoice-standing-badge";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDate, formatDateTime } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { FollowUpSheet } from "./collection-follow-up-sheet";
import { useCollections, type CollectionRow } from "./queries";
import { InvoicesViewSwitch } from "./view-switch";

const ALL = "all";

/**
 * Collections follow-up (T-861, F-128, D-177 to D-179): overdue invoices with where each one stands,
 * the reminders sent, the open promise to pay and any escalation, and a sheet to act on one. Same
 * roles and scope as Invoices (the API enforces them); recording promises and raising escalations is
 * the Owner and Accounts, resolving an escalation the Owner and the client's Manager. Filter, search
 * and page live in the URL.
 */
export function CollectionsView() {
  const me = useCurrentUser();
  const item = findNavItem("invoices", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <CollectionsList />;
}

function CollectionsList() {
  const me = useCurrentUser();
  const [openId, setOpenId] = useState<string | null>(null);
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const focus = COLLECTION_FOCUSES.find((f) => f === searchParams.get("focus"));
  const { data, isPending, error, isFetching } = useCollections({ q: q || undefined, focus, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const filtered = Boolean(q || focus);
  // The sheet reads the row from the page that is showing, so it closes with its row when a filter drops it.
  const open = data?.items.find((row) => row.invoiceId === openId) ?? null;

  return (
    <>
      <PageHeader
        title="Collections"
        description="Overdue invoices: reminders sent, what the client promised to pay and when, and escalations."
        actions={<InvoicesViewSwitch current="collections" />}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="Overdue invoices" value={data ? String(data.overdueCount) : undefined} error={Boolean(error)} />
          <StatCard label="Overdue amount" value={data ? formatPaise(data.overduePaise) : undefined} error={Boolean(error)} />
          <StatCard label="Missed promises" value={data ? String(data.missedCount) : undefined} error={Boolean(error)} />
          <StatCard label="Escalated" value={data ? String(data.escalatedCount) : undefined} error={Boolean(error)} />
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search client or invoice number" label="Search collections" />
          <Select value={focus ?? ALL} onValueChange={(v) => setParams({ focus: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-44" aria-label="Filter by follow-up">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All overdue</SelectItem>
              {COLLECTION_FOCUSES.map((f) => (
                <SelectItem key={f} value={f}>
                  {COLLECTION_FOCUS_LABEL[f]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <div className="grid gap-2 rounded-xl border bg-card p-4">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState
            icon={PhoneCall}
            title={filtered ? "No overdue invoices match these filters" : "Nothing overdue"}
            hint={filtered ? "Try another filter or search." : "Every issued invoice is paid or not yet due."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Invoice</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Overdue</TableHead>
                  <TableHead className="hidden text-overline text-right uppercase sm:table-cell">Owed</TableHead>
                  <TableHead className="hidden text-overline uppercase lg:table-cell">Reminders</TableHead>
                  <TableHead className="text-overline uppercase">Follow-up</TableHead>
                  <TableHead className="hidden w-24 text-overline uppercase sm:table-cell">
                    <span className="sr-only">Open</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => (
                  <FollowUpRow key={row.invoiceId} row={row} onOpen={() => setOpenId(row.invoiceId)} />
                ))}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
            </div>
          </div>
        )}
      </div>
      <FollowUpSheet
        row={open}
        canWrite={canWriteCollections(me.role)}
        canResolve={canResolveCollectionEscalation(me.role)}
        onOpenChange={(next) => !next && setOpenId(null)}
      />
    </>
  );
}

function FollowUpRow({ row, onOpen }: { row: CollectionRow; onOpen: () => void }) {
  const { commitment, escalation, reminders } = row;
  const overdue = row.standing === "OVERDUE";
  const days = overdue ? `${row.daysOverdue} ${row.daysOverdue === 1 ? "day" : "days"}` : "—";
  return (
    <TableRow>
      <TableCell className="min-w-44 max-w-72">
        <span className="block font-medium whitespace-normal">{row.clientName}</span>
        <span className="block font-mono text-xs text-muted-foreground">{row.number}</span>
        <span className="block text-xs text-muted-foreground sm:hidden">
          {overdue ? `${formatPaise(row.outstandingPaise + row.debitOwedPaise)} · ${days} overdue` : <InvoiceStandingBadge standing={row.standing} />}
        </span>
        <Button type="button" variant="outline" size="sm" className="mt-2 sm:hidden" onClick={onOpen} aria-label={`Follow up ${row.number}`}>
          Follow up
        </Button>
      </TableCell>
      <TableCell className="hidden whitespace-nowrap md:table-cell">
        {overdue ? <span className="block font-medium text-danger tabular">{days}</span> : <InvoiceStandingBadge standing={row.standing} />}
        <span className="block text-xs text-muted-foreground">due {formatBusinessDate(row.dueDate)}</span>
      </TableCell>
      <TableCell className="hidden text-right font-medium whitespace-nowrap tabular sm:table-cell">
        {formatPaise(row.outstandingPaise + row.debitOwedPaise)}
        {row.debitOwedPaise > 0 ? <span className="block text-xs font-normal text-muted-foreground">incl. {formatPaise(row.debitOwedPaise)} debit note</span> : null}
      </TableCell>
      <TableCell className="hidden whitespace-nowrap lg:table-cell">
        {reminders.count === 0 ? (
          <span className="text-muted-foreground">None sent</span>
        ) : (
          <>
            <span className="block tabular">{reminders.count} sent</span>
            {reminders.lastAt && <span className="block text-xs text-muted-foreground">last {formatDateTime(reminders.lastAt)}</span>}
          </>
        )}
      </TableCell>
      <TableCell className="min-w-36">
        <div className="flex flex-wrap items-center gap-1.5">
          {commitment ? (
            <StatusBadge tone={commitment.missed ? "danger" : "info"}>{commitment.missed ? "Missed" : "Promised"}</StatusBadge>
          ) : (
            <StatusBadge tone="neutral">No commitment</StatusBadge>
          )}
          {row.disputed && <StatusBadge tone="warning">Disputed</StatusBadge>}
          {escalation && <StatusBadge tone="warning">Escalated</StatusBadge>}
        </div>
        {commitment && (
          <span className="mt-1 block text-xs whitespace-normal text-muted-foreground">
            {formatPaise(commitment.amountPaise)} by {formatBusinessDate(commitment.promisedOn)}
          </span>
        )}
      </TableCell>
      <TableCell className="hidden sm:table-cell">
        <Button type="button" variant="outline" size="sm" onClick={onOpen} aria-label={`Follow up ${row.number}`}>
          Follow up
        </Button>
      </TableCell>
    </TableRow>
  );
}
