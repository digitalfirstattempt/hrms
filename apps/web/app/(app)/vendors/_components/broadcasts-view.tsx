"use client";

import { useState } from "react";
import {
  DEFAULT_PAGE_SIZE,
  ROLE_LABEL,
  VENDOR_BROADCAST_DELIVERIES,
  VENDOR_BROADCAST_DELIVERY_LABEL,
  VENDOR_BROADCAST_KINDS,
  VENDOR_BROADCAST_KIND_LABEL,
  canAccess,
  canBroadcastToVendors,
  findNavItem,
} from "@fa/shared";
import { Lock, Megaphone, Plus } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { StatusBadge } from "@/components/patterns/status-badge";
import { VendorBroadcastKindBadge } from "@/components/patterns/vendor-broadcast-kind-badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { vendorCode } from "@/lib/codes";
import { formatDateTime, formatDateTimeWithYear } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { BroadcastFormSheet } from "./broadcast-form-sheet";
import { useBroadcastRecipients, useVendorBroadcasts, type VendorBroadcast } from "./queries";
import { VendorsViewSwitch } from "./view-switch";

const ALL = "all";

/**
 * Bulk vendor job broadcasts (T-890, F-157, D-300 to D-302): notices to chosen vendors about a new job, a
 * change to one or its closure, with how many vendors each reached and have opened it. Owner and Manager;
 * the API scopes the rows by client manager and the vendors by owner. Kind, search and page live in the URL.
 */
export function BroadcastsView() {
  const me = useCurrentUser();
  const item = findNavItem("vendors", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item) || !canBroadcastToVendors(me.role)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't send vendor broadcasts. Ask your manager if you need it.`} />;
  }
  return <BroadcastsList />;
}

function BroadcastsList() {
  const [composing, setComposing] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const kind = VENDOR_BROADCAST_KINDS.find((k) => k === searchParams.get("kind"));
  const { data, isPending, error, isFetching } = useVendorBroadcasts({ q: q || undefined, kind, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const filtered = Boolean(q || kind);
  const open = data?.items.find((b) => b.id === openId) ?? null;

  return (
    <>
      <PageHeader
        title="Vendor broadcasts"
        description="Tell chosen vendors about a new job, a change to one or its closure, and see who has opened it."
        actions={
          <div className="flex max-w-full flex-wrap items-center gap-2">
            <VendorsViewSwitch current="broadcasts" />
            <Button type="button" size="sm" onClick={() => setComposing(true)}>
              <Plus /> New broadcast
            </Button>
          </div>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search by job title" label="Search broadcasts" />
          <Select value={kind ?? ALL} onValueChange={(v) => setParams({ kind: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-44" aria-label="Filter by kind">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All kinds</SelectItem>
              {VENDOR_BROADCAST_KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {VENDOR_BROADCAST_KIND_LABEL[k]}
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
          <EmptyState icon={Megaphone} title={filtered ? "No broadcasts match these filters" : "No broadcasts yet"} hint={filtered ? "Try another filter or search." : "Send the first one with New broadcast."} />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Job</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Kind</TableHead>
                  <TableHead className="text-overline uppercase">Delivery</TableHead>
                  <TableHead className="hidden text-overline uppercase lg:table-cell">Sent</TableHead>
                  <TableHead className="w-24 text-overline uppercase">
                    <span className="sr-only">Open</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell className="min-w-32 max-w-72 whitespace-normal">
                      <span className="block font-medium">{b.jobTitle}</span>
                      <span className="mt-1 block sm:hidden">
                        <VendorBroadcastKindBadge kind={b.kind} />
                      </span>
                      <span className="block text-xs text-muted-foreground lg:hidden">{formatDateTime(b.createdAt)}</span>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      <VendorBroadcastKindBadge kind={b.kind} />
                    </TableCell>
                    <TableCell className="tabular whitespace-normal text-xs sm:text-sm">
                      <span className="block">{b.recipientCount} sent</span>
                      <span className="block">{b.seenCount} seen</span>
                    </TableCell>
                    <TableCell className="hidden whitespace-normal lg:table-cell">
                      <span className="block">{formatDateTime(b.createdAt)}</span>
                      <span className="block text-xs text-muted-foreground">by {b.sentByName}</span>
                    </TableCell>
                    <TableCell>
                      <Button type="button" variant="outline" size="sm" onClick={() => setOpenId(b.id)} aria-label={`Open broadcast about ${b.jobTitle}`}>
                        Open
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
      <BroadcastFormSheet open={composing} onOpenChange={setComposing} onSent={(b) => { setComposing(false); setOpenId(b.id); }} />
      <Sheet open={open !== null} onOpenChange={(next) => !next && setOpenId(null)}>
        <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">{open && <BroadcastDetail key={open.id} broadcast={open} />}</SheetContent>
      </Sheet>
    </>
  );
}

function BroadcastDetail({ broadcast }: { broadcast: VendorBroadcast }) {
  const [delivery, setDelivery] = useState<(typeof VENDOR_BROADCAST_DELIVERIES)[number] | undefined>();
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useBroadcastRecipients(broadcast.id, { delivery, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, setPage);
  return (
    <>
      <SheetHeader>
        <SheetTitle>{broadcast.jobTitle}</SheetTitle>
        <SheetDescription>
          Sent {formatDateTimeWithYear(broadcast.createdAt)} by {broadcast.sentByName}
        </SheetDescription>
      </SheetHeader>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 px-4 pb-6">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <VendorBroadcastKindBadge kind={broadcast.kind} />
          <span className="tabular text-muted-foreground">
            {broadcast.recipientCount} sent · {broadcast.seenCount} seen
          </span>
        </div>
        {broadcast.message ? <p className="text-sm whitespace-pre-wrap">{broadcast.message}</p> : <p className="text-sm text-muted-foreground">No message was added.</p>}
        <section aria-labelledby="broadcast-recipients" className="grid gap-2">
          <div className="flex items-center justify-between gap-2">
            <h3 id="broadcast-recipients" className="text-overline text-muted-foreground uppercase">
              Vendors
            </h3>
            <Select
              value={delivery ?? ALL}
              onValueChange={(v) => {
                setDelivery(v === ALL ? undefined : (v as (typeof VENDOR_BROADCAST_DELIVERIES)[number]));
                setPage(1);
              }}
            >
              <SelectTrigger className="w-36" aria-label="Filter by delivery">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All vendors</SelectItem>
                {VENDOR_BROADCAST_DELIVERIES.map((d) => (
                  <SelectItem key={d} value={d}>
                    {VENDOR_BROADCAST_DELIVERY_LABEL[d]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {error ? (
            <LoadError error={error} compact />
          ) : isPending ? (
            <Skeleton className="h-24" />
          ) : data.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">No vendors match.</p>
          ) : (
            <ul className="grid gap-2">
              {data.items.map((r) => (
                <li key={r.vendorId} className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="block font-medium">{r.vendorName}</span>
                    <span className="block font-mono text-xs text-muted-foreground">{vendorCode(r.vendorCode)}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <StatusBadge tone={r.delivery === "SEEN" ? "success" : "neutral"}>{VENDOR_BROADCAST_DELIVERY_LABEL[r.delivery]}</StatusBadge>
                    {r.seenAt && <span className="block text-xs text-muted-foreground">{formatDateTime(r.seenAt)}</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </section>
      </div>
    </>
  );
}
