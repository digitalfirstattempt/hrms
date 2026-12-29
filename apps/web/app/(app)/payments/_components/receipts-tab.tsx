"use client";

import { DEFAULT_PAGE_SIZE, PAYMENT_METHOD_LABEL } from "@fa/shared";
import { Ban, Wallet } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { StatCard } from "@/components/patterns/stat-card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { receiptCode } from "@/lib/codes";
import { formatBusinessDate } from "@/lib/datetime";
import { useListParams, type SetParams } from "@/lib/list-params";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { STICKY_ACTION } from "@/lib/sticky-action";
import { cn } from "@/lib/utils";
import { useCan } from "@/lib/permissions";
import { useReceipts, type Receipt } from "./queries";

const ALL = "all";
const BALANCE = "balance";

/**
 * Receipts (T-859, F-126, D-243): what each client paid, how much of it is allocated to invoices and how much
 * is still unallocated. Accounts and the Owner allocate (while a balance is left) and void (while nothing is
 * allocated); a Manager reads their own clients'. Search and filter live in the URL.
 */
export function ReceiptsTab({
  canWrite,
  setParams,
  onAllocate,
  onVoid,
}: {
  canWrite: boolean;
  setParams: SetParams;
  onAllocate: (receipt: Receipt) => void;
  onVoid: (receipt: Receipt) => void;
}) {
  const { searchParams, page } = useListParams();
  const canAllocate = useCan("receipts", "edit") && canWrite;
  const canVoid = useCan("receipts", "delete") && canWrite;
  const q = searchParams.get("q") ?? "";
  const balanceOnly = searchParams.get("show") === BALANCE;
  const { data, isPending, error, isFetching } = useReceipts({ q: q || undefined, unallocated: balanceOnly || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const filtered = Boolean(q || balanceOnly);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="grid grid-cols-2 gap-3">
        <StatCard label={filtered ? "Received (matching)" : "Received"} value={data ? formatPaise(data.totalAmountPaise) : undefined} error={Boolean(error)} />
        <StatCard label={filtered ? "Unallocated (matching)" : "Unallocated"} value={data ? formatPaise(data.totalUnallocatedPaise) : undefined} error={Boolean(error)} />
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search reference, client or receipt" label="Search receipts" />
        <Select value={balanceOnly ? BALANCE : ALL} onValueChange={(v) => setParams({ show: v === BALANCE ? BALANCE : null, page: null })}>
          <SelectTrigger className="w-full sm:w-52" aria-label="Filter receipts by balance">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All receipts</SelectItem>
            <SelectItem value={BALANCE}>With a balance to allocate</SelectItem>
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
          icon={Wallet}
          title={filtered ? "No receipts match these filters" : "No receipts yet"}
          hint={filtered ? "Try another search or show all receipts." : canWrite ? "Record the money a client paid, then allocate it to their invoices." : "Receipts for your clients appear here once Accounts records them."}
        />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">Receipt</TableHead>
                <TableHead className="text-overline uppercase">Received on</TableHead>
                <TableHead className="text-overline uppercase">Paid by</TableHead>
                <TableHead className="text-overline text-right uppercase">Amount</TableHead>
                <TableHead className="text-overline text-right uppercase">Unallocated</TableHead>
                {(canAllocate || canVoid) && (
                  <TableHead className={cn("w-0", STICKY_ACTION)}>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((receipt) => (
                <TableRow key={receipt.id} className="group">
                  <TableCell className="min-w-48 max-w-72">
                    <span className="block font-medium whitespace-normal">{receipt.client.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      <span className="font-mono">{receiptCode(receipt.code)}</span>
                      {receipt.voided && " · Voided"}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{formatBusinessDate(receipt.receivedOn)}</TableCell>
                  <TableCell className="min-w-32">
                    <span className="block">{PAYMENT_METHOD_LABEL[receipt.method]}</span>
                    {receipt.reference && <span className="block text-xs text-muted-foreground">{receipt.reference}</span>}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    <span className="block font-medium">{formatPaise(receipt.amountPaise)}</span>
                    <span className="block text-xs text-muted-foreground">{formatPaise(receipt.allocatedPaise)} allocated</span>
                  </TableCell>
                  <TableCell className={cn("text-right whitespace-nowrap", receipt.unallocatedPaise > 0 && "font-medium text-warning")}>{receipt.voided ? "—" : formatPaise(receipt.unallocatedPaise)}</TableCell>
                  {(canAllocate || canVoid) && (
                    <TableCell className={cn("text-right whitespace-nowrap", STICKY_ACTION)}>
                      {canAllocate && !receipt.voided && receipt.unallocatedPaise > 0 && (
                        <Button variant="outline" size="sm" onClick={() => onAllocate(receipt)} aria-label={`Allocate ${receiptCode(receipt.code)} from ${receipt.client.name}`}>
                          Allocate
                        </Button>
                      )}
                      {canVoid && !receipt.voided && receipt.allocatedPaise === 0 && (
                        <Button variant="ghost" size="sm" className="ml-1" onClick={() => onVoid(receipt)} aria-label={`Void ${receiptCode(receipt.code)} from ${receipt.client.name}`}>
                          <Ban /> Void
                        </Button>
                      )}
                    </TableCell>
                  )}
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
  );
}
