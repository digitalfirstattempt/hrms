"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, SHORTFALL_STATUS_LABEL, type ShortfallStatus } from "@fa/shared";
import { Check, Clock, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DetailList } from "@/components/patterns/detail-list";
import { EmptyState } from "@/components/patterns/empty-state";
import { ErrorNote } from "@/components/patterns/error-note";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDay, formatDateTime } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { formatMinutes } from "./format";
import { useDecideShortfall, useShortfalls, type Shortfall } from "./queries";

export const SHORTFALL_TONE: Record<ShortfallStatus, Tone> = { PENDING: "warning", APPROVED: "success", REJECTED: "danger" };

/** Days checked out under the active-hours target (ORG-060, D-1726): the person's manager approves (a half day) or rejects, with a remark. */
export function ShortfallBoard() {
  const { get, page, setParams } = useListParams();
  const view = get("view") === "all" ? "all" : "waiting";
  const [open, setOpen] = useState<Shortfall | null>(null);
  const { data, isPending, error, isFetching } = useShortfalls({
    status: view === "waiting" ? "PENDING" : undefined,
    page,
    pageSize: DEFAULT_PAGE_SIZE,
  });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Tabs value={view} onValueChange={(v) => setParams({ view: v === "waiting" ? null : v, page: null })}>
        <TabsList>
          <TabsTrigger value="waiting">Waiting</TabsTrigger>
          <TabsTrigger value="all">All</TabsTrigger>
        </TabsList>
      </Tabs>
      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={Clock}
          title={view === "waiting" ? "Nothing waiting" : "No shortfalls yet"}
          hint="A day checked out under the hours target shows up here for the person's manager."
        />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">Person</TableHead>
                <TableHead className="text-overline uppercase">Day</TableHead>
                <TableHead className="text-overline uppercase">Short by</TableHead>
                <TableHead className="text-overline uppercase">Result</TableHead>
                <TableHead className="text-overline text-right uppercase">
                  <span className="sr-only">Open</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>
                    <span className="block font-medium">{row.person.name}</span>
                    <span className="block text-xs text-muted-foreground">{ROLE_LABEL[row.person.role]}</span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{formatBusinessDay(row.day)}</TableCell>
                  <TableCell className="tabular whitespace-nowrap">
                    {formatMinutes(row.shortMinutes)}
                    <span className="block text-xs text-muted-foreground">of {formatMinutes(row.targetMinutes)}</span>
                  </TableCell>
                  <TableCell>
                    <StatusBadge tone={SHORTFALL_TONE[row.status]}>{SHORTFALL_STATUS_LABEL[row.status]}</StatusBadge>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button variant="outline" size="sm" onClick={() => setOpen(row)} aria-label={`Open shortfall of ${row.person.name}`}>
                      {row.canDecide ? "Review" : "View"}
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
      <ShortfallSheet row={open} onClose={() => setOpen(null)} />
    </div>
  );
}

/** One shortfall in a dialog: its result, and approve or reject for the person's manager. The team board opens it too (T-1690). */
export function ShortfallSheet({ row, onClose }: { row: Shortfall | null; onClose: () => void }) {
  return (
    <Sheet open={row !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent>
        {row && <ShortfallDetail key={row.id} row={row} onDone={onClose} />}
      </SheetContent>
    </Sheet>
  );
}

function ShortfallDetail({ row, onDone }: { row: Shortfall; onDone: () => void }) {
  const decide = useDecideShortfall();
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);

  const onAct = (action: "approve" | "reject") => {
    if (!note.trim()) {
      setNoteError(action === "approve" ? "Add a remark for approving." : "Give a reason for rejecting.");
      return;
    }
    setNoteError(null);
    decide.mutate(
      { id: row.id, action, note: note.trim() },
      {
        onSuccess: (done) => {
          toast.success(done.countsAsHalfDay ? "Approved. The day counts as a half day." : "Rejected. The day stays a full day.");
          onDone();
        },
      },
    );
  };

  return (
    <>
      <SheetHeader>
        <SheetTitle>{row.person.name}</SheetTitle>
        <SheetDescription>
          {ROLE_LABEL[row.person.role]}
        </SheetDescription>
      </SheetHeader>
      <SheetBody className="gap-4">
        <DetailList
          items={[
            { label: "Day", value: formatBusinessDay(row.day) },
            { label: "Short by", value: `${formatMinutes(row.shortMinutes)} under the ${formatMinutes(row.targetMinutes)} target` },
            { label: "Status", value: <StatusBadge tone={SHORTFALL_TONE[row.status]}>{SHORTFALL_STATUS_LABEL[row.status]}</StatusBadge> },
            row.decidedBy && { label: "Decided by", value: `${row.decidedBy.name}${row.decidedAt ? ` on ${formatDateTime(row.decidedAt)}` : ""}` },
            row.decidedBy && row.note ? { label: "Remark", value: `“${row.note}”`, wide: true } : null,
          ]}
        />
        {row.canDecide && (
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
            <Label htmlFor="shortfall-note">Remark</Label>
            <Textarea
              id="shortfall-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={500}
              placeholder="Needed to approve or reject"
              aria-invalid={noteError ? true : undefined}
              aria-describedby={noteError ? "shortfall-note-error" : undefined}
            />
            {noteError && (
              <p id="shortfall-note-error" className="text-xs text-danger">
                {noteError}
              </p>
            )}
          </div>
        )}
        {decide.isError && <ErrorNote>{errorMessage(decide.error)}</ErrorNote>}
      </SheetBody>
      {row.canDecide && (
        <SheetFooter>
          <Button type="button" variant="outline" disabled={decide.isPending} onClick={() => onAct("reject")}>
            <X /> Reject (full day)
          </Button>
          <Button type="button" disabled={decide.isPending} onClick={() => onAct("approve")}>
            <Check /> Approve (half day)
          </Button>
        </SheetFooter>
      )}
    </>
  );
}
