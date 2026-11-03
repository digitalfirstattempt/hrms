"use client";

import { useState } from "react";
import {
  DEFAULT_PAGE_SIZE,
  ROLE_LABEL,
  VENDOR_TICKET_KINDS,
  VENDOR_TICKET_KIND_LABEL,
  VENDOR_TICKET_STATUSES,
  VENDOR_TICKET_STATUS_LABEL,
  canAccess,
  findNavItem,
} from "@fa/shared";
import { LifeBuoy, Lock } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { VendorTicketStatusBadge } from "@/components/patterns/vendor-ticket-status-badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { vendorPayoutCode, vendorTicketCode } from "@/lib/codes";
import { formatDateTime } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { TicketSheet } from "./ticket-sheet";
import { useVendorTickets, type VendorTicket } from "./queries";
import { VendorsViewSwitch } from "./view-switch";

const ALL = "all";

/**
 * Vendor support and payout dispute desk (T-884, F-151, D-219 to D-221): the tickets vendors raised from
 * their portal, with a sheet to take one into review, add evidence and decide it. The API narrows the
 * list by role (Owner all, Manager own vendors, Accounts payout tickets) and enforces every step.
 * Status, kind, search and page live in the URL.
 */
export function TicketsView() {
  const me = useCurrentUser();
  const item = findNavItem("vendors", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <TicketsList />;
}

function TicketsList() {
  const [openId, setOpenId] = useState<string | null>(null);
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const status = VENDOR_TICKET_STATUSES.find((s) => s === searchParams.get("status"));
  const kind = VENDOR_TICKET_KINDS.find((k) => k === searchParams.get("kind"));
  const { data, isPending, error, isFetching } = useVendorTickets({ q: q || undefined, status, kind, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const filtered = Boolean(q || status || kind);
  // The sheet reads the ticket from the page that is showing, so a decision refreshes it in place.
  const open = data?.items.find((ticket) => ticket.id === openId) ?? null;

  return (
    <>
      <PageHeader title="Vendor tickets" description="Submission and payout disputes raised by vendors: review them, ask for evidence and record the decision." actions={<VendorsViewSwitch current="tickets" />} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search subject, vendor or candidate" label="Search tickets" />
          <Select value={status ?? ALL} onValueChange={(v) => setParams({ status: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-40" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All statuses</SelectItem>
              {VENDOR_TICKET_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {VENDOR_TICKET_STATUS_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={kind ?? ALL} onValueChange={(v) => setParams({ kind: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-40" aria-label="Filter by kind">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All kinds</SelectItem>
              {VENDOR_TICKET_KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {VENDOR_TICKET_KIND_LABEL[k]}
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
          <EmptyState icon={LifeBuoy} title={filtered ? "No tickets match these filters" : "No tickets yet"} hint={filtered ? "Try another filter or search." : "When a vendor raises a dispute from its portal, it shows up here."} />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Ticket</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Vendor</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">About</TableHead>
                  <TableHead className="text-overline uppercase">Status</TableHead>
                  <TableHead className="hidden text-overline uppercase lg:table-cell">Raised</TableHead>
                  <TableHead className="w-24 text-overline uppercase">
                    <span className="sr-only">Open</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((ticket) => (
                  <TicketRow key={ticket.id} ticket={ticket} onOpen={() => setOpenId(ticket.id)} />
                ))}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
            </div>
          </div>
        )}
      </div>
      <TicketSheet ticket={open} onOpenChange={(next) => !next && setOpenId(null)} />
    </>
  );
}

function TicketRow({ ticket, onOpen }: { ticket: VendorTicket; onOpen: () => void }) {
  return (
    <TableRow>
      <TableCell className="min-w-44 max-w-72">
        <span className="block font-mono text-xs text-muted-foreground">{vendorTicketCode(ticket.code)}</span>
        <span className="block font-medium whitespace-normal">{ticket.subject}</span>
        <span className="block text-xs text-muted-foreground md:hidden">{ticket.vendor.name}</span>
      </TableCell>
      <TableCell className="hidden md:table-cell">{ticket.vendor.name}</TableCell>
      <TableCell className="hidden whitespace-normal sm:table-cell">
        <span className="block text-xs text-muted-foreground">{VENDOR_TICKET_KIND_LABEL[ticket.kind]}</span>
        {ticket.candidate?.name ?? (ticket.payout ? ticketPayoutLabel(ticket) : "")}
      </TableCell>
      <TableCell>
        <VendorTicketStatusBadge status={ticket.status} />
      </TableCell>
      <TableCell className="hidden whitespace-nowrap lg:table-cell">{formatDateTime(ticket.createdAt)}</TableCell>
      <TableCell>
        <Button type="button" variant="outline" size="sm" onClick={onOpen} aria-label={`Open ticket ${vendorTicketCode(ticket.code)}`}>
          Open
        </Button>
      </TableCell>
    </TableRow>
  );
}

function ticketPayoutLabel(ticket: VendorTicket) {
  return ticket.payout ? `Payout ${vendorPayoutCode(ticket.payout.code)}` : "";
}
