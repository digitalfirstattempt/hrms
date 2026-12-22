"use client";

import { AGING_BUCKETS, DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { Hourglass, Lock } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { StatCard } from "@/components/patterns/stat-card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useListParams } from "@/lib/list-params";
import { debitNoteHint } from "@/lib/debit-note-hint";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { useReceivablesAging } from "./queries";

/**
 * Receivables aging (T-860, F-127, D-158): what each client still owes on issued invoices, by the age
 * of the invoice in 0–30, 31–60, 61–90 and 90+ day buckets. Same roles and scope as Invoices (the API
 * enforces them). Search and page live in the URL. Read-only.
 */
export function ReceivablesAgingView() {
  const me = useCurrentUser();
  const item = findNavItem("invoices", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <AgingList />;
}

function AgingList() {
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const { data, isPending, error, isFetching } = useReceivablesAging({ q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  return (
    <>
      <PageHeader
        title="Receivables aging"
        description="What clients still owe on issued invoices, by how old the invoice is (days since the invoice date)."
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {AGING_BUCKETS.map((bucket, i) => {
            const total = data?.buckets[i];
            return (
              <StatCard
                key={bucket.key}
                label={total ? `${bucket.label} · ${total.invoiceCount} ${total.invoiceCount === 1 ? "invoice" : "invoices"}` : bucket.label}
                value={total ? formatPaise(total.outstandingPaise) : undefined}
                hint={debitNoteHint(total?.debitOwedPaise)}
                error={Boolean(error)}
              />
            );
          })}
        </div>

        <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search client" label="Search receivables aging" />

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
            icon={Hourglass}
            title={q ? "No clients match this search" : "Nothing outstanding"}
            hint={q ? "Try another name." : "Every issued invoice is paid in full."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Client</TableHead>
                  {AGING_BUCKETS.map((bucket) => (
                    <TableHead key={bucket.key} className="hidden text-overline text-right uppercase md:table-cell">
                      {bucket.label}
                    </TableHead>
                  ))}
                  <TableHead className="text-overline text-right uppercase">Outstanding</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => (
                  <TableRow key={row.client.id}>
                    <TableCell className="min-w-40 max-w-80">
                      <span className="block font-medium whitespace-normal">{row.client.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        {row.invoiceCount} unpaid {row.invoiceCount === 1 ? "invoice" : "invoices"}
                      </span>
                      <span className="block text-xs whitespace-normal text-muted-foreground md:hidden">
                        {row.bucketPaise.flatMap((paise, i) => (paise === 0 ? [] : [`${AGING_BUCKETS[i]?.label}: ${formatPaise(paise)}`])).join(" · ")}
                      </span>
                    </TableCell>
                    {row.bucketPaise.map((paise, i) => (
                      <TableCell key={AGING_BUCKETS[i]?.key} className="hidden text-right whitespace-nowrap tabular md:table-cell">
                        {paise === 0 ? "—" : formatPaise(paise)}
                      </TableCell>
                    ))}
                    <TableCell className="text-right font-medium whitespace-nowrap tabular">
                      {formatPaise(row.outstandingPaise)}
                      {row.debitOwedPaise > 0 && <span className="block text-xs font-normal text-muted-foreground">{debitNoteHint(row.debitOwedPaise)}</span>}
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
    </>
  );
}
