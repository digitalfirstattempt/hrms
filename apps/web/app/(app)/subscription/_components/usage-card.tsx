"use client";

import { LIMIT_KIND_LABEL, limitNoticeLevel, limitNoticeMessage, type LimitKind } from "@fa/shared";
import { LoadError } from "@/components/patterns/load-error";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { formatStorage } from "@/lib/file-size";
import { useSubscriptionUsage, type SubscriptionUsage } from "./queries";

type Row = { kind: LimitKind; used: number; limit: number | null };

function rowsOf({ usage, limits }: SubscriptionUsage): Row[] {
  return [
    { kind: "SEATS", used: usage.seats, limit: limits.seats },
    { kind: "BRANCHES", used: usage.branches, limit: limits.branches },
    { kind: "STORAGE_BYTES", used: usage.storageBytes, limit: limits.storageBytes },
    { kind: "AI_CALLS", used: usage.aiCalls, limit: limits.aiCalls },
    { kind: "API_CALLS", used: usage.apiCalls, limit: limits.apiCalls },
  ];
}

/** The limits at 80 percent or more, one sentence each (T-1574, D-814); the bell tells the Owner once a month, this stays while it is true. */
function noticesOf(data: SubscriptionUsage) {
  return rowsOf(data).flatMap(({ kind, used, limit }) => {
    const level = limitNoticeLevel(used, limit);
    return level === null || limit === null ? [] : [{ kind, level, text: limitNoticeMessage(kind, level, used, limit) }];
  });
}

const amount = (kind: LimitKind, value: number) => (kind === "STORAGE_BYTES" ? formatStorage(value) : value.toLocaleString("en-IN"));

/**
 * Usage against the plan's limits (T-824, F-091, D-730). Every figure is as the API sends it; a limit of null is "no
 * limit". The bar is only a picture of used over limit.
 */
export function UsageCard() {
  const { data, error, refetch } = useSubscriptionUsage();
  if (error) return <LoadError error={error} onRetry={refetch} />;
  if (!data) return <Skeleton className="h-40" />;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Usage</CardTitle>
        <CardDescription>What your plan allows and what you have used. AI and API calls count this month.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        {noticesOf(data).length > 0 && (
          <div className="grid gap-2 sm:col-span-2" role="status">
            {noticesOf(data).map(({ kind, level, text }) => (
              <p
                key={kind}
                className={
                  level === 100
                    ? "rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                    : "rounded-md border border-border bg-muted px-3 py-2 text-sm"
                }
              >
                {text}
              </p>
            ))}
          </div>
        )}
        {rowsOf(data).map(({ kind, used, limit }) => {
          const percent = limit === null ? 0 : limit === 0 ? 100 : Math.min(100, Math.round((used / limit) * 100));
          const full = limit !== null && used >= limit;
          return (
            <div key={kind} className="grid gap-1.5">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="font-medium">{LIMIT_KIND_LABEL[kind]}</span>
                <span className="tabular text-muted-foreground">
                  {amount(kind, used)} of {limit === null ? "no limit" : amount(kind, limit)}
                </span>
              </div>
              {limit !== null && (
                <div
                  role="progressbar"
                  aria-label={LIMIT_KIND_LABEL[kind]}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={percent}
                  className="h-2 overflow-hidden rounded-full bg-muted"
                >
                  <div className={full ? "h-full bg-destructive" : "h-full bg-primary"} style={{ width: `${percent}%` }} />
                </div>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
