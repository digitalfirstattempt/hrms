"use client";

import {
  CLIENT_BILLING_CYCLE_LABEL,
  CLIENT_COMMERCIAL_FIELD_LABEL,
  CLIENT_COMMERCIAL_MODEL_LABEL,
  CLIENT_DROP_PAYOUT_RULE_LABEL,
  CLIENT_FEE_CTC_BASIS_LABEL,
  CLIENT_FEE_MODEL_LABEL,
  CLIENT_SERVICE_TYPE_LABEL,
  CLIENT_SOURCING_FEE_BASIS_LABEL,
  STAFFING_FEE_BASE_LABEL,
  type ClientCommercialField,
  type FeeMilestone,
  type FeeSlab,
} from "@fa/shared";
import { useState } from "react";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { milestoneText, slabText } from "@/lib/fee-terms";
import { basisPointsToPercentInput, formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { type ClientCommercialEdit, useClientCommercialEdits } from "./queries";

const AGREEMENT_PREFIX = "agreement.";

/** A field key of the log as a label: `agreement.feePaise` reads "Agreement: Fee". */
export function commercialFieldLabel(field: string): string {
  const agreement = field.startsWith(AGREEMENT_PREFIX);
  const key = agreement ? field.slice(AGREEMENT_PREFIX.length) : field;
  const label = key in CLIENT_COMMERCIAL_FIELD_LABEL ? CLIENT_COMMERCIAL_FIELD_LABEL[key as ClientCommercialField] : key;
  return agreement ? `Agreement: ${label}` : label;
}

/** The stored text of one value in words: paise as rupees, basis points as a percent, empty as "not set". */
export function commercialValue(field: string, value: string | null): string {
  if (value === null || value === "") return "not set";
  const key = field.startsWith(AGREEMENT_PREFIX) ? field.slice(AGREEMENT_PREFIX.length) : field;
  const n = Number(value);
  if (/Paise$/.test(key) && Number.isInteger(n)) return formatPaise(n);
  if (/BasisPoints$/.test(key) && Number.isInteger(n)) return `${basisPointsToPercentInput(n)}%`;
  if (key === "feeRules") return feeRulesText(value);
  return VALUE_LABELS[key]?.[value] ?? value.replaceAll("_", " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());
}

/** The choice fields of the log, with the labels their own forms use. */
const VALUE_LABELS: Partial<Record<string, Readonly<Record<string, string>>>> = {
  feeModel: CLIENT_FEE_MODEL_LABEL,
  serviceType: CLIENT_SERVICE_TYPE_LABEL,
  feeCtcBasis: CLIENT_FEE_CTC_BASIS_LABEL,
  sourcingFeeCtcBasis: CLIENT_SOURCING_FEE_BASIS_LABEL,
  commercialModel: CLIENT_COMMERCIAL_MODEL_LABEL,
  feeBase: STAFFING_FEE_BASE_LABEL,
  billingCycle: CLIENT_BILLING_CYCLE_LABEL,
  dropPayoutRule: CLIENT_DROP_PAYOUT_RULE_LABEL,
};

/** The stored slabs or instalments (JSON) in words; text that is not a list is shown as it is. */
function feeRulesText(value: string): string {
  let rules: unknown;
  try {
    rules = JSON.parse(value);
  } catch {
    return value;
  }
  if (!Array.isArray(rules)) return value;
  return (rules as (FeeSlab | FeeMilestone)[]).map((r) => ("shareBasisPoints" in r ? milestoneText(r) : slabText(r))).join("; ");
}

/**
 * A client's commercial change log: one row per changed field, with before, after, reason, who and when (T-1914,
 * T-1921). Only the Owner, Managers and Accounts see it; the API refuses everyone else (client rates, D-1762).
 */
export function ClientCommercialEdits({ clientId }: { clientId: string }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useClientCommercialEdits(clientId, page);
  useClampPage(data, setPage);

  return (
    <section aria-labelledby="client-commercial-edits" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h3 id="client-commercial-edits" className="text-overline text-muted-foreground uppercase">
        Commercial changes
      </h3>
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">No changes to the commercial terms yet.</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((edit: ClientCommercialEdit) => (
              <li key={edit.id} className="grid gap-1 rounded-xl border bg-card p-3 text-sm">
                <p className="tabular break-words">
                  <span className="font-medium">{commercialFieldLabel(edit.field)}</span>: {commercialValue(edit.field, edit.fromValue)} to {commercialValue(edit.field, edit.toValue)}
                </p>
                {edit.reason && <p className="break-words whitespace-pre-line">Reason: {edit.reason}</p>}
                <p className="text-xs text-muted-foreground">
                  {edit.changedBy.name} · {formatDateTimeWithYear(edit.createdAt)}
                </p>
              </li>
            ))}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
    </section>
  );
}
