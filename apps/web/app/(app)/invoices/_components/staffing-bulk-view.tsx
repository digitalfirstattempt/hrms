"use client";

import { useState } from "react";
import { DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, canWriteInvoices, findNavItem, isMonth } from "@fa/shared";
import { Lock, UsersRound } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { MonthSwitch } from "@/components/patterns/month-switch";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { currentMonthInIndia, formatMonth, shiftMonth } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { useRaiseStaffingBulk, useStaffingBulk, type StaffingBulkRaised, type StaffingBulkRow } from "./queries";
import { InvoicesViewSwitch } from "./view-switch";

const TONE = { READY: "success", PROBLEM: "danger", INVOICED: "info" } as const;
const LABEL = { READY: "Ready", PROBLEM: "Problem", INVOICED: "Invoiced" } as const;

/** One ticked invoice: the client, and the site for a client billed per site. */
const keyOf = (clientId: string, site: string | null) => `${clientId}|${site ?? ""}`;

/**
 * Raise staffing invoices for every client in one go (T-1071, F-168, D-1124): a month, a preview per client (or per site)
 * with its problems, a tick list, and one button that raises the ticked ones, each on its own number. The API works out
 * every figure with the single-client rules; one failing invoice is reported and the others still go. Owner and Accounts only.
 */
export function StaffingBulkView() {
  const me = useCurrentUser();
  const item = findNavItem("invoices", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item) || !canWriteInvoices(me.role)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't raise staffing invoices. Ask the Owner or Accounts.`} />;
  }
  return <StaffingBulkList />;
}

function StaffingBulkList() {
  const { searchParams, page, setParams } = useListParams();
  const monthParam = searchParams.get("month") ?? "";
  const month = isMonth(monthParam) ? monthParam : shiftMonth(currentMonthInIndia(), -1);
  const q = searchParams.get("q") ?? "";
  const [ticked, setTicked] = useState<Map<string, { clientId: string; site: string | null }>>(new Map());
  const [outcome, setOutcome] = useState<StaffingBulkRaised | null>(null);
  const { data, isPending, error, isFetching } = useStaffingBulk({ month, q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const raise = useRaiseStaffingBulk();

  const readyOnPage = (data?.items ?? []).flatMap((c) => c.rows.filter((r) => r.status === "READY").map((r) => ({ clientId: c.clientId, site: r.site })));
  const allTicked = readyOnPage.length > 0 && readyOnPage.every((r) => ticked.has(keyOf(r.clientId, r.site)));

  const toggle = (clientId: string, site: string | null, on: boolean) => {
    const next = new Map(ticked);
    if (on) next.set(keyOf(clientId, site), { clientId, site });
    else next.delete(keyOf(clientId, site));
    setTicked(next);
  };
  const toggleAll = (on: boolean) => {
    const next = new Map(ticked);
    for (const r of readyOnPage) {
      if (on) next.set(keyOf(r.clientId, r.site), r);
      else next.delete(keyOf(r.clientId, r.site));
    }
    setTicked(next);
  };
  const reset = () => {
    setTicked(new Map());
    setOutcome(null);
    raise.reset();
  };

  const onRaise = () => {
    raise.mutate(
      { month, items: [...ticked.values()] },
      {
        onSuccess: (result) => {
          setOutcome(result);
          setTicked(new Map());
          if (result.failed === 0) toast.success(`${result.raised} invoice${result.raised === 1 ? "" : "s"} raised.`);
          else toast.error(`${result.raised} raised, ${result.failed} failed. See the list below.`);
        },
      },
    );
  };

  const count = ticked.size;
  return (
    <>
      <PageHeader
        title="Staffing invoices for every client"
        description="Preview a month for all payroll staffing clients, tick the ones to bill and raise them together. Each is raised on its own number with the same rules as a single staffing invoice. Approved overtime, incentives and reimbursements are billed with it."
        actions={<InvoicesViewSwitch current="staffing-bulk" />}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <MonthSwitch
            month={month}
            onChange={(next) => {
              setParams({ month: next, page: null });
              reset();
            }}
          />
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search a client" label="Search clients" />
          <Button variant="outline" asChild>
            <Link href={`/invoices/staffing?month=${month}`}>One client</Link>
          </Button>
        </div>

        {outcome && (
          <div role="status" className="grid gap-2 rounded-xl border bg-card p-4">
            <p className="font-medium">
              {outcome.raised} raised, {outcome.failed} not raised for {formatMonth(month)}.
            </p>
            <ul className="grid gap-1 text-sm">
              {outcome.results.map((r) => (
                <li key={keyOf(r.clientId, r.site)} className={r.error ? "text-danger" : undefined}>
                  {r.clientName ?? "Client"}
                  {r.site ? ` (${r.site})` : ""}: {r.error ?? `${r.invoice?.number} · ${formatPaise(r.totalPaise ?? 0)}`}
                </li>
              ))}
            </ul>
          </div>
        )}

        {error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <div className="grid gap-2 rounded-xl border bg-card p-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState icon={UsersRound} title={q ? "No client matches" : "No payroll staffing clients"} hint={q ? "Try another search." : "Clients sold payroll staffing appear here once they have fee terms."} />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      aria-label="Tick every ready invoice on this page"
                      checked={allTicked}
                      disabled={readyOnPage.length === 0}
                      onChange={(e) => toggleAll(e.target.checked)}
                    />
                  </TableHead>
                  <TableHead className="text-overline uppercase">Client</TableHead>
                  <TableHead className="hidden text-overline text-right uppercase sm:table-cell">People</TableHead>
                  <TableHead className="text-overline text-right uppercase">Total</TableHead>
                  <TableHead className="text-overline uppercase">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.flatMap((c) =>
                  c.rows.map((row, i) => (
                    <BulkRow
                      key={keyOf(c.clientId, row.site)}
                      showName={i === 0}
                      clientName={c.clientName}
                      row={row}
                      ticked={ticked.has(keyOf(c.clientId, row.site))}
                      onTick={(on) => toggle(c.clientId, row.site, on)}
                    />
                  )),
                )}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
            </div>
          </div>
        )}

        <div className="sticky bottom-2 flex flex-wrap items-center gap-3 rounded-xl border bg-card p-3">
          <span className="text-sm text-muted-foreground" aria-live="polite">
            {count === 0 ? "Nothing ticked." : `${count} ticked for ${formatMonth(month)}.`}
          </span>
          <Button onClick={onRaise} disabled={count === 0 || raise.isPending} className="ml-auto">
            {raise.isPending ? "Raising…" : count === 0 ? "Raise invoices" : `Raise ${count} invoice${count === 1 ? "" : "s"}`}
          </Button>
          {raise.error && (
            <p role="alert" className="w-full text-sm text-danger">
              {errorMessage(raise.error)}
            </p>
          )}
        </div>
      </div>
    </>
  );
}

function BulkRow({ showName, clientName, row, ticked, onTick }: { showName: boolean; clientName: string; row: StaffingBulkRow; ticked: boolean; onTick: (on: boolean) => void }) {
  const label = row.site ? `${clientName} (${row.site})` : clientName;
  return (
    <TableRow>
      <TableCell>
        <input
          type="checkbox"
          className="size-4 accent-primary"
          aria-label={`Raise the invoice for ${label}`}
          checked={ticked}
          disabled={row.status !== "READY"}
          onChange={(e) => onTick(e.target.checked)}
        />
      </TableCell>
      <TableCell className="min-w-40 max-w-80">
        <span className="block font-medium whitespace-normal">{showName ? clientName : <span className="sr-only">{clientName}</span>}</span>
        {row.site && <span className="block text-xs text-muted-foreground">{row.site}</span>}
        {row.problem && <span className="block text-xs whitespace-normal text-danger">{row.problem}</span>}
        {row.warning && <span className="block text-xs whitespace-normal text-warning">{row.warning}</span>}
        {row.invoice && <span className="block text-xs text-muted-foreground">{row.invoice.number}</span>}
      </TableCell>
      <TableCell className="hidden text-right tabular sm:table-cell">{row.headcount ?? "—"}</TableCell>
      <TableCell className="text-right whitespace-nowrap tabular">{row.totalPaise === null ? "—" : formatPaise(row.totalPaise)}</TableCell>
      <TableCell>
        <StatusBadge tone={TONE[row.status]}>{LABEL[row.status]}</StatusBadge>
      </TableCell>
    </TableRow>
  );
}
