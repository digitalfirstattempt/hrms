"use client";

import Link from "next/link";
import { useState } from "react";
import { DEFAULT_PAGE_SIZE, MATURITY_STATUSES, MATURITY_STATUS_LABEL, ROLE_LABEL, canAccess, canWriteInvoices, findNavItem, type MaturityStatus } from "@fa/shared";
import { createInvoiceHref } from "@/lib/invoice-links";
import { CalendarClock, FilePlus, Lock, Pencil } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { StatCard } from "@/components/patterns/stat-card";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDate } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { BillingDaysDialog } from "./billing-days-dialog";
import { useBillingDue, type BillingDue } from "./queries";

const ALL = "all";

const BASIS_LABEL = {
  JD_PERCENT: "JD percent",
  JD_SLAB: "JD salary slab",
  JD_FLAT: "JD fee",
  SOURCING: "Sourcing fee",
  CLIENT_PERCENT: "Client percent",
  CLIENT_SLAB: "Client CTC slab",
  CLIENT_MILESTONE: "Client fee, all milestones",
  CLIENT: "Client fee",
} as const;

/** The joining value a fee waits for (T-1797), shown under the empty amount. */
const MISSING_LABEL = { OFFERED_CTC: "Needs the offered CTC", MONTHLY_TAKE_HOME: "Needs the monthly take-home" } as const;

/** "in 20 days", "today", "15 days ago": how far the maturity day is from today. */
function maturityNote(days: number): string {
  if (days === 0) return "today";
  const n = Math.abs(days);
  const unit = n === 1 ? "day" : "days";
  return days > 0 ? `in ${n} ${unit}` : `${n} ${unit} ago`;
}

/**
 * Billing due (T-802, D-137): the placements still to bill, each with the day it matures (joining
 * date + the client's billing days at the time it was scheduled). Same roles and scope as Invoices
 * (the API enforces them). Search, status and page live in the URL. The Owner and Accounts can edit
 * one placement's billing days (T-806, D-140).
 */
export function BillingDueView() {
  const me = useCurrentUser();
  const item = findNavItem("invoices", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <BillingDueList />;
}

function BillingDueList() {
  const me = useCurrentUser();
  const canEdit = canWriteInvoices(me.role);
  const [editing, setEditing] = useState<BillingDue | null>(null);
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const status = MATURITY_STATUSES.find((s) => s === searchParams.get("status"));

  const { data, isPending, error, isFetching } = useBillingDue({ q: q || undefined, status, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const filtered = Boolean(q || status);

  return (
    <>
      <PageHeader
        title="Billing due"
        description="Placed candidates still to bill, and the day each one matures: joining date plus the client's billing days."
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="grid grid-cols-2 gap-3">
          <StatCard label="Due now" value={data ? String(data.dueCount) : undefined} hint={data?.blockedCount ? `${data.blockedCount} can't be invoiced yet` : undefined} error={Boolean(error)} />
          <StatCard label="Upcoming" value={data ? String(data.upcomingCount) : undefined} error={Boolean(error)} />
        </div>
        {data && data.selectionCount > 0 && (
          <p className="text-sm text-muted-foreground">
            {data.selectionCount} selected {data.selectionCount === 1 ? "candidate" : "candidates"} of clients billed per selection {data.selectionCount === 1 ? "is" : "are"} also ready to invoice and not in this list.{" "}
            {canEdit && (
              <Link href="/invoices?new=1" className="font-medium text-primary hover:underline">
                Raise invoice
              </Link>
            )}
          </p>
        )}

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search candidate, job or client" label="Search billing due" />
          <Select value={status ?? ALL} onValueChange={(v) => setParams({ status: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-40" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All statuses</SelectItem>
              {MATURITY_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {MATURITY_STATUS_LABEL[s]}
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
            icon={CalendarClock}
            title={filtered ? "No placements match these filters" : "Nothing to bill"}
            hint={filtered ? "Try another status or search." : "Candidates who join (and are not yet invoiced) appear here with their maturity date."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Candidate</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Joined</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Billing days</TableHead>
                  <TableHead className="text-overline uppercase">Matures</TableHead>
                  <TableHead className="hidden text-overline text-right uppercase sm:table-cell">Expected invoice</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Payment due</TableHead>
                  <TableHead className="hidden text-overline uppercase lg:table-cell">Replacement until</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Status</TableHead>
                  {canEdit && <TableHead className="w-28 text-overline uppercase"><span className="sr-only">Actions</span></TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => (
                  <DueRow key={row.joiningId} row={row} onEdit={canEdit ? setEditing : undefined} />
                ))}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
            </div>
          </div>
        )}
      </div>
      <BillingDaysDialog row={editing} onOpenChange={(open) => !open && setEditing(null)} />
    </>
  );
}

const TONE: Record<MaturityStatus, "warning" | "info"> = { DUE: "warning", UPCOMING: "info" };

function DueRow({ row, onEdit }: { row: BillingDue; onEdit?: (row: BillingDue) => void }) {
  return (
    <TableRow>
      <TableCell className="min-w-48 max-w-80">
        <span className="block font-medium whitespace-normal">{row.candidate.name}</span>
        <span className="block text-xs whitespace-normal text-muted-foreground">
          {row.requirement.title}, {row.client.name}
        </span>
        <span className="block text-xs whitespace-normal text-muted-foreground sm:hidden">
          Joined {formatBusinessDate(row.joiningDate)}
          {row.feePaise !== null && ` · ${formatPaise(row.feePaise)}`}
        </span>
        {row.blockedReason && <span className="block text-xs whitespace-normal text-danger">{row.blockedReason}</span>}
      </TableCell>
      <TableCell className="hidden whitespace-nowrap tabular sm:table-cell">{formatBusinessDate(row.joiningDate)}</TableCell>
      <TableCell className="hidden tabular sm:table-cell">{row.billingDays}</TableCell>
      <TableCell className="whitespace-nowrap">
        <span className={cn("block tabular font-medium", row.status === "DUE" && "text-warning")}>{formatBusinessDate(row.maturesOn)}</span>
        <span className="block text-xs text-muted-foreground">{maturityNote(row.daysToMaturity)}</span>
        <div className="mt-1 sm:hidden">
          <StatusBadge tone={TONE[row.status]}>{MATURITY_STATUS_LABEL[row.status]}</StatusBadge>
        </div>
      </TableCell>
      <TableCell className="hidden text-right whitespace-nowrap tabular sm:table-cell">
        {row.expected.amountPaise === null ? "—" : formatPaise(row.expected.amountPaise)}
        {row.expected.basis && <span className="block text-xs text-muted-foreground">{BASIS_LABEL[row.expected.basis]}</span>}
        {row.expected.missing && <span className="block text-xs text-warning">{MISSING_LABEL[row.expected.missing]}</span>}
      </TableCell>
      <TableCell className="hidden whitespace-nowrap md:table-cell">
        <span className={cn("block tabular", row.expected.daysToDue < 0 && "text-danger")}>{formatBusinessDate(row.expected.dueOn)}</span>
        <span className="block text-xs text-muted-foreground">{maturityNote(row.expected.daysToDue)}</span>
      </TableCell>
      <TableCell className="hidden whitespace-nowrap tabular lg:table-cell">
        {row.expected.replacementEndsOn ? formatBusinessDate(row.expected.replacementEndsOn) : "—"}
        {row.expected.replacementEndsOn && <span className="block text-xs text-muted-foreground">{row.expected.reminderHeld ? `Open, reminder from ${formatBusinessDate(row.expected.reminderOn)}` : row.expected.replacementOpen ? "Open" : "Over"}</span>}
      </TableCell>
      <TableCell className="hidden sm:table-cell">
        <StatusBadge tone={TONE[row.status]}>{MATURITY_STATUS_LABEL[row.status]}</StatusBadge>
      </TableCell>
      {onEdit && (
        <TableCell className="whitespace-nowrap">
          {row.status === "DUE" && !row.blockedReason && (
            <Button asChild variant="ghost" size="icon">
              <Link href={createInvoiceHref(row)} aria-label={`Create invoice for ${row.candidate.name}`}>
                <FilePlus />
              </Link>
            </Button>
          )}
          <Button variant="ghost" size="icon" aria-label={`Edit billing days for ${row.candidate.name}`} onClick={() => onEdit(row)}>
            <Pencil />
          </Button>
        </TableCell>
      )}
    </TableRow>
  );
}
