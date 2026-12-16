"use client";

import {
  DEFAULT_PAGE_SIZE,
  JOINING_STATUS_LABEL,
  JOINING_STATUSES,
  ROLE_LABEL,
  canAccess,
  canReadReplacementCases,
  canScheduleJoining,
  findNavItem,
  isMonth,
} from "@fa/shared";
import { FileCheck, FileText, Lock, Pencil, Plus, UserCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { JoiningStatusBadge, StatusBadge } from "@/components/patterns/status-badge";
import { LoadError } from "@/components/patterns/load-error";
import { DateFilter } from "@/components/patterns/date-filter";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { candidateCode } from "@/lib/codes";
import { currentMonthInIndia, formatBusinessDate, formatBusinessDay } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { JoiningDocumentsSheet } from "./joining-documents-sheet";
import { JoiningSheet } from "./joining-sheet";
import { ReplacementCasesTable } from "./replacement-cases-table";
import { JoiningKpis } from "./joining-kpis";
import { joiningTotalsText } from "./joinings-totals";
import { useJoiningCounts, useJoinings, type Joining } from "./queries";
import {
  BILLED_FILTERS,
  JOINING_VIEWS,
  billedFilter,
  billedQuery,
  droppedRow,
  invoiceAction,
  joinedAmounts,
  joinedRow,
  showsJoinerContact,
  joiningView,
  joiningsFilter,
  joiningsKpiHref,
  opensInvoices,
  type BilledFilter,
  type JoiningView,
} from "./views";

const VIEW_LABEL: Record<JoiningView, string> = {
  pending: "Due for joining",
  month: "Month",
  today: "Today",
  tomorrow: "Tomorrow",
  week: "This week",
  joined: "Joined",
  dropped: "Dropped",
  replacements: "Replacement cases",
};
/** The status select's value for "every status". */
const ALL_STATUSES = "all";
/** The billed select's value for "billed or not" (T-2464). */
const ALL_BILLED = "all";
const BILLED_LABEL: Record<BilledFilter, string> = { billed: "Billed", unbilled: "Not billed" };

const VIEW_EMPTY: Record<JoiningView, string> = {
  pending: "No joinings waiting for confirmation.",
  month: "No joinings this month.",
  today: "No joinings today.",
  tomorrow: "No joinings tomorrow.",
  week: "No joinings this week.",
  joined: "No confirmed joinings yet.",
  dropped: "No dropped candidates.",
  replacements: "No replacement cases.",
};

/**
 * Joinings (T-305, D-037): joining dates of selected candidates by month, or today and tomorrow in India (T-767).
 * Joined stays a manual move in the pipeline.
 */
export function JoiningsView() {
  const me = useCurrentUser();
  const item = findNavItem("joinings", me.role);
  const { searchParams, page, setParams } = useListParams();
  const canSeeReplacements = canReadReplacementCases(me.role);
  const requested = joiningView(searchParams.get("view"));
  // Replacement cases are for the roles that read them; anyone else asking for the tab gets the month view.
  const view = requested === "replacements" && !canSeeReplacements ? "month" : requested;
  const queryMonth = searchParams.get("month") ?? "";
  const filter = joiningsFilter(view, queryMonth);
  // The dropped, pending and joined views are one status already (T-2157, T-2361).
  const oneStatus = view === "dropped" || view === "pending" || view === "joined";
  const status = oneStatus ? null : (JOINING_STATUSES.find((s) => s === searchParams.get("status")) ?? null);
  const billed = billedFilter(searchParams.get("billed"));
  const [sheet, setSheet] = useState<{ joining?: Joining } | null>(null);
  const [documents, setDocuments] = useState<Joining | null>(null);
  const allowed = item !== undefined && canAccess(me.role, item);
  const { data, isPending, error, isFetching } = useJoinings(filter, status, page, DEFAULT_PAGE_SIZE, allowed && view !== "replacements", billedQuery(billed));
  // The KPI strip counts the page's month: the URL's when valid, else this India month (T-2463).
  const kpiMonth = isMonth(queryMonth) ? queryMonth : currentMonthInIndia();
  const counts = useJoiningCounts(kpiMonth, allowed);
  // Only the people who schedule joinings (the API's write roles) get the button.
  const canSchedule = canScheduleJoining(me.role);
  // The actions column: Edit for schedulers, View or Raise invoice for the roles that open invoices (T-2464).
  const hasActions = canSchedule || opensInvoices(me.role);
  // The money columns of the Joined tab come only for the roles the API sends `amounts` to (T-2464).
  const showAmounts = data?.items.some((j) => j.amounts !== undefined) ?? false;
  // The filter-wide money totals come only for the roles the API sends them to (T-2484).
  const totals = data ? joiningTotalsText(data) : null;
  // Number and location come only for the roles that open Lineups (T-2482).
  const showContact = showsJoinerContact(data?.items ?? []);

  const setPage = (p: number) => setParams({ page: p > 1 ? String(p) : null });
  // A cleared month input keeps the month in the URL; only the page resets.
  const goMonth = (nextMonth: string) => setParams({ month: isMonth(nextMonth) ? nextMonth : queryMonth, page: null });
  // The month stays in the URL, so going back to the month view shows the one picked before.
  // The Joined and Dropped tabs are all-time unless a link names a month (T-2434, T-2463), so opening one by the tab
  // drops the month.
  const goView = (next: JoiningView) =>
    setParams({ view: next === "month" ? null : next, page: null, ...(next === "joined" || next === "dropped" ? { month: null } : {}) });

  useClampPage(data, setPage);

  if (!item) return null;
  if (!allowed) {
    // A Recruiter reads their own replacement cases on Follow-ups (T-1803); a replacement notice can land here.
    const action = canSeeReplacements ? (
      <Button asChild variant="outline">
        <Link href="/follow-ups?view=replacements">Your replacement cases</Link>
      </Button>
    ) : undefined;
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} action={action} />;
  }

  return (
    <>
      <PageHeader
        title={item.title}
        description={item.purpose}
        actions={
          canSchedule && (
            <Button onClick={() => setSheet({})}>
              <Plus /> Schedule joining
            </Button>
          )
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {view !== "replacements" && <JoiningKpis counts={counts.data} failed={counts.isError} hrefFor={(kpi) => joiningsKpiHref(kpi, searchParams, kpiMonth)} />}
        <div className="flex flex-wrap items-center gap-3">
          <Tabs value={view} onValueChange={(v) => goView(joiningView(v))} className="max-w-full overflow-x-auto">
            <TabsList>
              {JOINING_VIEWS.filter((v) => v !== "replacements" || canSeeReplacements).map((v) => (
                <TabsTrigger key={v} value={v}>
                  {VIEW_LABEL[v]}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {view === "replacements" ? null : "month" in filter ? (
            <DateFilter label="Month" ariaLabel="Month" type="month" value={filter.month ?? queryMonth} onChange={goMonth} />
          ) : null}
          {(view === "joined" || view === "dropped") && "month" in filter && (
            <Button variant="outline" onClick={() => setParams({ month: null, page: null })}>
              All months
            </Button>
          )}
          {view === "replacements" ? null : "from" in filter ? (
            <p className="text-sm text-muted-foreground tabular">
              {filter.from === filter.to ? formatBusinessDay(filter.from) : `${formatBusinessDay(filter.from)} – ${formatBusinessDay(filter.to)}`}
            </p>
          ) : null}
          {view !== "replacements" && !oneStatus && (
            <Select value={status ?? ALL_STATUSES} onValueChange={(v) => setParams({ status: v === ALL_STATUSES ? null : v, page: null })}>
              <SelectTrigger className="w-full sm:w-44" aria-label="Filter by status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_STATUSES}>All statuses</SelectItem>
                {JOINING_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {JOINING_STATUS_LABEL[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {view !== "replacements" && (
            <Select value={billed ?? ALL_BILLED} onValueChange={(v) => setParams({ billed: v === ALL_BILLED ? null : v, page: null })}>
              <SelectTrigger className="w-full sm:w-40" aria-label="Filter by billing">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_BILLED}>Billed or not</SelectItem>
                {BILLED_FILTERS.map((f) => (
                  <SelectItem key={f} value={f}>
                    {BILLED_LABEL[f]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
        {view !== "replacements" && totals && (
          <div className="rounded-xl border bg-card px-4 py-3 text-sm" aria-label="Totals for this filter">
            {"capped" in totals ? (
              <p className="text-muted-foreground">{totals.capped}</p>
            ) : (
              <div className="flex flex-wrap gap-x-6 gap-y-1">
                <p className="text-muted-foreground">Billable joinings in this filter</p>
                <dl className="flex flex-wrap gap-x-6 gap-y-1">
                  {totals.items.map((item) => (
                    <div key={item.label} className="flex gap-1.5">
                      <dt className="text-muted-foreground">{item.label}</dt>
                      <dd className="font-medium tabular">{item.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
          </div>
        )}
        {view === "replacements" ? (
          <ReplacementCasesTable page={page} setPage={setPage} />
        ) : error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <div className="grid gap-2 rounded-xl border bg-card p-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState
            icon={UserCheck}
            title={VIEW_EMPTY[view]}
            hint={
              view === "joined"
                ? "A candidate appears here once their joining is confirmed as Joined."
                : view === "dropped"
                  ? "A candidate with a joining date appears here once moved to Dropped, before or after joining."
                  : "Give a selected candidate a joining date to see them here."
            }
          />
        ) : view === "joined" ? (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Candidate</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Client</TableHead>
                  <TableHead className="hidden text-overline uppercase lg:table-cell">JD</TableHead>
                  {showContact && (
                    <>
                      <TableHead className="hidden text-overline uppercase lg:table-cell">Number</TableHead>
                      <TableHead className="hidden text-overline uppercase xl:table-cell">Location</TableHead>
                    </>
                  )}
                  <TableHead className="hidden text-overline uppercase lg:table-cell">Recruiter / Vendor</TableHead>
                  <TableHead className="hidden text-overline uppercase xl:table-cell">Reference remark</TableHead>
                  <TableHead className="hidden text-overline uppercase xl:table-cell">Vendor remark</TableHead>
                  <TableHead className="text-overline uppercase">Joining date</TableHead>
                  <TableHead className="hidden text-overline uppercase lg:table-cell">LWD</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">EMP ID</TableHead>
                  <TableHead className="hidden text-right text-overline uppercase md:table-cell">CTC</TableHead>
                  {showAmounts && (
                    <>
                      <TableHead className="hidden text-right text-overline uppercase lg:table-cell">Client fee</TableHead>
                      <TableHead className="hidden text-right text-overline uppercase xl:table-cell">Vendor</TableHead>
                      <TableHead className="hidden text-right text-overline uppercase xl:table-cell">Recruiter</TableHead>
                      <TableHead className="hidden text-overline uppercase xl:table-cell">Payment days</TableHead>
                    </>
                  )}
                  <TableHead className="hidden text-overline uppercase xl:table-cell">Replacement period</TableHead>
                  <TableHead className="hidden text-overline uppercase xl:table-cell">Payout status</TableHead>
                  <TableHead className="hidden text-overline uppercase xl:table-cell">Joining confirmation</TableHead>
                  <TableHead className="hidden text-overline uppercase xl:table-cell">Manager remark</TableHead>
                  {hasActions && (
                    <TableHead className="w-28">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((joining) => {
                  const row = joinedRow(joining);
                  const money = joinedAmounts(joining);
                  return (
                    <TableRow key={joining.id}>
                      <TableCell className="min-w-40 max-w-72">
                        <p className="font-medium whitespace-normal">{row.candidate}</p>
                        <BillingBadges joining={joining} />
                        <p className="text-xs whitespace-normal text-muted-foreground">
                          <span className="font-mono">{candidateCode(joining.submission.candidate.code)}</span>
                          <span className="md:hidden">
                            {" "}
                            · {row.jd}, {row.client}
                          </span>
                        </p>
                        <p className="text-xs whitespace-normal text-muted-foreground md:hidden">
                          EMP ID <span className="font-mono">{row.employeeCode}</span> · CTC {row.ctc}
                        </p>
                        {showContact && (
                          <p className="text-xs whitespace-normal text-muted-foreground lg:hidden">
                            <span className="tabular">{row.phone}</span> · {row.location}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="hidden whitespace-normal md:table-cell">{row.client}</TableCell>
                      <TableCell className="hidden whitespace-normal lg:table-cell">{row.jd}</TableCell>
                      {showContact && (
                        <>
                          <TableCell className="hidden whitespace-nowrap tabular lg:table-cell">{row.phone}</TableCell>
                          <TableCell className="hidden whitespace-normal xl:table-cell">{row.location}</TableCell>
                        </>
                      )}
                      <TableCell className="hidden text-sm whitespace-normal lg:table-cell">{row.source}</TableCell>
                      <TableCell className="hidden max-w-60 text-sm whitespace-normal xl:table-cell">{row.referenceRemark}</TableCell>
                      <TableCell className="hidden max-w-60 text-sm whitespace-normal xl:table-cell">{row.vendorRemark}</TableCell>
                      <TableCell className="whitespace-nowrap tabular">{row.joiningDate}</TableCell>
                      <TableCell className="hidden whitespace-nowrap tabular lg:table-cell">{row.lastWorkingDay}</TableCell>
                      <TableCell className="hidden font-mono md:table-cell">{row.employeeCode}</TableCell>
                      <TableCell className="hidden text-right whitespace-nowrap tabular md:table-cell">{row.ctc}</TableCell>
                      {showAmounts && (
                        <>
                          <TableCell className="hidden text-right whitespace-nowrap tabular lg:table-cell">{money?.clientFee ?? "—"}</TableCell>
                          <TableCell className="hidden text-right whitespace-nowrap tabular xl:table-cell">{money?.vendor ?? "—"}</TableCell>
                          <TableCell className="hidden text-right whitespace-nowrap tabular xl:table-cell">{money?.recruiter ?? "—"}</TableCell>
                          <TableCell className="hidden whitespace-nowrap tabular xl:table-cell">{money?.paymentDays ?? "—"}</TableCell>
                        </>
                      )}
                      <TableCell className="hidden whitespace-nowrap tabular xl:table-cell">{row.replacementPeriod}</TableCell>
                      <TableCell className="hidden whitespace-nowrap xl:table-cell">{row.payoutStatus}</TableCell>
                      <TableCell className="hidden text-sm whitespace-normal xl:table-cell">{row.confirmation}</TableCell>
                      <TableCell className="hidden max-w-60 text-sm whitespace-normal xl:table-cell">{row.managerRemark}</TableCell>
                      {hasActions && <RowActions joining={joining} canEdit={canSchedule} onEdit={() => setSheet({ joining })} />}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
            </div>
          </div>
        ) : view === "dropped" ? (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Candidate</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Client</TableHead>
                  <TableHead className="hidden text-overline uppercase lg:table-cell">JD</TableHead>
                  <TableHead className="hidden text-overline uppercase lg:table-cell">Recruiter / Vendor</TableHead>
                  <TableHead className="text-overline uppercase">Drop date</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Drop reason</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Previous stage</TableHead>
                  <TableHead className="hidden text-overline uppercase lg:table-cell">Before / after joining</TableHead>
                  <TableHead className="hidden text-overline uppercase xl:table-cell">Replacement required</TableHead>
                  <TableHead className="hidden text-overline uppercase xl:table-cell">Payout hold</TableHead>
                  {hasActions && (
                    <TableHead className="w-28">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((joining) => {
                  const row = droppedRow(joining);
                  return (
                    <TableRow key={joining.id}>
                      <TableCell className="min-w-40 max-w-72">
                        <p className="font-medium whitespace-normal">{row.candidate}</p>
                        <BillingBadges joining={joining} />
                        <p className="text-xs whitespace-normal text-muted-foreground">
                          <span className="font-mono">{candidateCode(joining.submission.candidate.code)}</span>
                          <span className="md:hidden">
                            {" "}
                            · {row.jd}, {row.client}
                          </span>
                        </p>
                        <p className="text-xs whitespace-normal text-muted-foreground lg:hidden">
                          {row.when} · was {row.previousStage}
                        </p>
                      </TableCell>
                      <TableCell className="hidden whitespace-normal md:table-cell">{row.client}</TableCell>
                      <TableCell className="hidden whitespace-normal lg:table-cell">{row.jd}</TableCell>
                      <TableCell className="hidden text-sm whitespace-normal lg:table-cell">{row.source}</TableCell>
                      <TableCell className="whitespace-nowrap tabular">{row.dropDate}</TableCell>
                      <TableCell className="hidden text-sm whitespace-normal md:table-cell">{row.dropReason}</TableCell>
                      <TableCell className="hidden whitespace-nowrap md:table-cell">{row.previousStage}</TableCell>
                      <TableCell className="hidden whitespace-nowrap lg:table-cell">{row.when}</TableCell>
                      <TableCell className="hidden whitespace-nowrap xl:table-cell">{row.replacementRequired}</TableCell>
                      <TableCell className="hidden text-sm whitespace-normal xl:table-cell">{row.payoutHold}</TableCell>
                      {hasActions && <RowActions joining={joining} canEdit={canSchedule} onEdit={() => setSheet({ joining })} />}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
            </div>
          </div>
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Joining date</TableHead>
                  <TableHead className="text-overline uppercase">Candidate</TableHead>
                  <TableHead className="text-overline uppercase">Status</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Documents</TableHead>
                  <TableHead className="hidden text-overline uppercase lg:table-cell">Billing matures</TableHead>
                  {hasActions && (
                    <TableHead className="w-28">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((joining) => (
                  <TableRow key={joining.id}>
                    <TableCell className="whitespace-nowrap tabular">{formatBusinessDate(joining.joiningDate)}</TableCell>
                    <TableCell className="min-w-48 max-w-80">
                      <p className="font-medium whitespace-normal">{joining.submission.candidate.name}</p>
                      <BillingBadges joining={joining} />
                      <p className="text-xs whitespace-normal text-muted-foreground">
                        <span className="font-mono">{candidateCode(joining.submission.candidate.code)}</span> · {joining.submission.requirement.title},{" "}
                        {joining.submission.requirement.client.name}
                      </p>
                      <p className="text-xs whitespace-normal text-muted-foreground">
                        {joining.vendor ? `Vendor ${joining.vendor.name}` : "Own sourcing"} · Recruiter {joining.recruiter.name}
                      </p>
                      <div className="mt-1 md:hidden">
                        <DocumentsButton joining={joining} onOpen={setDocuments} />
                      </div>
                    </TableCell>
                    <TableCell>
                      <JoiningStatusBadge status={joining.status} />
                      {joining.droppedAfterJoining && <p className="mt-1 text-xs text-muted-foreground">After joining</p>}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <DocumentsButton joining={joining} onOpen={setDocuments} />
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap lg:table-cell">
                      <span className="tabular">{formatBusinessDate(joining.maturesOn)}</span>
                      <span className="block text-xs text-muted-foreground">{joining.billingDays} billing days</span>
                    </TableCell>
                    {hasActions && <RowActions joining={joining} canEdit={canSchedule} onEdit={() => setSheet({ joining })} />}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
            </div>
          </div>
        )}
      </div>
      <JoiningDocumentsSheet joining={documents} onOpenChange={(open) => !open && setDocuments(null)} />
      <JoiningSheet key={sheet?.joining?.id ?? "new"} open={sheet !== null} onOpenChange={(open) => !open && setSheet(null)} joining={sheet?.joining} />
    </>
  );
}

/** "N pending" or "Complete" for a joining's kit; opens the documents sheet (T-768, D-121). */
function DocumentsButton({ joining, onOpen }: { joining: Joining; onOpen: (joining: Joining) => void }) {
  const pending = joining.pendingDocuments;
  return (
    <Button variant="ghost" size="sm" aria-label={`Documents for ${joining.submission.candidate.name}: ${pending === 0 ? "complete" : `${pending} pending`}`} onClick={() => onOpen(joining)}>
      <FileCheck />
      <StatusBadge tone={pending === 0 ? "success" : "warning"}>{pending === 0 ? "Complete" : `${pending} pending`}</StatusBadge>
    </Button>
  );
}

/**
 * The Billed and Replacement badges of a joining (T-2464): Billed links to its invoice for the roles that open invoices,
 * plain otherwise; Replacement names the dropped placement it replaces.
 */
function BillingBadges({ joining }: { joining: Joining }) {
  const me = useCurrentUser();
  const action = invoiceAction(joining, me.role);
  if (!joining.billing && !joining.replacementFor) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {joining.billing &&
        (action?.kind === "view" ? (
          <Link href={action.href} aria-label={`Invoice ${joining.billing.invoiceNumber} for ${joining.submission.candidate.name}`} className="rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <StatusBadge tone="success">Billed</StatusBadge>
          </Link>
        ) : (
          <StatusBadge tone="success">Billed</StatusBadge>
        ))}
      {joining.replacementFor && <StatusBadge tone="info">Replacement for {joining.replacementFor.candidateName}</StatusBadge>}
    </div>
  );
}

/** Edit for schedulers, plus View invoice or Raise invoice for the roles `invoiceAction` gives one (T-2464). */
function RowActions({ joining, canEdit, onEdit }: { joining: Joining; canEdit: boolean; onEdit: () => void }) {
  const me = useCurrentUser();
  const action = invoiceAction(joining, me.role);
  const name = joining.submission.candidate.name;
  return (
    <TableCell className="text-right">
      <div className="flex flex-col items-end gap-1 sm:flex-row sm:justify-end">
        {action && (
          <Button asChild variant="outline" size="sm">
            <Link href={action.href} aria-label={`${action.label} for ${name}`}>
              <FileText /> {action.label}
            </Link>
          </Button>
        )}
        {canEdit && (
          <Button variant="outline" size="sm" aria-label={`Edit joining of ${name}`} onClick={onEdit}>
            <Pencil /> Edit
          </Button>
        )}
      </div>
    </TableCell>
  );
}
