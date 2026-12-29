"use client";

import { CLIENT_COMMERCIAL_MODEL_LABEL, isStaffingFeeModel, quoteFeeOnBasis } from "@fa/shared";
import { CalendarClock, History, Pencil } from "lucide-react";
import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { MonthSwitch } from "@/components/patterns/month-switch";
import { currentMonthInIndia, formatBusinessDate, formatDateTimeWithYear } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { formatRate } from "@/lib/percent";
import { formatPaise, rupeeInputToPaise } from "@/lib/money";
import { useCan } from "@/lib/permissions";
import { AdvanceBalance } from "./advance-balance";
import { BillingMinimum } from "./billing-minimum";
import { SiteBillingSection } from "./site-billing";
import { CommercialForm } from "./commercial-form";
import { FeeRevisions } from "./fee-revisions";
import { TermLines } from "./term-lines";
import { useClientCommercial, useCommercialHistory, useStaffingQuote, type ClientCommercial, type ClientCommercialSnapshot } from "./commercial-queries";

/** Try a candidate's CTC against the terms billing uses, on the client's fee basis: the same `quoteFeeOnBasis` as the API (T-2507). */
function TryCtc({ terms }: { terms: ClientCommercial["billing"] }) {
  const takeHome = terms.model === "PERCENT_OF_CTC" && terms.feeCtcBasis === "TAKE_HOME";
  const [ctc, setCtc] = useState("");
  const paise = rupeeInputToPaise(ctc);
  const quote = paise ? quoteFeeOnBasis(terms, terms.feeCtcBasis, paise) : null;
  return (
    <div className="grid gap-1">
      <Field id="commercial-try-ctc" label={takeHome ? "Try a monthly take-home (₹)" : "Try an annual CTC (₹)"}>
        <Input id="commercial-try-ctc" inputMode="decimal" value={ctc} onChange={(e) => setCtc(e.target.value)} placeholder={takeHome ? "60000" : "1200000"} />
      </Field>
      {paise === undefined ? (
        <ErrorNote variant="plain" size="xs">
          Enter the amount in rupees.
        </ErrorNote>
      ) : paise && !quote ? (
        <p className="text-xs text-muted-foreground">These terms cannot price this amount yet.</p>
      ) : quote ? (
        <p className="tabular text-sm" aria-live="polite">
          Fee {formatPaise(quote.feePaise)}
          {quote.instalments.length > 1 && ` in ${quote.instalments.length} instalments: ${quote.instalments.map((i) => formatPaise(i.amountPaise)).join(" + ")}`}
        </p>
      ) : null}
    </div>
  );
}

/** The month's fee for the people deployed to this client: the API's `staffingFee` over their payslips (T-894, D-306). */
function TryMonth({ clientId }: { clientId: string }) {
  const [month, setMonth] = useState(currentMonthInIndia());
  const { data, isPending, error } = useStaffingQuote(clientId, month, true);
  return (
    <div className="grid gap-2">
      <MonthSwitch month={month} onChange={setMonth} />
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-10" />
      ) : (
        <dl className="tabular grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 text-sm" aria-live="polite">
          <dt className="text-muted-foreground">People deployed</dt>
          <dd>
            {data.headcount}
            {data.headcountEquivalent !== data.headcount && <span className="text-muted-foreground"> ({data.headcountEquivalent} full-month by days)</span>}
            {data.headcount > data.payslipCount &&<span className="text-muted-foreground"> ({data.payslipCount} with a payslip)</span>}
          </dd>
          {data.basePaise > 0 && (
            <>
              <dt className="text-muted-foreground">Calculated on</dt>
              <dd>{formatPaise(data.basePaise)}</dd>
            </>
          )}
          <dt className="text-muted-foreground">Service fee</dt>
          <dd>{formatPaise(data.feePaise)}</dd>
          {data.passThroughPaise > 0 && (
            <>
              <dt className="text-muted-foreground">Employer cost at cost</dt>
              <dd>{formatPaise(data.passThroughPaise)}</dd>
            </>
          )}
          {data.commitmentPaise > 0 && (
            <>
              <dt className="text-muted-foreground">Committed head count ({data.commitmentHeads} short)</dt>
              <dd>{formatPaise(data.commitmentPaise)}</dd>
            </>
          )}
          {data.minimumTopUpPaise > 0 && (
            <>
              <dt className="text-muted-foreground">Top-up to the minimum</dt>
              <dd>{formatPaise(data.minimumTopUpPaise)}</dd>
            </>
          )}
          <dt className="font-medium">Month total</dt>
          <dd className="font-medium">{formatPaise(data.totalPaise)}</dd>
        </dl>
      )}
      {data?.minimumWarning && (
        <p role="status" className="rounded-lg border border-warning/40 bg-warning/10 p-2 text-xs">
          {data.minimumWarning}
        </p>
      )}
      {data && data.siteRates.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Site rates used:{" "}
          {data.siteRates
            .map((r) => `${r.site} ${r.ratePaise !== null ? `${formatPaise(r.ratePaise)} per head` : formatRate(r.rateBasisPoints)}`)
            .join(" · ")}
          . The other sites are at the contract price.
        </p>
      )}
      {data?.effectiveFrom && <p className="text-xs text-muted-foreground">Priced on the terms in force from {formatBusinessDate(data.effectiveFrom)}.</p>}
      <p className="text-xs text-muted-foreground">Preview only. A whole head counts for the whole month and payslip cost is not split between clients.</p>
    </div>
  );
}

function Version({ snapshot }: { snapshot: ClientCommercialSnapshot }) {
  return (
    <li className="grid gap-1 rounded-md border px-3 py-2 text-xs">
      <span className="font-medium">
        Version {snapshot.version} · {CLIENT_COMMERCIAL_MODEL_LABEL[snapshot.model]}
      </span>
      <TermLines terms={snapshot} />
      <span className="text-muted-foreground">
        {snapshot.changedBy.name} · {formatDateTimeWithYear(snapshot.createdAt)}
      </span>
    </li>
  );
}

function Versions({ clientId }: { clientId: string }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useCommercialHistory(clientId, page, true);
  if (error) return <LoadError error={error} compact />;
  if (isPending) return <Skeleton className="h-16" />;
  return (
    <>
      <ul className="grid gap-2">
        {data.items.map((s) => (
          <Version key={s.id} snapshot={s} />
        ))}
      </ul>
      {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </>
  );
}

/**
 * A client's commercial terms (T-893, F-160, D-267): the fee model and its numbers, a try-it CTC,
 * every saved version and the dated rate revisions (T-895, F-162, D-336). Asking for a revision needs
 * `canWrite` (Owner and Manager, not an archived client); the direct edit is the Owner's.
 */
export function ClientCommercialTerms({ clientId, canWrite }: { clientId: string; canWrite: boolean }) {
  const { data, isPending, error } = useClientCommercial(clientId);
  // "edit" saves at once (the Owner); "revise" asks for new terms from a day (T-895, D-336).
  const [editing, setEditing] = useState<"edit" | "revise" | null>(null);
  const [showVersions, setShowVersions] = useState(false);
  const [showRevisions, setShowRevisions] = useState(false);
  const { role } = useCurrentUser();
  const canSeeDeposits = useCan("client_deposits", "view");
  const canSeeBillingRules = useCan("client_billing_rules", "view");
  const canRequestException = useCan("client_billing_rules", "create") && canWrite;
  const canSeeRevisions = useCan("client_fee_revisions", "view");
  const canRevise = useCan("client_fee_revisions", "create") && canWrite;
  const canEditTerms = role === "BOSS" && canWrite;

  return (
    <section aria-labelledby="client-commercial" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id="client-commercial" className="text-overline text-muted-foreground uppercase">
          Commercial terms
        </h3>
        {(canRevise || canEditTerms) && !editing && data && (
          <div className="flex flex-wrap justify-end gap-2">
            {canRevise && (
              <Button type="button" variant="outline" size="sm" onClick={() => setEditing("revise")}>
                <CalendarClock /> Revise rate
              </Button>
            )}
            {canEditTerms && (
              <Button type="button" variant="outline" size="sm" onClick={() => setEditing("edit")}>
                <Pencil /> Edit terms
              </Button>
            )}
          </div>
        )}
      </div>
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : editing ? (
        <CommercialForm clientId={clientId} terms={data} mode={editing} onDone={() => setEditing(null)} />
      ) : (
        <div className="grid gap-3 rounded-xl border bg-card p-3">
          {/* A client created without terms has no version and no amounts (a payroll client holds a placeholder model, T-2344c). */}
          {data.version === 0 && data.feePaise === null && data.feeBasisPoints === null && data.slabs.length === 0 && data.milestones.length === 0 ? (
            <p className="text-sm text-muted-foreground">No commercial terms set yet.</p>
          ) : (
            <>
              <p className="text-sm font-medium">{CLIENT_COMMERCIAL_MODEL_LABEL[data.model]}</p>
              <TermLines terms={data} basis={data.billing.feeCtcBasis} />
            </>
          )}
          {data.billing.agreement && (
            <div role="note" className="grid gap-1 rounded-lg border border-primary/30 bg-primary-soft/40 p-3">
              <p className="text-sm font-medium">
                Billing uses the agreement {data.billing.agreement.title}: {CLIENT_COMMERCIAL_MODEL_LABEL[data.billing.model]}
              </p>
              <TermLines terms={data.billing} basis={data.billing.feeCtcBasis} />
              <p className="text-xs text-muted-foreground">The client terms above apply only when no active agreement has a fee.</p>
            </div>
          )}
          {isStaffingFeeModel(data.model) ? (
            // The month's costs come from payslips: the Owner, Managers and Accounts only, like the API.
            role === "BOSS" || role === "MANAGER" || role === "ACCOUNTS" ? (
              <>
                <TryMonth clientId={clientId} />
                {canSeeDeposits && <AdvanceBalance clientId={clientId} />}
                {canSeeBillingRules && <BillingMinimum clientId={clientId} model={data.model} isOwner={canEditTerms} canRequest={canRequestException} />}
                {canSeeBillingRules && data.model !== "RETAINER" && <SiteBillingSection clientId={clientId} isOwner={canEditTerms} />}
              </>
            ) : null
          ) : (
            <>
              {(data.billing.model !== "FLAT" || data.billing.feePaise !== null) && <TryCtc terms={data.billing} />}
              {canSeeDeposits && <AdvanceBalance clientId={clientId} hideEmpty />}
            </>
          )}
          {canSeeRevisions && (
            <Button type="button" variant="ghost" size="sm" className="justify-self-start" aria-expanded={showRevisions} onClick={() => setShowRevisions((v) => !v)}>
              <CalendarClock /> {showRevisions ? "Hide rate revisions" : "Rate revisions"}
            </Button>
          )}
          {canSeeRevisions && showRevisions && <FeeRevisions clientId={clientId} canWrite={canWrite} />}
          {data.version > 0 && (
            <>
              <Button type="button" variant="ghost" size="sm" className="justify-self-start" aria-expanded={showVersions} onClick={() => setShowVersions((v) => !v)}>
                <History /> {showVersions ? "Hide versions" : `Versions (${data.version})`}
              </Button>
              {showVersions && <Versions clientId={clientId} />}
            </>
          )}
        </div>
      )}
    </section>
  );
}
