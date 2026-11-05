"use client";

import { useState } from "react";
import {
  DEFAULT_PAGE_SIZE,
  DEPOSIT_KINDS,
  DEPOSIT_KIND_LABEL,
  DEPOSIT_STATUSES,
  DEPOSIT_STATUS_LABEL,
  ROLE_LABEL,
  canAccess,
  canWriteDeposits,
  findNavItem,
  type DepositKind,
  type DepositStatus,
} from "@fa/shared";
import { Lock, PiggyBank } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { StatCard } from "@/components/patterns/stat-card";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { DepositLedgerSheet } from "./deposit-ledger-sheet";
import { OpenDepositForm } from "./open-deposit-form";
import { useDeposits } from "./queries";
import { InvoicesViewSwitch } from "./view-switch";

const ALL = "all";

/**
 * Security deposits and advances (T-907, F-174, D-312 to D-314): money clients hand over and the agency holds. Same roles
 * and scope as Invoices (the API enforces them); the Owner and Accounts open, record and close, the Manager reads their
 * own clients'. Every balance is the API's sum of the ledger. Kind, status, search and page live in the URL.
 */
export function DepositsView() {
  const me = useCurrentUser();
  const item = findNavItem("invoices", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <DepositsList />;
}

function DepositsList() {
  const me = useCurrentUser();
  const [opening, setOpening] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const kind = DEPOSIT_KINDS.find((k) => k === searchParams.get("kind"));
  const status = DEPOSIT_STATUSES.find((s) => s === searchParams.get("status"));
  const { data, isPending, error, isFetching } = useDeposits({ q: q || undefined, kind, status, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const filtered = Boolean(q || kind || status);
  const open = data?.items.find((d) => d.id === openId) ?? null;

  return (
    <>
      <PageHeader
        title="Deposits and advances"
        description="Money clients hand over that we hold for them. Offset it against invoices, refund it, or settle it when the contract ends."
        actions={<InvoicesViewSwitch current="deposits" />}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <StatCard label="Held for clients" value={data ? formatPaise(data.heldPaise) : undefined} error={Boolean(error)} />
          <StatCard label="Open deposits" value={data ? String(data.openCount) : undefined} error={Boolean(error)} />
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search client or title" label="Search deposits" />
          <Select value={kind ?? ALL} onValueChange={(v) => setParams({ kind: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-44" aria-label="Filter by kind">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All kinds</SelectItem>
              {DEPOSIT_KINDS.map((k: DepositKind) => (
                <SelectItem key={k} value={k}>
                  {DEPOSIT_KIND_LABEL[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={status ?? ALL} onValueChange={(v) => setParams({ status: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-40" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All statuses</SelectItem>
              {DEPOSIT_STATUSES.map((s: DepositStatus) => (
                <SelectItem key={s} value={s}>
                  {DEPOSIT_STATUS_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {canWriteDeposits(me.role) && (
            <Button type="button" className="sm:ml-auto" onClick={() => setOpening(true)}>
              <PiggyBank /> Add deposit
            </Button>
          )}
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
            icon={PiggyBank}
            title={filtered ? "No deposits match these filters" : "No deposits yet"}
            hint={filtered ? "Try another filter or search." : "A security deposit or advance a client pays shows here with its balance."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Client</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Kind</TableHead>
                  <TableHead className="text-overline text-right uppercase">Balance</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Status</TableHead>
                  <TableHead className="w-24 text-overline uppercase">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="min-w-40 max-w-64">
                      <span className="block font-medium whitespace-normal">{row.clientName}</span>
                      <span className="block text-xs whitespace-normal text-muted-foreground">
                        {row.title}
                        {row.agreementTitle ? ` · ${row.agreementTitle}` : ""}
                      </span>
                      <span className="mt-1 flex items-center gap-2 text-xs text-muted-foreground md:hidden">
                        {DEPOSIT_KIND_LABEL[row.kind]}
                        <span className="sm:hidden">
                          <StatusBadge tone={row.status === "OPEN" ? "success" : "neutral"}>{DEPOSIT_STATUS_LABEL[row.status]}</StatusBadge>
                        </span>
                      </span>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      {DEPOSIT_KIND_LABEL[row.kind]}
                      <span className="block text-xs text-muted-foreground">
                        {row.openedBy.name} · {formatDateTimeWithYear(row.createdAt)}
                      </span>
                    </TableCell>
                    <TableCell className="text-right font-medium whitespace-nowrap tabular">{formatPaise(row.balancePaise)}</TableCell>
                    <TableCell className="hidden sm:table-cell">
                      <StatusBadge tone={row.status === "OPEN" ? "success" : "neutral"}>{DEPOSIT_STATUS_LABEL[row.status]}</StatusBadge>
                    </TableCell>
                    <TableCell>
                      <Button type="button" size="sm" variant="outline" onClick={() => setOpenId(row.id)} aria-label={`Open ledger of ${row.title} for ${row.clientName}`}>
                        Ledger
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
            </div>
          </div>
        )}
      </div>
      <Dialog open={opening} onOpenChange={setOpening}>
        <DialogContent>{opening && <OpenDepositForm onDone={() => setOpening(false)} />}</DialogContent>
      </Dialog>
      <DepositLedgerSheet deposit={open} onOpenChange={(isOpen) => !isOpen && setOpenId(null)} />
    </>
  );
}
