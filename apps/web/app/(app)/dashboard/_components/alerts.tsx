"use client";

import { AlertTriangle, BellRing, ChevronRight } from "lucide-react";
import Link from "next/link";
import { DashboardCard } from "./dashboard-card";
import { useDashboard } from "./queries";

/**
 * Alerts and to-dos (T-779, F-011): what waits for the signed-in person, as clickable counts. The API sends
 * only the alerts the role can act on and whose page it can open (`alertsForRole`), counted inside the data
 * scope, so this renders the list as it comes and a new kind needs no change here. Alerts at 0 are left out;
 * when none is left the panel says so. A kind that lists its newest few things (open client escalations) sends
 * `items`, shown under its count, each opening its page. Nothing shows while loading, on an error, or for a role with no alerts.
 * Each alert is a Figma alert row: a tinted row with an icon chip, the label, the count and a chevron.
 */
export function DashboardAlerts() {
  const { data } = useDashboard();
  if (!data || data.alerts.length === 0) return null;
  const waiting = data.alerts.filter((alert) => alert.count > 0);
  return (
    <DashboardCard id="dashboard-alerts" title="Alerts & notifications" icon={AlertTriangle}>
      {waiting.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <BellRing className="size-4" aria-hidden="true" /> Nothing is waiting for you.
        </p>
      ) : (
        <ul className="grid gap-2">
          {waiting.map((alert) => (
            <li key={alert.kind} className="grid content-start gap-1">
              <Link
                href={alert.href}
                className="group flex items-center gap-3 rounded-lg bg-warning-soft/60 px-3 py-2.5 text-sm hover:bg-warning-soft focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-card text-warning">
                  <BellRing className="size-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1 font-medium">{alert.label}</span>
                <span className="tabular rounded-full bg-card px-2 py-0.5 text-xs font-semibold text-warning">{alert.count}</span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden="true" />
              </Link>
              {alert.items && alert.items.length > 0 && (
                <ul className="grid gap-1 pl-11">
                  {alert.items.map((item) => (
                    <li key={item.id}>
                      <Link
                        href={item.href}
                        className="grid gap-0.5 rounded-md px-2 py-1 text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <span className="truncate font-medium">{item.label}</span>
                        <span className="line-clamp-2 break-words text-muted-foreground">{item.detail}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </DashboardCard>
  );
}
