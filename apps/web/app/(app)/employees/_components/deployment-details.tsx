"use client";

import { DEPLOYMENT_EVENT_LABEL, SETTLEMENT_STATUS_LABEL } from "@fa/shared";
import { toast } from "sonner";
import { LoadError } from "@/components/patterns/load-error";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, errorMessage } from "@/lib/api/errors";
import { formatBusinessDate, formatDateTime } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { useApproveSettlement, useCalculateSettlement, useContractImpact, useDeploymentEvents, useSettlement, type Deployment, type Settlement } from "./queries";

/**
 * The lifecycle of one deployment (F-171, T-904, D-354 to D-356): the client contract it counts against, its events
 * and, for the Owner and Accounts once it has ended, the final settlement draft with Recalculate and Approve.
 * Everything is read from the API; approving records the decision and pays nothing.
 */
export function DeploymentDetails({ deployment, maySeeSettlement }: { deployment: Deployment; maySeeSettlement: boolean }) {
  return (
    <div className="grid gap-3 border-t pt-2">
      <ContractImpact deployment={deployment} />
      <Events id={deployment.id} />
      {maySeeSettlement && deployment.status === "ENDED" && <SettlementPanel id={deployment.id} />}
    </div>
  );
}

function ContractImpact({ deployment }: { deployment: Deployment }) {
  const { data, error, isPending } = useContractImpact(deployment.id, true);
  if (error) return <LoadError error={error} compact />;
  if (isPending) return <Skeleton className="h-10" />;
  return (
    <div className="grid gap-0.5 text-xs">
      <p className="font-medium">Client contract</p>
      <p className="text-muted-foreground">
        {data.agreement ? `${data.agreement.title}${data.agreement.expiresOn ? `, expires ${formatBusinessDate(data.agreement.expiresOn)}` : ""}` : "No contract linked."}
      </p>
      <p>
        {data.client.name}: {data.clientHeadcount} deployed{data.countsInHeadcount ? `, ${data.clientHeadcountAfterExit} after this exit` : ""}.
      </p>
      {data.agreementHeadcount !== null && data.agreementHeadcountAfterExit !== null && (
        <p>
          On this contract: {data.agreementHeadcount} deployed{data.countsInHeadcount ? `, ${data.agreementHeadcountAfterExit} after this exit` : ""}.
        </p>
      )}
      {data.committedHeadcount !== null && (
        <p className={data.underCommitmentAfterExit ? "font-medium text-warning" : "text-muted-foreground"}>
          Committed headcount {data.committedHeadcount}
          {data.underCommitmentAfterExit ? `: under commitment ${data.countsInHeadcount ? "after this exit" : "now"}.` : "."}
        </p>
      )}
    </div>
  );
}

function Events({ id }: { id: string }) {
  const { data, error, isPending } = useDeploymentEvents(id, true);
  if (error) return <LoadError error={error} compact />;
  if (isPending) return <Skeleton className="h-10" />;
  return (
    <div className="grid gap-1 text-xs">
      <p className="font-medium">History</p>
      {data.items.length === 0 ? (
        <p className="text-muted-foreground">No lifecycle steps yet.</p>
      ) : (
        <ul className="grid gap-1">
          {data.items.map((event) => (
            <li key={event.id} className="grid gap-0.5">
              <p>
                <span className="font-medium">{DEPLOYMENT_EVENT_LABEL[event.kind]}</span> · {formatBusinessDate(event.effectiveOn)}
                {event.related ? ` · ${event.related.clientName}, ${event.related.site}` : ""}
              </p>
              {event.reason && <p className="break-words text-muted-foreground">{event.reason}</p>}
              <p className="text-muted-foreground">
                {event.createdBy.name} · {formatDateTime(event.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const Row = ({ label, value, strong }: { label: string; value: string; strong?: boolean }) => (
  <div className={`flex justify-between gap-3 ${strong ? "border-t pt-1 font-medium" : ""}`}>
    <dt className={strong ? "" : "text-muted-foreground"}>{label}</dt>
    <dd className="tabular-nums">{value}</dd>
  </div>
);

function SettlementPanel({ id }: { id: string }) {
  const { data, error, isPending } = useSettlement(id, true);
  const calculate = useCalculateSettlement();
  const approve = useApproveSettlement();
  const missing = error instanceof ApiError && error.status === 404;

  const run = (mutation: typeof calculate, done: string) =>
    mutation.mutate(id, { onSuccess: () => toast.success(done), onError: (e) => toast.error(errorMessage(e)) });

  return (
    <div className="grid gap-1 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">Final settlement</p>
        {data && <StatusBadge tone={data.status === "APPROVED" ? "success" : "warning"}>{SETTLEMENT_STATUS_LABEL[data.status]}</StatusBadge>}
      </div>
      {error && !missing ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-24" />
      ) : missing ? (
        <div className="grid gap-2">
          <p className="text-muted-foreground">No settlement draft yet.</p>
          <div>
            <Button type="button" variant="outline" size="sm" disabled={calculate.isPending} onClick={() => run(calculate, "Settlement drafted.")}>
              Draft settlement
            </Button>
          </div>
        </div>
      ) : (
        data && <SettlementBody settlement={data} busy={calculate.isPending || approve.isPending} onCalculate={() => run(calculate, "Settlement recalculated.")} onApprove={() => run(approve, "Settlement approved. Nothing was paid.")} />
      )}
    </div>
  );
}

/** What the bank has done about an approved settlement, as on Payroll, Disbursement (D-22508b). */
export function settlementPaymentNote({ paymentState, paidOn }: Pick<Settlement, "paymentState" | "paidOn">) {
  if (paymentState === "PAID") return `Paid on ${formatBusinessDate(paidOn)}.`;
  if (paymentState === "NOTHING_DUE") return "There is nothing to pay.";
  return "Not paid yet. Record the payment in Payroll, on the Disbursement tab.";
}

function SettlementBody({ settlement: s, busy, onCalculate, onApprove }: { settlement: Settlement; busy: boolean; onCalculate: () => void; onApprove: () => void }) {
  return (
    <div className="grid gap-2">
      <dl className="grid gap-0.5">
        <Row label={`Salary ${formatPaise(s.monthlySalaryPaise)}, ${s.workedDays} of ${s.workingDays} working days`} value={formatPaise(s.salaryDuePaise)} />
        {s.coveredByPayslip && <p className="text-muted-foreground">A payslip already pays this month, so no salary is pending.</p>}
        {s.earningLines.map((line) => (
          <Row key={`earning-${line.name}`} label={line.name} value={`+ ${formatPaise(line.amountPaise)}`} />
        ))}
        {s.incentivesPaise > 0 && <Row label="Approved incentives" value={`+ ${formatPaise(s.incentivesPaise)}`} />}
        {s.unpaidLeavePaise > 0 && <Row label={`Unpaid leave (${s.unpaidLeaveHalfDays / 2} days)`} value={`− ${formatPaise(s.unpaidLeavePaise)}`} />}
        {s.deductionLines.map((line) => (
          <Row key={line.name} label={line.name} value={`− ${formatPaise(line.amountPaise)}`} />
        ))}
        {s.tdsPaise > 0 && <Row label="TDS" value={`− ${formatPaise(s.tdsPaise)}`} />}
        {s.tdsPaise < 0 && <Row label="TDS refund" value={`+ ${formatPaise(-s.tdsPaise)}`} />}
        {s.noticeShortDays > 0 && (
          <Row
            label={`Notice shortfall (${s.noticeShortDays} days short of ${s.noticePeriodDays} x ${formatPaise(s.dailySalaryPaise)} a day)`}
            value={`− ${formatPaise(s.noticeShortfallPaise)}`}
          />
        )}
        {s.noticeShortfallUnrecoveredPaise > 0 && <p className="text-muted-foreground">The pay left could not cover {formatPaise(s.noticeShortfallUnrecoveredPaise)} of the shortfall.</p>}
        {s.noticePeriodDays != null && s.noticeShortDays === 0 && <p className="text-muted-foreground">Notice of {s.noticePeriodDays} days served: no shortfall.</p>}
        <Row label="Net settlement" value={formatPaise(s.netPaise)} strong />
      </dl>
      <p className="text-muted-foreground">
        {s.status === "APPROVED" && s.approvedBy && s.approvedAt
          ? `Approved by ${s.approvedBy.name} on ${formatDateTime(s.approvedAt)}. ${settlementPaymentNote(s)}`
          : "A draft for review. Approving records the decision; it does not pay."}
      </p>
      {s.status === "DRAFT" && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={busy} onClick={onApprove}>
            Approve
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onCalculate}>
            Recalculate
          </Button>
        </div>
      )}
    </div>
  );
}
