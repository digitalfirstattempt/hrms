"use client";

import { DATA_LOG_STATUS_LABEL, DATA_LOG_STATUSES, DEFAULT_PAGE_SIZE, LEAD_SOURCE_LABEL, LEAD_SOURCES, ROLE_LABEL, canAccess, canWriteDataLog, findNavItem } from "@fa/shared";
import { Archive, ClipboardList, Lock, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { STICKY_ACTION } from "@/lib/sticky-action";
import { cn } from "@/lib/utils";
import { LeadsViewSwitch } from "../../_components/view-switch";
import { DataLogFormSheet } from "./data-log-form-sheet";
import { DATA_LOG_STATUS_TONE } from "./format";
import { useArchiveDataLogEntry, useDataLog, type DataLogEntry } from "./queries";

const ALL = "all";

/**
 * The Team Lead data log (T-795, F-038): a Team Lead's own sheet of people they are tracking, with
 * a status, a next follow-up and a remark. Only the Team Lead adds, edits and archives; their
 * Managers and the Owner read the rows in their reporting line. Search, source, status and page live
 * in the URL. The API limits the rows to the caller's scope (D-129).
 */
export function DataLogView() {
  const me = useCurrentUser();
  const item = findNavItem("leads", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <DataLogList />;
}

/** The body, rendered only for roles that may open Leads, so a refused role never calls the API. */
function DataLogList() {
  const me = useCurrentUser();
  const canWrite = canWriteDataLog(me.role);
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const source = LEAD_SOURCES.find((s) => s === searchParams.get("source"));
  const status = DATA_LOG_STATUSES.find((s) => s === searchParams.get("status"));

  // `"new"` = the add form; a row = its edit form.
  const [editing, setEditing] = useState<DataLogEntry | "new" | null>(null);
  const [archiving, setArchiving] = useState<DataLogEntry | null>(null);
  const archive = useArchiveDataLogEntry();

  const { data, isPending, error, isFetching } = useDataLog({ q: q || undefined, source, status, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const onArchive = (entry: DataLogEntry) =>
    archive.mutate(entry.id, {
      onSuccess: () => {
        toast.success(`${entry.name} archived.`);
        setArchiving(null);
      },
      onError: (e) => {
        toast.error(errorMessage(e));
        setArchiving(null);
      },
    });

  const filtered = Boolean(q || source || status);
  const addButton = (
    <Button onClick={() => setEditing("new")}>
      <Plus /> Add to data log
    </Button>
  );

  return (
    <>
      <PageHeader
        title="Data log"
        description={canWrite ? "Your own sheet of people you are tracking: status, next follow-up and remark." : "The data logs of the Team Leads in your reporting line. Only a Team Lead changes their own."}
        actions={
          <>
            <LeadsViewSwitch current="data-log" />
            {canWrite && addButton}
          </>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search name, remark or phone" label="Search data log" />
          <Select value={source ?? ALL} onValueChange={(v) => setParams({ source: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-40" aria-label="Filter by source">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All sources</SelectItem>
              {LEAD_SOURCES.map((s) => (
                <SelectItem key={s} value={s}>
                  {LEAD_SOURCE_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={status ?? ALL} onValueChange={(v) => setParams({ status: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-44" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All statuses</SelectItem>
              {DATA_LOG_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {DATA_LOG_STATUS_LABEL[s]}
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
            icon={ClipboardList}
            title={filtered ? "No rows match these filters" : "No rows yet"}
            hint={
              filtered
                ? "Try another source, status or search."
                : canWrite
                  ? "Add the people you are tracking, with their next follow-up, and keep your remarks here."
                  : "No Team Lead in your reporting line has logged anyone yet."
            }
            action={filtered || !canWrite ? undefined : addButton}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow className="group">
                  <TableHead className="text-overline uppercase">Name</TableHead>
                  <TableHead className="text-overline uppercase">Source</TableHead>
                  <TableHead className="text-overline uppercase">Status</TableHead>
                  <TableHead className="text-overline uppercase">Next follow-up</TableHead>
                  <TableHead className="text-overline uppercase">Remark</TableHead>
                  {!canWrite && <TableHead className="text-overline uppercase">Team Lead</TableHead>}
                  {canWrite && (
                    <TableHead className={cn("w-0", STICKY_ACTION)}>
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((entry) => (
                  <TableRow key={entry.id} className="group">
                    <TableCell>
                      <span className="block font-medium">{entry.name}</span>
                      <span className="block font-mono text-xs text-muted-foreground">{entry.phone}</span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{LEAD_SOURCE_LABEL[entry.source]}</TableCell>
                    <TableCell>
                      <StatusBadge tone={DATA_LOG_STATUS_TONE[entry.status]}>{DATA_LOG_STATUS_LABEL[entry.status]}</StatusBadge>
                    </TableCell>
                    <TableCell className="tabular whitespace-nowrap">{formatBusinessDate(entry.nextFollowUpOn)}</TableCell>
                    <TableCell className="max-w-64 min-w-40 whitespace-pre-line break-words">
                      {entry.remark ?? <span className="text-muted-foreground">—</span>}
                    </TableCell>
                    {!canWrite && <TableCell className="whitespace-nowrap">{entry.owner.name}</TableCell>}
                    {canWrite && (
                      <TableCell className={cn("text-right whitespace-nowrap", STICKY_ACTION)}>
                        <Button type="button" variant="outline" size="sm" aria-label={`Edit ${entry.name}`} onClick={() => setEditing(entry)}>
                          <Pencil /> Edit
                        </Button>{" "}
                        <Button type="button" variant="outline" size="sm" aria-label={`Archive ${entry.name}`} onClick={() => setArchiving(entry)}>
                          <Archive /> Archive
                        </Button>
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
      {canWrite && <DataLogFormSheet entry={editing === "new" ? null : editing} open={editing !== null} onOpenChange={(isOpen) => !isOpen && setEditing(null)} />}
      {archiving && (
        <ArchiveDialog
          open
          onOpenChange={(isOpen) => !isOpen && setArchiving(null)}
          title={`Archive ${archiving.name}?`}
          description="The row leaves your data log and can no longer be edited. Its mobile number stays taken in your data log."
          confirmLabel="Archive row"
          pending={archive.isPending}
          onConfirm={() => onArchive(archiving)}
        />
      )}
    </>
  );
}
