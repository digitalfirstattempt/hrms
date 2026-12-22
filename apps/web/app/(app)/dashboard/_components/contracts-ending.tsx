"use client";

import { CalendarClock } from "lucide-react";
import Link from "next/link";
import { clientCode } from "@/lib/codes";
import { contractEndsLabel } from "@/lib/contract-expiry";
import { formatBusinessDate } from "@/lib/datetime";
import { DashboardCard } from "./dashboard-card";
import { useDashboard } from "./queries";

/**
 * Alert for client contracts to renew (T-773, D-113; the window is the Owner's `clients.contractAlertDays`, 7 by default): the
 * soonest rows of the Renewals page, with its total (T-2507). The API sends `contractsEnding` to the Owner and Managers only; nothing shows for other roles, while loading, or when no contract is ending.
 */
export function ContractsEnding() {
  const { data } = useDashboard();
  const alert = data?.contractsEnding;
  if (!alert || alert.total === 0) return null;
  return (
    <DashboardCard
      id="contracts-ending"
      icon={CalendarClock}
      title={`${alert.total === 1 ? "1 client contract" : `${alert.total} client contracts`} to renew within ${alert.withinDays} days`}
      className="border-warning/30"
    >
      <ul className="grid gap-2">
        {alert.items.map((client) => (
          <li key={client.agreement?.id ?? client.id}>
            <Link
              href={`/clients/renewals?q=${encodeURIComponent(client.name)}`}
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 rounded-lg bg-warning-soft/60 px-3 py-2 text-sm hover:bg-warning-soft focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="min-w-0">
                <span className="font-medium">{client.name}</span> <span className="font-mono text-xs text-muted-foreground">{clientCode(client.code)}</span>
              </span>
              <span className="tabular text-xs text-muted-foreground">
                {contractEndsLabel(client.daysLeft, client.agreement ? "AGREEMENT" : "CLIENT")} · {formatBusinessDate(client.contractEndsOn)}
              </span>
            </Link>
          </li>
        ))}
        {alert.total > alert.items.length && (
          <li>
            <Link href="/clients/renewals" className="text-xs text-muted-foreground hover:underline">
              and {alert.total - alert.items.length} more
            </Link>
          </li>
        )}
      </ul>
    </DashboardCard>
  );
}
