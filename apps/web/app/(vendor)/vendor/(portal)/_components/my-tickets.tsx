"use client";

import { useState } from "react";
import { DEFAULT_PAGE_SIZE, VENDOR_TICKET_KIND_LABEL, VENDOR_TICKET_STATUS_LABEL, isVendorTicketLive } from "@fa/shared";
import { LifeBuoy, Plus } from "lucide-react";
import { toast } from "sonner";
import { DetailList } from "@/components/patterns/detail-list";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { TicketEvidence } from "@/components/patterns/ticket-evidence";
import { TicketSteps } from "@/components/patterns/ticket-steps";
import { VendorTicketStatusBadge } from "@/components/patterns/vendor-ticket-status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { vendorPayoutCode, vendorTicketCode } from "@/lib/codes";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { pageParam, useListParams } from "@/lib/list-params";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { saveBlob } from "@/lib/save-blob";
import { useCurrentVendor } from "@/lib/vendor-session";
import { RaiseTicketSheet } from "./raise-ticket-sheet";
import { useDownloadTicketEvidence, usePortalTickets, useUploadTicketEvidence, type PortalTicket } from "./queries";

/**
 * "Support" (T-884, F-151, D-219 to D-221): the vendor's own tickets about a submission or a payout, with
 * a sheet to read the steps, add evidence while it is live and see the decision. The vendor cannot
 * change a status. The page lives in the URL (`tpage`, apart from the other lists).
 */
export function MyTickets() {
  const { agencyName } = useCurrentVendor();
  const { searchParams, setParams } = useListParams();
  const page = pageParam(searchParams.get("tpage"));
  const { data, isPending, error, isFetching } = usePortalTickets({ page, pageSize: DEFAULT_PAGE_SIZE });
  const [raising, setRaising] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  useClampPage(data, (p) => setParams({ tpage: p > 1 ? String(p) : null }));
  const open = data?.items.find((ticket) => ticket.id === openId) ?? null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Support</CardTitle>
        <CardDescription>Raise a ticket if a submission or a payout looks wrong. Attach proof and follow what {agencyName} decides.</CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div>
          <Button type="button" size="sm" onClick={() => setRaising(true)}>
            <Plus /> Raise a ticket
          </Button>
        </div>
        {error ? (
          <LoadError error={error} compact />
        ) : isPending ? (
          <Skeleton className="h-20" />
        ) : data.items.length === 0 ? (
          <EmptyState compact icon={LifeBuoy} title="No tickets yet" hint="Tickets you raise show up here with their status." />
        ) : (
          <div className="grid gap-3" aria-busy={isFetching}>
            <ul className="grid gap-2">
              {data.items.map((ticket) => (
                <li key={ticket.id}>
                  <TicketRow ticket={ticket} onOpen={() => setOpenId(ticket.id)} />
                </li>
              ))}
            </ul>
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ tpage: p > 1 ? String(p) : null })} />
          </div>
        )}
      </CardContent>
      <RaiseTicketSheet
        open={raising}
        onOpenChange={setRaising}
        onRaised={(ticket) => {
          setRaising(false);
          setOpenId(ticket.id);
        }}
      />
      <Sheet open={open !== null} onOpenChange={(next) => !next && setOpenId(null)}>
        <SheetContent size="lg">{open && <TicketDetail key={open.id} ticket={open} />}</SheetContent>
      </Sheet>
    </Card>
  );
}

function TicketRow({ ticket, onOpen }: { ticket: PortalTicket; onOpen: () => void }) {
  return (
    <article className="grid gap-1 rounded-xl border bg-card px-4 py-3 text-sm" aria-label={`Ticket ${vendorTicketCode(ticket.code)}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{ticket.subject}</span>
        <VendorTicketStatusBadge status={ticket.status} />
      </div>
      <p className="text-xs text-muted-foreground">
        <span className="font-mono">{vendorTicketCode(ticket.code)}</span> · {VENDOR_TICKET_KIND_LABEL[ticket.kind]} · {formatDateTimeWithYear(ticket.createdAt)}
      </p>
      <div>
        <Button type="button" variant="outline" size="sm" onClick={onOpen} aria-label={`Open ticket ${vendorTicketCode(ticket.code)}`}>
          Open
        </Button>
      </div>
    </article>
  );
}

function TicketDetail({ ticket }: { ticket: PortalTicket }) {
  const { agencyName } = useCurrentVendor();
  const download = useDownloadTicketEvidence();
  const upload = useUploadTicketEvidence();
  return (
    <>
      <SheetHeader>
        <p className="font-mono text-xs text-muted-foreground">{vendorTicketCode(ticket.code)}</p>
        <SheetTitle>{ticket.subject}</SheetTitle>
        <SheetDescription>
          {VENDOR_TICKET_KIND_LABEL[ticket.kind]} ticket, raised {formatDateTimeWithYear(ticket.createdAt)}
        </SheetDescription>
      </SheetHeader>
      <SheetBody>
        <div className="flex flex-wrap items-center gap-2">
          <VendorTicketStatusBadge status={ticket.status} />
        </div>
        <DetailList
          items={[
            ticket.candidate && { label: "Candidate", value: ticket.candidate.name },
            ticket.payout && { label: "Payout", value: vendorPayoutCode(ticket.payout.code), mono: true },
            ticket.payout && { label: "Amount", value: <span className="tabular">{formatPaise(ticket.payout.amountPaise)}</span> },
          ]}
        />
        <p className="text-sm whitespace-pre-wrap">{ticket.description}</p>
        {ticket.resolutionNote && (
          <section aria-label="Decision" className="grid gap-1 rounded-xl border bg-muted/40 p-3">
            <h3 className="text-overline text-muted-foreground uppercase">{VENDOR_TICKET_STATUS_LABEL[ticket.status]}</h3>
            <p className="text-sm whitespace-pre-wrap">{ticket.resolutionNote}</p>
          </section>
        )}
        <section aria-labelledby="my-ticket-evidence" className="grid gap-2">
          <h3 id="my-ticket-evidence" className="text-overline text-muted-foreground uppercase">
            Evidence
          </h3>
          <TicketEvidence
            labels={{ own: "you", other: agencyName }}
            evidence={ticket.evidence}
            canAdd={isVendorTicketLive(ticket.status)}
            downloading={download.isPending}
            onDownload={(item) =>
              download.mutate({ id: ticket.id, evidenceId: item.id }, { onSuccess: (blob) => saveBlob(blob, item.fileName), onError: (e) => toast.error(errorMessage(e)) })
            }
            upload={{
              mutate: (file, options) => upload.mutate({ id: ticket.id, file }, { onSuccess: () => { toast.success("Evidence added."); options.onSuccess(); } }),
              isPending: upload.isPending,
              error: upload.error,
              reset: upload.reset,
            }}
          />
        </section>
        <section aria-labelledby="my-ticket-history" className="grid gap-2">
          <h3 id="my-ticket-history" className="text-overline text-muted-foreground uppercase">
            History
          </h3>
          <TicketSteps steps={ticket.steps} agencyName={agencyName} />
        </section>
      </SheetBody>
    </>
  );
}
