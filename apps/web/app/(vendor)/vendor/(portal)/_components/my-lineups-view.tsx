"use client";

import {
  DEFAULT_PAGE_SIZE,
  LINEUP_LABEL_FILTERS,
  LINEUP_LABEL_FILTER_LABEL,
  LINEUP_REMARK_MAX,
  POST_INTERVIEW_STATUSES,
  POST_INTERVIEW_STATUS_LABEL,
  VENDOR_LINEUP_STAGES,
  VENDOR_LINEUP_STAGE_LABEL,
} from "@fa/shared";
import { ClipboardList, MessageSquare } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useListParams } from "@/lib/list-params";
import { srNo, useClampPage } from "@/lib/pagination";
import { useCurrentVendor } from "@/lib/vendor-session";
import { vendorLineupCells } from "./my-lineups";
import { usePortalLineups, useSetPortalReferenceRemark, type VendorLineupRow } from "./queries";

const ALL = "all";

/**
 * The vendor's Lineups (T-2471, D-22471): its own candidates after the interview, with the Date (D-22496), the outcome,
 * the Reference (who at the vendor sent it, T-2561), the day joined, both remarks (its own editable) and, for the main login, its own payout and payment days. Search, stage, outcome, label (T-2515) and
 * page live in the URL; the dashboard's Selected and Joined cards open it with their `stage` (T-2508).
 */
export function MyLineups() {
  const vendor = useCurrentVendor();
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const stage = VENDOR_LINEUP_STAGES.find((s) => s === searchParams.get("stage"));
  // The outcomes and labels staff Lineups filter by (T-2515); an unknown value in the URL is dropped.
  const outcome = POST_INTERVIEW_STATUSES.find((s) => s === searchParams.get("outcome"));
  const label = LINEUP_LABEL_FILTERS.find((l) => l === searchParams.get("label"));
  const filtered = Boolean(q || stage || outcome || label);
  const { data, isPending, error, isFetching } = usePortalLineups({ q: q || undefined, stage, postInterviewStatus: outcome, label, page, pageSize: DEFAULT_PAGE_SIZE });
  const onPage = (p: number) => setParams({ page: p > 1 ? String(p) : null });
  useClampPage(data, onPage);
  const [editing, setEditing] = useState<VendorLineupRow | null>(null);

  return (
    <Card>
      <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search name" label="Search lineups" />
          <Select value={stage ?? ALL} onValueChange={(v) => setParams({ stage: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-56" aria-label="Filter by stage">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All stages</SelectItem>
              {VENDOR_LINEUP_STAGES.map((s) => (
                <SelectItem key={s} value={s}>
                  {VENDOR_LINEUP_STAGE_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={outcome ?? ALL} onValueChange={(v) => setParams({ outcome: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-48" aria-label="Filter by outcome">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All outcomes</SelectItem>
              {POST_INTERVIEW_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {POST_INTERVIEW_STATUS_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={label ?? ALL} onValueChange={(v) => setParams({ label: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-48" aria-label="Filter by label">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Any label</SelectItem>
              {LINEUP_LABEL_FILTERS.map((s) => (
                <SelectItem key={s} value={s}>
                  {LINEUP_LABEL_FILTER_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {error ? (
          <LoadError error={error} compact />
        ) : isPending ? (
          <div className="grid gap-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState icon={ClipboardList} title={filtered ? "No matches" : "No lineups yet"} hint={filtered ? "Nothing matches. Clear the search or a filter." : "Your candidates show up here after their interview."} />
        ) : (
          <div className="rounded-xl border">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="hidden w-12 text-overline uppercase sm:table-cell">Sr no</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Date</TableHead>
                  <TableHead className="text-overline uppercase">Candidate</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Job</TableHead>
                  <TableHead className="hidden text-overline uppercase lg:table-cell">Reference</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Outcome</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">DOJ · Emp ID · LWD</TableHead>
                  <TableHead className="hidden text-overline uppercase lg:table-cell">Remarks</TableHead>
                  {vendor.isMain && <TableHead className="hidden text-overline uppercase sm:table-cell">Payout</TableHead>}
                  <TableHead className="text-right text-overline uppercase">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row, index) => {
                  const cells = vendorLineupCells(row, vendor.isMain);
                  return (
                    <TableRow key={row.id}>
                      <TableCell className="hidden tabular text-muted-foreground sm:table-cell">{srNo(data.page, data.pageSize, index)}</TableCell>
                      <TableCell className="hidden whitespace-nowrap tabular md:table-cell">{cells.date}</TableCell>
                      <TableCell className="whitespace-normal">
                        <span className="block font-medium">{row.name}</span>
                        <span className="block text-xs text-muted-foreground">
                          <span className="tabular">{row.phone}</span> · {cells.location}
                        </span>
                        <span className="mt-1 block text-xs text-muted-foreground sm:hidden">
                          {cells.outcome} · DOJ {cells.joiningDate} · Emp ID <span className="font-mono">{cells.employeeCode}</span> · LWD {cells.lastWorkingDay}
                        </span>
                        {cells.replacement && (
                          <span className="mt-1 block sm:hidden">
                            <StatusBadge tone="warning">{cells.replacement}</StatusBadge>
                          </span>
                        )}
                        {cells.payout !== null && (
                          <span className="mt-1 block text-xs text-muted-foreground tabular sm:hidden">
                            Payout: {cells.payout}
                            {cells.due && ` · ${cells.due}`}
                            {cells.split && ` · ${cells.split}`}
                          </span>
                        )}
                        <span className="mt-1 block text-xs text-muted-foreground md:hidden">
                          Date {cells.date} · Interview {cells.interview}
                        </span>
                        <span className="mt-1 block text-xs text-muted-foreground md:hidden">{cells.job}</span>
                        <span className="mt-1 block text-xs text-muted-foreground lg:hidden">Reference {cells.reference}</span>
                        <span className="mt-1 block text-xs text-muted-foreground lg:hidden">Your remark: {cells.vendorRemark}</span>
                        <span className="block text-xs text-muted-foreground lg:hidden">Manager remark: {cells.managerRemark}</span>
                      </TableCell>
                      <TableCell className="hidden whitespace-normal md:table-cell">
                        {cells.job}
                        <span className="block text-xs text-muted-foreground">Interview {cells.interview}</span>
                      </TableCell>
                      <TableCell className="hidden whitespace-normal lg:table-cell">{cells.reference}</TableCell>
                      <TableCell className="hidden whitespace-normal sm:table-cell">
                        <div className="flex flex-wrap items-center gap-1">
                          <span>{cells.outcome}</span>
                          {cells.replacement && <StatusBadge tone="warning">{cells.replacement}</StatusBadge>}
                        </div>
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap text-sm tabular sm:table-cell">
                        <span className="block">{cells.joiningDate}</span>
                        <span className="block font-mono text-xs text-muted-foreground">{cells.employeeCode}</span>
                        <span className="block text-xs text-muted-foreground">LWD {cells.lastWorkingDay}</span>
                      </TableCell>
                      <TableCell className="hidden max-w-64 whitespace-normal text-sm lg:table-cell">
                        <span className="block">
                          <span className="text-muted-foreground">Yours: </span>
                          {cells.vendorRemark}
                        </span>
                        <span className="block">
                          <span className="text-muted-foreground">Manager: </span>
                          {cells.managerRemark}
                        </span>
                      </TableCell>
                      {vendor.isMain && (
                        <TableCell className="hidden min-w-40 whitespace-normal tabular sm:table-cell">
                          <span className="block">{cells.payout}</span>
                          {cells.due && <span className="block text-xs text-muted-foreground">{cells.due}</span>}
                          {cells.split && <span className="block text-xs text-muted-foreground">{cells.split}</span>}
                          <span className="block text-xs text-muted-foreground">Payment {cells.paymentDays}</span>
                        </TableCell>
                      )}
                      <TableCell className="text-right">
                        <Button variant="ghost" size="icon-sm" aria-label={`Edit your remark for ${row.name}`} onClick={() => setEditing(row)}>
                          <MessageSquare />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={onPage} />
            </div>
          </div>
        )}
      </CardContent>
      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>{editing && <RemarkForm key={editing.id} row={editing} onDone={() => setEditing(null)} />}</DialogContent>
      </Dialog>
    </Card>
  );
}

function RemarkForm({ row, onDone }: { row: VendorLineupRow; onDone: () => void }) {
  const save = useSetPortalReferenceRemark();
  const current = row.vendorRemark ?? "";
  const [text, setText] = useState(current);
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate(
      { id: row.id, remark: text.trim() || null },
      {
        onSuccess: () => {
          toast.success(text.trim() ? "Remark saved." : "Remark cleared.");
          onDone();
        },
      },
    );
  };
  return (
    <Form onSubmit={onSubmit} error={save.error} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Your remark</DialogTitle>
        <DialogDescription>For {row.name}. The agency sees it on its Lineups page. Leave it empty to clear it.</DialogDescription>
      </DialogHeader>
      <Field id="portal-lineup-remark" name="remark" label="Remark">
        <Textarea id="portal-lineup-remark" value={text} onChange={(e) => setText(e.target.value)} maxLength={LINEUP_REMARK_MAX} rows={3} />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending || text.trim() === current.trim()}>
          {save.isPending ? "Saving…" : "Save remark"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
