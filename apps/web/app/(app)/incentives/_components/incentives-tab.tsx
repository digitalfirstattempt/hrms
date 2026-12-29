"use client";

import { DEFAULT_PAGE_SIZE, INCENTIVE_STATUSES, INCENTIVE_STATUS_LABEL, canSeeRequirementFee, isRecruiter, isTeamLead, type Role } from "@fa/shared";
import { Ban, Check, Coins, HandCoins, Undo2, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EarningsTiles } from "@/components/patterns/earnings-tiles";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { StatCard } from "@/components/patterns/stat-card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { incentiveCode } from "@/lib/codes";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate, formatMonth } from "@/lib/datetime";
import { useListParams, type SetParams } from "@/lib/list-params";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { describeIncentive, incentiveDueText } from "@/lib/incentive-text";
import { STICKY_ACTION } from "@/lib/sticky-action";
import { cn } from "@/lib/utils";
import { useCan } from "@/lib/permissions";
import { ExpectedIncentives } from "./expected-incentives";
import { incentivePaidText } from "./format";
import { IncentiveStatusBadge } from "@/components/patterns/incentive-status-badge";
import { PaySheet } from "./pay-sheet";
import { ReasonDialog, type ReasonRequest } from "./reason-dialog";
import { useApproveIncentive, useIncentives, useMyIncentiveEarnings, type Incentive } from "./queries";

const ALL = "all";

/** Where a recruiter's placement stands (T-2304, FLOW-049). */
const JOINING_STATUS_LABEL: Record<NonNullable<Incentive["joiningStatus"]>, string> = { JOINED: "Joined", ACTIVE: "Active", DROPPED: "Dropped", REPLACED: "Replaced" };

/**
 * "Incentives" (T-783, D-119): what each person in the caller's scope has earned, newest due day first, with what is
 * pending, approved and paid over every match (the API's `totals`). A Manager or the Owner approves, rejects and cancels;
 * the Owner and Accounts pay by hand and reverse a hand payment; the payroll run pays the rest on the payslip. Every
 * button follows the role and the status; the API decides.
 */
export function IncentivesTab({ role, setParams }: { role: Role; setParams: SetParams }) {
  const { searchParams, page } = useListParams();
  const q = searchParams.get("q") ?? "";
  const status = INCENTIVE_STATUSES.find((s) => s === searchParams.get("status"));
  const { data, isPending, error, isFetching } = useIncentives({ q: q || undefined, status, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const approve = useApproveIncentive();
  const [reasoning, setReasoning] = useState<ReasonRequest | null>(null);
  const [paying, setPaying] = useState<Incentive | null>(null);
  const filtered = Boolean(q || status);
  const mayDecide = useCan("incentives", "approve");
  const mayPay = useCan("incentive_payments", "create");
  const mayReverse = useCan("incentive_payments", "delete");
  const seesExpected = useCan("incentive_forecast", "view");
  const showFee = canSeeRequirementFee(role);
  const showActions = mayDecide || mayPay || mayReverse;
  const totals = data?.totals;
  // Recruiters and Team Leads earn incentives; their own money against the client's payments (T-2155, FLOW-049).
  const earns = isRecruiter(role) || isTeamLead(role);
  const earnings = useMyIncentiveEarnings(earns);

  const onApprove = (incentive: Incentive) =>
    approve.mutate(incentive.id, {
      onSuccess: () => toast.success(`${incentiveCode(incentive.code)} approved. ${incentive.recipient.name} is told.`),
      onError: (e) => toast.error(errorMessage(e)),
    });

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {earns && (
        <section className="grid gap-2" aria-labelledby="my-incentive-earnings">
          <h2 id="my-incentive-earnings" className="text-sm font-medium">
            Your incentives against the client&apos;s payments
          </h2>
          <p className="text-xs text-muted-foreground">Expected: the client has not paid the invoice yet. Due and overdue: the client paid; overdue once the due day has passed.</p>
          <EarningsTiles summary={earnings.data} error={Boolean(earnings.error)} />
        </section>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard label={totals ? `Pending approval (${totals.pendingCount})` : "Pending approval"} value={totals && formatPaise(totals.pendingPaise)} error={Boolean(error)} />
        <StatCard label={totals ? `Approved, to pay (${totals.approvedCount})` : "Approved, to pay"} value={totals && formatPaise(totals.approvedPaise)} error={Boolean(error)} />
        <StatCard label={totals ? `Paid (${totals.paidCount})` : "Paid"} value={totals && formatPaise(totals.paidPaise)} error={Boolean(error)} />
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null, epage: null })} placeholder="Search person, rule or candidate" label="Search incentives" />
        <Select value={status ?? ALL} onValueChange={(v) => setParams({ status: v === ALL ? null : v, page: null })}>
          <SelectTrigger className="w-full sm:w-48" aria-label="Filter by status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All statuses</SelectItem>
            {INCENTIVE_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {INCENTIVE_STATUS_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Accounts reads raised incentives only (`incentiveScope`), so the API gives it no expected ones. */}
      {seesExpected && <ExpectedIncentives setParams={setParams} />}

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
          icon={Coins}
          title={filtered ? "No incentives match these filters" : "No incentives yet"}
          hint={filtered ? "Try another status or search." : "An incentive is raised on its due day. Until then it shows under Expected."}
        />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">Person</TableHead>
                <TableHead className="text-overline uppercase">Rule</TableHead>
                <TableHead className="text-overline uppercase">Joined on</TableHead>
                <TableHead className="text-overline uppercase">Placement</TableHead>
                <TableHead className="text-overline uppercase">Month</TableHead>
                <TableHead className="text-overline uppercase">Due on</TableHead>
                <TableHead className="text-overline text-right uppercase">Amount</TableHead>
                <TableHead className="text-overline uppercase">Status</TableHead>
                {showActions && (
                  <TableHead className={cn("w-0", STICKY_ACTION)}>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((incentive) => {
                const code = incentiveCode(incentive.code);
                const { due, terms } = incentiveDueText(incentive);
                return (
                  <TableRow key={incentive.id} className="group">
                    <TableCell className="min-w-40 max-w-64">
                      <span className="block font-medium whitespace-normal">{incentive.recipient.name}</span>
                      <span className="block font-mono text-xs text-muted-foreground">{code}</span>
                    </TableCell>
                    <TableCell className="min-w-48 max-w-72">
                      <span className="block whitespace-normal">{incentive.ruleName}</span>
                      <span className="block text-xs whitespace-normal text-muted-foreground">
                        {incentive.candidate ? `${incentive.candidate.name} · ` : ""}
                        {describeIncentive({ ...incentive, feePaise: showFee ? incentive.feePaise : null })}
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{incentive.joiningDate ? formatBusinessDate(incentive.joiningDate) : "—"}</TableCell>
                    <TableCell className="whitespace-nowrap">{incentive.joiningStatus ? JOINING_STATUS_LABEL[incentive.joiningStatus] : "—"}</TableCell>
                    <TableCell className="whitespace-nowrap">{formatMonth(incentive.month)}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {due}
                      {terms && <span className="mt-1 block text-xs text-muted-foreground">{terms}</span>}
                      {incentive.receiptOn && <span className="mt-1 block text-xs text-muted-foreground">Receipt {formatBusinessDate(incentive.receiptOn)}</span>}
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      <span className="block font-medium tabular">{formatPaise(incentive.amountPaise)}</span>
                    </TableCell>
                    <TableCell className="min-w-36">
                      <IncentiveStatusBadge status={incentive.status} onHold={incentive.onHold} />
                      {incentive.status === "APPROVED" && incentive.approvedBy && <span className="mt-1 block text-xs text-muted-foreground">by {incentive.approvedBy.name}</span>}
                      {incentive.status === "PAID" && (
                        <span className="mt-1 block max-w-56 text-xs whitespace-normal text-muted-foreground">{incentivePaidText(incentive)}</span>
                      )}
                      {incentive.onHold && incentive.holdReason && <span className="mt-1 block max-w-56 text-xs whitespace-normal text-muted-foreground">{incentive.holdReason}</span>}
                      {incentive.reason && <span className="mt-1 block max-w-56 text-xs whitespace-normal text-muted-foreground">{incentive.reason}</span>}
                    </TableCell>
                    {showActions && (
                      <TableCell className={cn("text-right", STICKY_ACTION)}>
                        <div className="flex justify-end gap-1">
                          {mayDecide && incentive.status === "PENDING" && (
                            <>
                              {!incentive.onHold && (
                              <Button variant="outline" size="sm" disabled={approve.isPending} onClick={() => onApprove(incentive)} aria-label={`Approve ${code} for ${incentive.recipient.name}`}>
                                <Check /> Approve
                              </Button>
                              )}
                              <Button variant="ghost" size="sm" onClick={() => setReasoning({ action: "reject", incentive })} aria-label={`Reject ${code} for ${incentive.recipient.name}`}>
                                <X /> Reject
                              </Button>
                            </>
                          )}
                          {mayPay && incentive.status === "APPROVED" && !incentive.onHold && (
                            <Button variant="outline" size="sm" onClick={() => setPaying(incentive)} aria-label={`Pay ${code} to ${incentive.recipient.name} now`}>
                              <HandCoins /> Pay now
                            </Button>
                          )}
                          {mayDecide && (incentive.status === "PENDING" || incentive.status === "APPROVED") && (
                            <Button variant="ghost" size="sm" onClick={() => setReasoning({ action: "cancel", incentive })} aria-label={`Cancel ${code} for ${incentive.recipient.name}`}>
                              <Ban /> Cancel
                            </Button>
                          )}
                          {mayReverse && incentive.status === "PAID" && incentive.paidVia === "DIRECT" && (
                            <Button variant="ghost" size="sm" onClick={() => setReasoning({ action: "reverse", incentive })} aria-label={`Reverse the payment of ${code}`}>
                              <Undo2 /> Reverse
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
          </div>
        </div>
      )}
      <ReasonDialog request={reasoning} onOpenChange={(open) => !open && setReasoning(null)} />
      <PaySheet incentive={paying} onOpenChange={(open) => !open && setPaying(null)} />
    </div>
  );
}
