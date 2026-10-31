"use client";

import { ROLE_LABEL, canAccess, findNavItem, isMonth } from "@fa/shared";
import { Lock } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { MonthSwitch } from "@/components/patterns/month-switch";
import { PageHeader } from "@/components/patterns/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { currentMonthInIndia } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useCurrentUser } from "@/lib/session";
import { ActivityHeatmap } from "./activity-heatmap";
import { DailyLog } from "./daily-log";
import { Funnel } from "./funnel";
import { useMyOverview } from "./queries";
import { Strengths } from "./strengths";

/**
 * My performance (T-782, F-068, D-118): the signed-in person's own month, whatever their role: submissions and joinings
 * (the leaderboard's numbers), a funnel by stage, a day-by-day activity heatmap and strengths and weak areas against the
 * team. A Team Lead or Manager sees their own work here, not their team's. The API knows who is asking and the role
 * check here only picks the view; the month is the one URL state (`?month`, this month when absent).
 */
export function MyPerformanceView() {
  const me = useCurrentUser();
  const item = findNavItem("my-performance", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <Body title={item.title} purpose={item.purpose} />;
}

function Body({ title, purpose }: { title: string; purpose: string }) {
  const { get, setParams } = useListParams();
  const thisMonth = currentMonthInIndia();
  const param = get("month");
  const month = isMonth(param) ? param : thisMonth;
  const { data, isPending, error } = useMyOverview(month);

  return (
    <>
      <PageHeader title={title} description={purpose} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
        <MonthSwitch month={month} onChange={(value) => setParams({ month: value === thisMonth ? null : value })} />
        <Section title="Calls and activity" hint="Your own counts for each day, typed in by you. The month's totals are summed from the days you log.">
          <DailyLog month={month} />
        </Section>
        {error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <div className="grid gap-3">
            <div className="grid gap-3 sm:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-24 rounded-xl" />
              ))}
            </div>
            <Skeleton className="h-64 rounded-xl" />
          </div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <Tile label="Submissions" value={data.submissions} hint="Candidates you put forward this month." />
              <Tile label="Joinings" value={data.joinings} hint="Your candidates who joined this month." />
              <Tile label="Stage moves" value={data.activity.total} hint="Moves you wrote in the pipeline this month." />
            </div>
            <Section title="Your funnel" hint="Of the candidates you put forward this month, how far they got.">
              <Funnel data={data} />
            </Section>
            <Section title="Your activity" hint="One square a day.">
              <ActivityHeatmap activity={data.activity} />
            </Section>
            <Section title="Strengths and weak areas" hint="Your stage conversion against your team's.">
              <Strengths data={data} />
            </Section>
          </>
        )}
      </div>
    </>
  );
}

function Tile({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <Card className="gap-0 py-0">
      <CardContent className="grid gap-1 p-4">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className="tabular text-2xl font-semibold tracking-tight">{value}</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </CardContent>
    </Card>
  );
}

function Section({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div>
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
      {children}
    </section>
  );
}
