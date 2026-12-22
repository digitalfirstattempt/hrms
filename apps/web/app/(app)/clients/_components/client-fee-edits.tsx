"use client";

import { CLIENT_COMMERCIAL_FIELD_LABEL, CLIENT_FEE_CTC_BASIS_LABEL, CLIENT_SOURCING_FEE_BASIS_LABEL } from "@fa/shared";
import { useState } from "react";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { basisPointsToPercentInput, formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { type ClientFeeEdit, useClientFeeEdits } from "./queries";

const paise = (value: number | null) => (value === null ? "not set" : formatPaise(value));
const percent = (value: number | null) => (value === null ? "not set" : `${basisPointsToPercentInput(value)}%`);
const basis = (value: ClientFeeEdit["fromFeeCtcBasis"]) => (value === null ? "not set" : CLIENT_FEE_CTC_BASIS_LABEL[value]);

const sourcingBasis = (value: ClientFeeEdit["fromSourcingFeeCtcBasis"]) => (value === null ? "the fee basis" : CLIENT_SOURCING_FEE_BASIS_LABEL[value]);

/** The lines of one fee edit row: only the columns that moved. */
function changes(edit: ClientFeeEdit): string[] {
  const lines: string[] = [];
  if (edit.fromSourcingFeePaise !== edit.toSourcingFeePaise) {
    lines.push(`Sourcing fee: ${paise(edit.fromSourcingFeePaise)} to ${paise(edit.toSourcingFeePaise)}`);
  }
  if (edit.fromSourcingFeeBasisPoints !== edit.toSourcingFeeBasisPoints) {
    lines.push(`Sourcing fee percentage: ${percent(edit.fromSourcingFeeBasisPoints)} to ${percent(edit.toSourcingFeeBasisPoints)}`);
  }
  if (edit.fromFeeCtcBasis !== edit.toFeeCtcBasis) {
    lines.push(`${CLIENT_COMMERCIAL_FIELD_LABEL.feeCtcBasis}: ${basis(edit.fromFeeCtcBasis)} to ${basis(edit.toFeeCtcBasis)}`);
  }
  if (edit.fromSourcingFeeCtcBasis !== edit.toSourcingFeeCtcBasis) {
    lines.push(`${CLIENT_COMMERCIAL_FIELD_LABEL.sourcingFeeCtcBasis}: ${sourcingBasis(edit.fromSourcingFeeCtcBasis)} to ${sourcingBasis(edit.toSourcingFeeCtcBasis)}`);
  }
  return lines;
}

/**
 * A client's sourcing fee and fee basis edits: who, when, before, after, reason (T-1721, T-1760). Only the
 * Owner, Managers and Accounts see this section; the API refuses everyone else (client revenue, FLOW-016).
 */
export function ClientFeeEdits({ clientId }: { clientId: string }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useClientFeeEdits(clientId, page);
  useClampPage(data, setPage);

  return (
    <section aria-labelledby="client-fee-edits" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h3 id="client-fee-edits" className="text-overline text-muted-foreground uppercase">
        Fee edits
      </h3>
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">No edits of the sourcing fee or fee basis yet.</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((edit) => (
              <li key={edit.id} className="grid gap-1 rounded-xl border bg-card p-3 text-sm">
                {changes(edit).map((line) => (
                  <p key={line} className="tabular break-words">
                    {line}
                  </p>
                ))}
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
