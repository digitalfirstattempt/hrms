"use client";

import { AUDIT_AREA_LABEL, AUDIT_AREAS, AUDIT_MAX_DAYS, DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { Download, Lock, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { DateRangeFilter } from "@/components/patterns/date-filter";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDay, formatDateTimeWithYear } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { saveBlob } from "@/lib/save-blob";
import { useCurrentUser } from "@/lib/session";
import { ActorFilter } from "./actor-filter";
import { auditExportFileName } from "./format";
import { useAuditEvents, useExportAudit } from "./queries";

const ALL = "all";

/**
 * The Audit Center (T-873, F-140): a read-only record of changes, approvals and sign-ins, read by the
 * API from the logs the other modules already write (D-189). Owner only. Who, area, search and the
 * dates live in the URL; with no area it shows changes and approvals, sign-in window rows included (D-2272), and the sign-in area is a choice (D-190); with no dates the API reads the last 30 days and says which days it read
 * (D-190), so the page prints the API's window and never works one out.
 */
export function AuditView() {
  const me = useCurrentUser();
  const item = findNavItem("audit", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Only the Owner can.`} />;
  }
  return <AuditList description={item.purpose} />;
}

/** The body, rendered only for the Owner, so a refused role never calls the API. */
function AuditList({ description }: { description: string }) {
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const area = AUDIT_AREAS.find((a) => a === searchParams.get("area"));
  const actorId = searchParams.get("actor") ?? undefined;
  const from = searchParams.get("from") ?? "";
  const to = searchParams.get("to") ?? "";

  const filters = { q: q || undefined, area, actorId, from: from || undefined, to: to || undefined };
  const { data, isPending, error, isFetching } = useAuditEvents({ ...filters, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const exportCsv = useExportAudit();

  const filtered = Boolean(q || area || actorId || from || to);

  // The file is the API's: the same filters as the list, every matching row, recorded as an export (D-22154a).
  const onExport = () => {
    const days = data ? { from: data.from, to: data.to } : undefined;
    exportCsv.mutate(filters, {
      onSuccess: (blob) => {
        saveBlob(blob, auditExportFileName(days));
        toast.success("The CSV was downloaded and the export recorded.");
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  return (
    <>
      <PageHeader
        title="Audit Center"
        description={description}
        actions={
          <Button variant="outline" onClick={onExport} disabled={exportCsv.isPending}>
            <Download /> {exportCsv.isPending ? "Preparing…" : "Export CSV"}
          </Button>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search action, record or detail" label="Search audit events" />
          <ActorFilter value={actorId} onChange={(v) => setParams({ actor: v ?? null, page: null })} />
          <Select value={area ?? ALL} onValueChange={(v) => setParams({ area: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-52" aria-label="Filter by area">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Changes and approvals</SelectItem>
              {AUDIT_AREAS.map((a) => (
                <SelectItem key={a} value={a}>
                  {AUDIT_AREA_LABEL[a]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <DateRangeFilter
            label="Dates"
            fromLabel="From date"
            toLabel="To date"
            from={from}
            to={to}
            onFrom={(v) => setParams({ from: v || null, page: null })}
            onTo={(v) => setParams({ to: v || null, page: null })}
          />
        </div>
        {data && (
          <p className="text-sm text-muted-foreground">
            Showing {formatBusinessDay(data.from)} to {formatBusinessDay(data.to)}. One search reads at most {AUDIT_MAX_DAYS} days.
          </p>
        )}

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
            icon={ShieldCheck}
            title={filtered ? "No events match these filters" : "No events in this period"}
            hint={filtered ? "Try another person, area, search or dates." : "Nothing was changed or opened in these days."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow className="group">
                  <TableHead className="text-overline uppercase">When</TableHead>
                  <TableHead className="text-overline uppercase">Who</TableHead>
                  <TableHead className="text-overline uppercase">Area</TableHead>
                  <TableHead className="text-overline uppercase">What</TableHead>
                  <TableHead className="text-overline uppercase">Record</TableHead>
                  <TableHead className="text-overline uppercase">Detail</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((event) => (
                  <TableRow key={event.id} className="group">
                    <TableCell className="tabular whitespace-nowrap">{formatDateTimeWithYear(event.at)}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {event.actor ? (
                        <>
                          <span className="block font-medium">{event.actor.name}</span>
                          <span className="block text-xs text-muted-foreground">{ROLE_LABEL[event.actor.role]}</span>
                        </>
                      ) : (
                        <span className="text-muted-foreground">Unknown</span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{AUDIT_AREA_LABEL[event.area]}</TableCell>
                    <TableCell className="font-medium">{event.action}</TableCell>
                    <TableCell className="whitespace-nowrap">{event.subject ?? <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="max-w-72 min-w-40 whitespace-pre-line break-words">
                      {event.detail ?? <span className="text-muted-foreground">—</span>}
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
