"use client";

import { CalendarClock } from "lucide-react";
import Link from "next/link";
import { clientCode } from "@/lib/codes";
import { contractEndsLabel } from "@/lib/contract-expiry";
import { formatBusinessDate } from "@/lib/datetime";
import { useDashboard } from "./queries";

/**
 * Alert for client contracts ending soon (T-773, D-113; the window is the Owner's `clients.contractAlertDays`, 7 by default). The API sends `contractsEnding` to the
 * Owner and Managers only; nothing shows for other roles, while loading, or when no contract is ending.
 */
export function ContractsEnding() {
  const { data } = useDashboard();
  const alert = data?.contractsEnding;
  if (!alert || alert.total === 0) return null;
  return (
    <section aria-labelledby="contracts-ending" className="mb-6 rounded-xl border border-warning/30 bg-warning-soft p-4">
      <h2 id="contracts-ending" className="mb-3 flex items-center gap-2 text-base font-semibold">
        <CalendarClock className="size-4 text-warning" />
        {alert.total === 1 ? "1 client contract ends" : `${alert.total} client contracts end`} within {alert.withinDays} days
      </h2>
      <ul className="grid gap-2">
        {alert.items.map((client) => (
          <li key={client.id} className="flex flex-wrap items-center justify-between gap-x-3 text-sm">
            <Link href={`/clients?q=${clientCode(client.code)}`} className="min-w-0 hover:underline">
              <span className="font-medium">{client.name}</span> <span className="font-mono text-xs text-muted-foreground">{clientCode(client.code)}</span>
            </Link>
            <span className="tabular">
              {contractEndsLabel(client.daysLeft)} · {formatBusinessDate(client.contractEndsOn)}
            </span>
          </li>
        ))}
        {alert.total > alert.items.length && <li className="text-xs text-muted-foreground">and {alert.total - alert.items.length} more</li>}
      </ul>
    </section>
  );
}
