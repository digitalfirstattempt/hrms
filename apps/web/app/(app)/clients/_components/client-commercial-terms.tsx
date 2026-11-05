"use client";

import { CLIENT_COMMERCIAL_MODEL_LABEL, isStaffingFeeModel, quoteFee, STAFFING_FEE_BASE_LABEL, type CommercialTerms } from "@fa/shared";
import { History, Pencil } from "lucide-react";
import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { MonthSwitch } from "@/components/patterns/month-switch";
import { currentMonthInIndia, formatDateTimeWithYear } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { basisPointsToPercentInput, formatPaise, rupeeInputToPaise } from "@/lib/money";
import { CommercialForm } from "./commercial-form";
import { useClientCommercial, useCommercialHistory, useStaffingQuote, type ClientCommercial, type ClientCommercialSnapshot } from "./commercial-queries";

type Terms = Pick<ClientCommercial, "model" | "feePaise" | "feeBasisPoints" | "minFeePaise" | "feeBase" | "slabs" | "milestones">;

const percent = (bps: number) => `${basisPointsToPercentInput(bps)}%`;

/** The terms in words, one line per rule, shared by the current terms and a past version. */
function TermLines({ terms }: { terms: Terms }) {
  const min = terms.minFeePaise === null ? null : `Minimum ${formatPaise(terms.minFeePaise)}`;
  return (
    <ul className="grid gap-0.5 text-sm">
      {terms.model === "FLAT" && <li>{terms.feePaise === null ? "No fee agreed yet" : `${formatPaise(terms.feePaise)} per placement`}</li>}
      {terms.model === "PER_HEAD" && terms.feePaise !== null && <li>{formatPaise(terms.feePaise)} per head, per month</li>}
      {terms.model === "RETAINER" && terms.feePaise !== null && <li>{formatPaise(terms.feePaise)} a month, whatever the head count</li>}
      {(terms.model === "MARKUP" || terms.model === "COST_PLUS") && terms.feeBasisPoints !== null && terms.feeBase !== null && (
        <li>
          {percent(terms.feeBasisPoints)} {terms.model === "MARKUP" ? "markup" : "margin"} on {STAFFING_FEE_BASE_LABEL[terms.feeBase].toLowerCase()}
          {terms.model === "COST_PLUS" && ", employer cost passed through"}
        </li>
      )}
      {terms.model === "PERCENT_OF_CTC" && terms.feeBasisPoints !== null && <li>{percent(terms.feeBasisPoints)} of annual CTC</li>}
      {terms.model === "SLAB" &&
        terms.slabs.map((s, i) => (
          <li key={i} className="tabular">
            {s.upToCtcPaise === null ? "Above that" : `Up to ${formatPaise(s.upToCtcPaise)}`}: {s.flatPaise !== null ? formatPaise(s.flatPaise) : `${percent(s.basisPoints ?? 0)} of CTC`}
          </li>
        ))}
      {terms.model === "MILESTONE" && (
        <>
          {terms.feePaise !== null && <li>{formatPaise(terms.feePaise)} in instalments</li>}
          {terms.milestones.map((m, i) => (
            <li key={i}>
              {m.label}: {percent(m.shareBasisPoints)}, {m.afterDays === 0 ? "on joining" : `${m.afterDays} days after joining`}
            </li>
          ))}
        </>
      )}
      {min && <li className="text-muted-foreground">{min}</li>}
    </ul>
  );
}

/** Try a candidate's CTC against the saved terms; the same `quoteFee` the API uses. */
function TryCtc({ terms }: { terms: CommercialTerms }) {
  const [ctc, setCtc] = useState("");
  const paise = rupeeInputToPaise(ctc);
  const quote = paise ? quoteFee(terms, paise) : null;
  return (
    <div className="grid gap-1">
      <Field id="commercial-try-ctc" label="Try an annual CTC (₹)">
        <Input id="commercial-try-ctc" inputMode="decimal" value={ctc} onChange={(e) => setCtc(e.target.value)} placeholder="1200000" />
      </Field>
      {paise === undefined ? (
        <ErrorNote variant="plain" size="xs">
          Enter the CTC in rupees.
        </ErrorNote>
      ) : paise && !quote ? (
        <p className="text-xs text-muted-foreground">These terms cannot price this CTC yet.</p>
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
            {data.headcount > data.payslipCount && <span className="text-muted-foreground"> ({data.payslipCount} with a payslip)</span>}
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
          <dt className="font-medium">Month total</dt>
          <dd className="font-medium">{formatPaise(data.totalPaise)}</dd>
        </dl>
      )}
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
 * and every saved version. Editing needs `canWrite` (Owner and Manager, not an archived client).
 */
export function ClientCommercialTerms({ clientId, canWrite }: { clientId: string; canWrite: boolean }) {
  const { data, isPending, error } = useClientCommercial(clientId);
  const [editing, setEditing] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const { role } = useCurrentUser();

  return (
    <section aria-labelledby="client-commercial" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id="client-commercial" className="text-overline text-muted-foreground uppercase">
          Commercial terms
        </h3>
        {canWrite && !editing && data && (
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
            <Pencil /> Edit terms
          </Button>
        )}
      </div>
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : editing ? (
        <CommercialForm clientId={clientId} terms={data} onDone={() => setEditing(false)} />
      ) : (
        <div className="grid gap-3 rounded-xl border bg-card p-3">
          <p className="text-sm font-medium">{CLIENT_COMMERCIAL_MODEL_LABEL[data.model]}</p>
          <TermLines terms={data} />
          {isStaffingFeeModel(data.model) ? (
            // The month's costs come from payslips: the Owner, Managers and Accounts only, like the API.
            role === "BOSS" || role === "MANAGER" || role === "ACCOUNTS" ? <TryMonth clientId={clientId} /> : null
          ) : data.model !== "FLAT" || data.feePaise !== null ? (
            <TryCtc terms={data} />
          ) : null}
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
