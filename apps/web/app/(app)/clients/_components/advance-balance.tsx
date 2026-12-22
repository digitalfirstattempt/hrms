"use client";

import { LoadError } from "@/components/patterns/load-error";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBusinessDate } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { useDeposits } from "../../invoices/_components/queries";

/**
 * What the client has paid in advance and not yet used (T-1154, D-1142): the open ADVANCE deposits and their total. Advances with
 * automatic offset are used against each staffing invoice, oldest first. The ledger is on the Invoices page, Deposits tab.
 * `hideEmpty`: a placement client shows it only while an advance is held (T-2508).
 */
export function AdvanceBalance({ clientId, hideEmpty = false }: { clientId: string; hideEmpty?: boolean }) {
  const { data, error, isPending } = useDeposits({ clientId, kind: "ADVANCE", status: "OPEN", page: 1, pageSize: 20 });
  if (hideEmpty && !error && !data?.items.length) return null;
  return (
    <section aria-label="Advance balance" className="grid gap-2 rounded-lg border p-3">
      <div className="flex items-baseline justify-between gap-2">
        <h4 className="text-sm font-medium">Advance balance</h4>
        {data && <p className="font-mono text-sm tabular-nums">{formatPaise(data.heldPaise)}</p>}
      </div>
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-8" />
      ) : data.items.length === 0 ? (
        <p className="text-xs text-muted-foreground">No advance held. Add one on the Invoices page, Deposits tab.</p>
      ) : (
        <ul className="grid gap-1 text-xs">
          {data.items.map((d) => (
            <li key={d.id} className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="min-w-0 break-words">
                {d.title}
                <span className="text-muted-foreground">
                  {" "}
                  · {d.autoOffset ? "offsets staffing invoices" : "no automatic offset"}
                  {d.expiresOn ? `, until ${formatBusinessDate(d.expiresOn)}` : ""}
                </span>
              </span>
              <span className="font-mono tabular-nums">{formatPaise(d.balancePaise)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
