"use client";

import {
  DEFAULT_PAGE_SIZE,
  LINEUP_LABEL_FILTERS,
  LINEUP_LABEL_FILTER_LABEL,
  LINEUP_REMARK_MAX,
  LINEUP_STAGES,
  POST_INTERVIEW_STATUSES,
  POST_INTERVIEW_STATUS_LABEL,
  ROLE_LABEL,
  canAccess,
  canSeeLineupMoney,
  findNavItem,
  type PostInterviewStatus,
  isRejectionOvertaken,
} from "@fa/shared";
import { ClipboardList, Lock, MessageSquare, MoreVertical, Target } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { ClientFilter } from "@/app/(app)/requirements/_components/client-filter";
import { EmptyState } from "@/components/patterns/empty-state";
import { EntityCell } from "@/components/patterns/entity-cell";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LineupRemarkDialog, type LineupRemarkTarget } from "@/components/patterns/lineup-remark-dialog";
import { LoadError } from "@/components/patterns/load-error";
import { pageCrumbs } from "@/components/patterns/page-crumbs";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { PostInterviewStatusBadge } from "@/components/patterns/post-interview-status-badge";
import { SearchBox } from "@/components/patterns/search-box";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { clientFeeHint } from "@/lib/client-fee-hint";
import { candidateCode } from "@/lib/codes";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCan } from "@/lib/permissions";
import { useStageName } from "@/lib/pipeline-config";
import { useCurrentUser } from "@/lib/session";
import { STICKY_ACTION } from "@/lib/sticky-action";
import { lineupStageText } from "@/app/(app)/candidates/_components/submission-format";
import {
  BILLED_FILTERS,
  feeTotalText,
  lineupActions,
  lineupCells,
  lineupColumns,
  lineupLabels,
  lineupsQuery,
  outcomeBadges,
  outcomeChoices,
  paidByMonthlySlab,
  srNo,
  type LineupPage,
  type LineupRow,
} from "./lineups";
import { useLineups, useSetPostInterviewStatus } from "./queries";

const ALL_OUTCOMES = "all";
const ALL_STAGES = "all";
const ALL_BILLED = "all";
const ALL_LABELS = "all";
const BILLED_LABEL = { true: "Billed", false: "Not billed" } as const;

/**
 * Lineups (T-2471, D-22475 line 11, Book1 LINEUPS): every candidate after the interview (an outcome, or Selected,
 * Joined or Dropped; not a drop by a No show alone, D-22505) in the caller's scope, with the joining day, emp ID, last working day, both remarks and the
 * caller's own payout ("Expected" with its due day until it is raised, T-2514; "In monthly slab" when a slab pays it, T-2505) and Replacement. The Owner and Managers also see
 * the client fee, the vendor payout and Billed. Row actions: Set outcome (T-2469a) and the remark each side may write.
 * Search, client, outcome, stage, label (T-2505), Billed (Owner and Managers, T-2480) and page live in the URL.
 */
export function LineupsView() {
  const me = useCurrentUser();
  const item = findNavItem("lineups", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <LineupsBody />;
}

type Dialogs = { kind: "outcome"; row: LineupRow } | { kind: "reference"; row: LineupRow } | { kind: "manager"; row: LineupRow } | null;

/** The remark a row's Edit action opens the shared dialog on. */
function remarkTarget({ kind, row }: { kind: "reference" | "manager"; row: LineupRow }): LineupRemarkTarget {
  return { kind, submissionId: row.id, candidateName: row.candidate.name, remark: kind === "reference" ? row.referenceRemark : row.managerRemark };
}

/** The module body, rendered only for roles that may open it, so a refused role never calls the API. */
function LineupsBody() {
  const me = useCurrentUser();
  const { get, page, setParams } = useListParams();
  const stageName = useStageName();
  // A role that can't read clients (`GET /clients` is 403) gets no client filter, like the candidates list.
  const canFilterClient = useCan("clients", "view");
  const money = canSeeLineupMoney(me.role);
  const params = lineupsQuery(
    { q: get("q"), outcome: get("outcome"), client: canFilterClient ? get("client") : null, stage: get("stage"), billed: get("billed"), label: get("label"), page, pageSize: DEFAULT_PAGE_SIZE },
    me.role,
  );
  const { q, postInterviewStatus: outcome, clientId, stage, billed, label } = params;
  const [open, setOpen] = useState<Dialogs>(null);

  const { data, isPending, error, isFetching } = useLineups(params);
  const onPage = (p: number) => setParams({ page: p > 1 ? String(p) : null });
  useClampPage(data, onPage);
  const filtered = Boolean(q || outcome || clientId || stage || label || billed !== undefined);

  return (
    <>
      <PageHeader
        breadcrumb={pageCrumbs("/lineups", { role: me.role })}
        title="Lineups"
        description="Candidates after the interview: outcome, joining, remarks and payout, newest change first."
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-56 flex-1">
            <SearchBox value={q ?? ""} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search candidate, requirement or client" label="Search lineups" />
          </div>
          <Select value={outcome ?? ALL_OUTCOMES} onValueChange={(v) => setParams({ outcome: v === ALL_OUTCOMES ? null : v, page: null })}>
            <SelectTrigger aria-label="Post-interview status" className="w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_OUTCOMES}>All outcomes</SelectItem>
              {POST_INTERVIEW_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {POST_INTERVIEW_STATUS_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={stage ?? ALL_STAGES} onValueChange={(v) => setParams({ stage: v === ALL_STAGES ? null : v, page: null })}>
            <SelectTrigger aria-label="Stage" className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_STAGES}>All stages</SelectItem>
              {LINEUP_STAGES.map((s) => (
                <SelectItem key={s} value={s}>
                  {stageName(s)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={label ?? ALL_LABELS} onValueChange={(v) => setParams({ label: v === ALL_LABELS ? null : v, page: null })}>
            <SelectTrigger aria-label="Label" className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_LABELS}>Any label</SelectItem>
              {LINEUP_LABEL_FILTERS.map((l) => (
                <SelectItem key={l} value={l}>
                  {LINEUP_LABEL_FILTER_LABEL[l]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {money && (
            <Select value={billed === undefined ? ALL_BILLED : String(billed)} onValueChange={(v) => setParams({ billed: v === ALL_BILLED ? null : v, page: null })}>
              <SelectTrigger aria-label="Billed" className="w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_BILLED}>Billed or not</SelectItem>
                {BILLED_FILTERS.map((b) => (
                  <SelectItem key={b} value={b}>
                    {BILLED_LABEL[b]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {canFilterClient && (
            <div className="w-full sm:w-56">
              <ClientFilter value={clientId} onChange={(v) => setParams({ client: v ?? null, page: null })} />
            </div>
          )}
        </div>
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
            icon={ClipboardList}
            title={filtered ? "No matches" : "No lineups yet"}
            hint={filtered ? "Nothing matches. Clear the search or a filter." : "Candidates show up here once a round is attended, or when they are selected, join or drop. A no-show stays on Interviews."}
          />
        ) : (
          <LineupTable data={data} isFetching={isFetching} onPage={onPage} onAction={setOpen} />
        )}
      </div>
      <OutcomeDialog row={open?.kind === "outcome" ? open.row : null} onClose={() => setOpen(null)} />
      <LineupRemarkDialog target={open?.kind === "reference" || open?.kind === "manager" ? remarkTarget(open) : null} onClose={() => setOpen(null)} />
    </>
  );
}

function LineupTable({ data, isFetching, onPage, onAction }: { data: LineupPage; isFetching: boolean; onPage: (page: number) => void; onAction: (open: Dialogs) => void }) {
  const me = useCurrentUser();
  const stageName = useStageName();
  const columns = new Set(lineupColumns(me.role));
  const total = feeTotalText(data);
  return (
    <div className="rounded-xl border bg-card">
      {total && <p className="border-b px-4 py-3 text-sm tabular text-muted-foreground">{total}</p>}
      <Table aria-busy={isFetching}>
        <TableHeader>
          <TableRow>
            <TableHead className="hidden w-12 text-overline uppercase sm:table-cell">Sr no</TableHead>
            <TableHead className="hidden text-overline uppercase sm:table-cell">Date</TableHead>
            <TableHead className="text-overline uppercase">Candidate</TableHead>
            <TableHead className="hidden text-overline uppercase md:table-cell">Client / position</TableHead>
            <TableHead className="hidden text-overline uppercase lg:table-cell">Reference</TableHead>
            <TableHead className="hidden text-overline uppercase sm:table-cell">Outcome</TableHead>
            <TableHead className="hidden text-overline uppercase md:table-cell">DOJ · Emp ID · LWD</TableHead>
            <TableHead className="hidden text-overline uppercase lg:table-cell">Remarks</TableHead>
            <TableHead className="hidden text-overline uppercase sm:table-cell">Payout</TableHead>
            {columns.has("replacement") && <TableHead className="hidden text-overline uppercase md:table-cell">Replacement</TableHead>}
            {columns.has("clientFee") && <TableHead className="hidden text-overline uppercase md:table-cell">Client fee</TableHead>}
            {columns.has("vendorPayout") && <TableHead className="hidden text-overline uppercase md:table-cell">Vendor payout</TableHead>}
            <TableHead className={`text-right text-overline uppercase ${STICKY_ACTION}`}>Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.items.map((row, index) => {
            const cells = lineupCells(row);
            const labels = lineupLabels(row);
            const actions = lineupActions(row, me);
            const shown = outcomeBadges(row);
            const feeHint = clientFeeHint(row);
            // A slab pays per month, so the row links to Incentives instead of an amount (T-2505).
            const payout = paidByMonthlySlab(row) ? (
              <Link href="/incentives" className="underline underline-offset-4 hover:text-foreground">
                {cells.payout}
              </Link>
            ) : (
              cells.payout
            );
            const badges = labels.map((label) => (
              <StatusBadge key={label} tone={label === "Billed" ? "success" : "warning"}>
                {label}
              </StatusBadge>
            ));
            if (cells.replacementFor) {
              badges.push(
                <StatusBadge key="replacementFor" tone="info">
                  {cells.replacementFor}
                </StatusBadge>,
              );
            }
            const outcome = (
              <span className="inline-flex flex-wrap gap-1">
                {shown.stage && <StatusBadge>{lineupStageText(row, stageName(row.stage))}</StatusBadge>}
                {shown.outcome && row.postInterviewStatus && <PostInterviewStatusBadge status={row.postInterviewStatus} />}
              </span>
            );
            return (
              <TableRow key={row.id} className="group">
                <TableCell className="hidden tabular text-muted-foreground sm:table-cell">{srNo(data.page, data.pageSize, index)}</TableCell>
                <TableCell className="hidden whitespace-nowrap text-sm tabular sm:table-cell">{cells.date}</TableCell>
                <TableCell className="whitespace-normal sm:whitespace-nowrap">
                  <EntityCell
                    name={row.candidate.name}
                    href={`/candidates/pipeline?candidate=${row.candidate.id}`}
                    secondary={
                      <span>
                        <span className="font-mono">{candidateCode(row.candidate.code)}</span> · <span className="tabular">{cells.phone}</span> · {cells.location}
                      </span>
                    }
                  />
                  <div className="mt-2 space-y-1 text-xs text-muted-foreground sm:hidden">
                    <span className="block tabular">Date {cells.date}</span>
                    <span className="block">{cells.clientPosition}</span>
                    <span className="flex flex-wrap items-center gap-1">
                      {outcome}
                      {badges}
                    </span>
                    <span className="block tabular">
                      DOJ {cells.joiningDate} · Payout {payout}
                      {cells.due && ` · ${cells.due}`}
                      {cells.morePayout && ` · ${cells.morePayout}`}
                    </span>
                  </div>
                  {/* Columns hidden on this width fold in under the name (T-2515), with the same role rules. */}
                  <div className="mt-1 space-y-1 text-xs text-muted-foreground md:hidden">
                    <span className="block tabular">
                      Emp ID <span className="font-mono">{cells.employeeCode}</span> · LWD {cells.lastWorkingDay}
                    </span>
                    {columns.has("clientFee") && (
                      <span className="block tabular">
                        Client fee {cells.clientFee}
                        {feeHint && ` (${feeHint})`} · Vendor payout {cells.vendorPayout}
                      </span>
                    )}
                    {columns.has("replacement") && <span className="block tabular">Replacement period {cells.replacementPeriod}</span>}
                  </div>
                  <div className="mt-1 max-w-72 space-y-1 text-xs whitespace-normal text-muted-foreground lg:hidden">
                    <span className="block">Reference {cells.reference}</span>
                    <span className="block">Reference remark: {cells.referenceRemark}</span>
                    {cells.vendorRemark !== null && <span className="block">Vendor remark: {cells.vendorRemark}</span>}
                    <span className="block">Manager remark: {cells.managerRemark}</span>
                  </div>
                </TableCell>
                <TableCell className="hidden whitespace-normal md:table-cell">
                  {cells.clientPosition}
                  <span className="block text-xs text-muted-foreground">Interview {cells.interview}</span>
                </TableCell>
                <TableCell className="hidden whitespace-normal lg:table-cell">{cells.reference}</TableCell>
                <TableCell className="hidden whitespace-normal sm:table-cell">
                  <div className="flex flex-wrap items-center gap-1">
                    {outcome}
                    {badges}
                  </div>
                  {row.postInterviewNote && !isRejectionOvertaken(row) && <span className="mt-1 block text-xs text-muted-foreground">{row.postInterviewNote}</span>}
                </TableCell>
                <TableCell className="hidden whitespace-nowrap text-sm tabular md:table-cell">
                  <span className="block">{cells.joiningDate}</span>
                  <span className="block font-mono text-xs text-muted-foreground">{cells.employeeCode}</span>
                  <span className="block text-xs text-muted-foreground">LWD {cells.lastWorkingDay}</span>
                </TableCell>
                <TableCell className="hidden max-w-64 whitespace-normal text-sm lg:table-cell">
                  <span className="block">
                    <span className="text-muted-foreground">Reference: </span>
                    {cells.referenceRemark}
                  </span>
                  {cells.vendorRemark !== null && (
                    <span className="block">
                      <span className="text-muted-foreground">Vendor: </span>
                      {cells.vendorRemark}
                    </span>
                  )}
                  <span className="block">
                    <span className="text-muted-foreground">Manager: </span>
                    {cells.managerRemark}
                  </span>
                </TableCell>
                <TableCell className="hidden whitespace-nowrap tabular sm:table-cell">
                  <span className="block">{payout}</span>
                  {cells.due && <span className="block text-xs text-muted-foreground">{cells.due}</span>}
                  {cells.morePayout && <span className="block max-w-56 whitespace-normal text-xs text-muted-foreground">{cells.morePayout}</span>}
                  <span className="block text-xs text-muted-foreground">Client terms {cells.paymentDays}</span>
                </TableCell>
                {columns.has("replacement") && <TableCell className="hidden whitespace-nowrap tabular md:table-cell">{cells.replacementPeriod}</TableCell>}
                {columns.has("clientFee") && (
                  <TableCell className="hidden whitespace-nowrap tabular md:table-cell">
                    <span className="block">{cells.clientFee}</span>
                    {feeHint && <span className="block text-xs text-muted-foreground">{feeHint}</span>}
                  </TableCell>
                )}
                {columns.has("vendorPayout") && <TableCell className="hidden whitespace-nowrap tabular md:table-cell">{cells.vendorPayout}</TableCell>}
                <TableCell className={`text-right ${STICKY_ACTION}`}>
                  {Object.values(actions).some(Boolean) && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${row.candidate.name}`}>
                          <MoreVertical />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-auto min-w-48">
                        {actions.setOutcome && (
                          <DropdownMenuItem onSelect={() => onAction({ kind: "outcome", row })}>
                            <Target /> Set outcome
                          </DropdownMenuItem>
                        )}
                        {actions.referenceRemark && (
                          <DropdownMenuItem onSelect={() => onAction({ kind: "reference", row })}>
                            <MessageSquare /> Edit reference remark
                          </DropdownMenuItem>
                        )}
                        {actions.managerRemark && (
                          <DropdownMenuItem onSelect={() => onAction({ kind: "manager", row })}>
                            <MessageSquare /> Edit manager remark
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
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
  );
}

/** Set outcome (T-2469a): any post-interview outcome with an optional reason, through the T-2469 route. */
function OutcomeDialog({ row, onClose }: { row: LineupRow | null; onClose: () => void }) {
  return (
    <Dialog open={row !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>{row && <OutcomeForm key={row.id} row={row} onDone={onClose} />}</DialogContent>
    </Dialog>
  );
}

function OutcomeForm({ row, onDone }: { row: LineupRow; onDone: () => void }) {
  const set = useSetPostInterviewStatus();
  const me = useCurrentUser();
  // A Recruiter or Team Lead does not get Selected or Rejected: they need the client's Manager through a stage move (T-2479, T-2516).
  const { choices, initial } = outcomeChoices(me.role, row.postInterviewStatus);
  const [status, setStatus] = useState<PostInterviewStatus>(initial);
  const [note, setNote] = useState("");
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    set.mutate(
      { id: row.id, body: { status, note: note.trim() || null } },
      {
        onSuccess: () => {
          toast.success(`${row.candidate.name} is now at ${POST_INTERVIEW_STATUS_LABEL[status]}.`);
          onDone();
        },
      },
    );
  };
  return (
    <Form onSubmit={onSubmit} error={set.error} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Set outcome</DialogTitle>
        <DialogDescription>
          Where {row.candidate.name} stands after the interview. The stage does not change.
          {choices.length < POST_INTERVIEW_STATUSES.length && " Selected and Rejected need the approval of the client's Manager: move the candidate's stage instead."}
        </DialogDescription>
      </DialogHeader>
      <Field id="lineup-outcome" name="status" label="Outcome" required>
        <Select value={status} onValueChange={(v) => setStatus(choices.find((s) => s === v) ?? status)}>
          <SelectTrigger id="lineup-outcome" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {choices.map((s) => (
              <SelectItem key={s} value={s}>
                {POST_INTERVIEW_STATUS_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id="lineup-outcome-note" name="note" label="Reason" hint="Optional. Shown under the outcome.">
        <Textarea id="lineup-outcome-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={LINEUP_REMARK_MAX} rows={2} />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={set.isPending || status === row.postInterviewStatus}>
          {set.isPending ? "Saving…" : "Set outcome"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
