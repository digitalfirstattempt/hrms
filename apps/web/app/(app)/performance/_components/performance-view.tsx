"use client";

import { ROLE_LABEL, canAccess, findNavItem, isMonth, isRecruiter } from "@fa/shared";
import { Award, Lock } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { currentMonthInIndia } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useCurrentUser } from "@/lib/session";
import { useCan } from "@/lib/permissions";
import { useTeamLeadsRanked } from "./queries";
import { Leaderboard } from "./leaderboard";
import { MonthSwitch } from "@/components/patterns/month-switch";
import { MyPerformance } from "./my-performance";
import { RewardSheet } from "./reward-sheet";
import { RewardsList } from "./rewards-list";
import { TeamsList } from "./teams-list";

const TABS = [
  { value: "leaderboard", label: "Leaderboard" },
  { value: "teams", label: "Teams" },
  { value: "rewards", label: "Rewards" },
] as const;

/** URL state: `month` (this month when absent), `page`, `q`, `sort`. An empty value removes the key. */
function useViewParams() {
  const { searchParams, get, page, setParams } = useListParams();
  const thisMonth = currentMonthInIndia();
  const month = get("month");
  return {
    month: isMonth(month) ? month : thisMonth,
    thisMonth,
    page,
    q: get("q"),
    sort: get("sort") === "score" ? ("score" as const) : ("joinings" as const),
    searchParams,
    setParams,
  };
}

/**
 * Performance (T-405, D-055): monthly targets, the leaderboard and manual rewards. A recruiter sees their own month, rank
 * and rewards; an Owner, Manager or Team Lead sees the leaderboard of their people and sets targets; the Owner and
 * Managers also give rewards. The role checks here only pick the view; the API decides who sees and does what.
 */
export function PerformanceView() {
  const me = useCurrentUser();
  const item = findNavItem("performance", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return isRecruiter(me.role) ? <MyView title={item.title} /> : <TeamView title={item.title} purpose={item.purpose} />;
}

function MyView({ title }: { title: string }) {
  const { month, thisMonth, page, setParams } = useViewParams();
  const seesRewards = useCan("rewards", "view");
  const onMonth = (value: string) => setParams({ month: value === thisMonth ? null : value, page: null });
  return (
    <>
      <PageHeader title={title} description="Your month against your targets, your rank in your team and the rewards you have earned." />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
        <MonthSwitch month={month} onChange={onMonth} />
        <MyPerformance month={month} role="RECRUITER" />
        {seesRewards && (
          <section aria-label="Your rewards" className="grid grid-cols-[minmax(0,1fr)] gap-3">
            <h2 className="text-base font-semibold">Your rewards</h2>
            <RewardsList
              month={month}
              page={page}
              onPage={(value) => setParams({ page: value > 1 ? String(value) : null })}
              showRecipient={false}
              emptyHint="Rewards and badges your managers give you show up here."
            />
          </section>
        )}
      </div>
    </>
  );
}

function TeamView({ title, purpose }: { title: string; purpose: string }) {
  const me = useCurrentUser();
  const { month, thisMonth, page, q, sort, setParams, searchParams } = useViewParams();
  const [giving, setGiving] = useState(false);
  const seesTeam = useCan("performance", "view");
  const teamLeadsRanked = useTeamLeadsRanked(seesTeam);
  // The Owner and Managers rank team leads in their own list; a team lead sees their own month (T-431, D-074).
  const isTl = me.role === "TL";
  const group = !isTl && teamLeadsRanked && searchParams.get("group") === "tl" ? "TL" : "RECRUITER";
  const mayGrant = useCan("rewards", "create");
  const seesRewards = useCan("rewards", "view");
  const tabs = TABS.filter((t) => (t.value === "rewards" ? seesRewards : seesTeam));
  // A tab the person may not open falls back to the first one they may; undefined when none is left.
  const tab = (tabs.find((t) => t.value === searchParams.get("tab")) ?? tabs[0])?.value;
  const onMonth = (value: string) => setParams({ month: value === thisMonth ? null : value, page: null });

  return (
    <>
      <PageHeader
        title={title}
        description={purpose}
        actions={
          mayGrant ? (
            <Button onClick={() => setGiving(true)}>
              <Award /> Give reward
            </Button>
          ) : undefined
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {isTl && teamLeadsRanked && (
          <section aria-label="Your performance" className="grid grid-cols-[minmax(0,1fr)] gap-3">
            <h2 className="text-base font-semibold">Your performance</h2>
            <MyPerformance month={month} role="TL" />
          </section>
        )}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          {tab && (
            <Tabs value={tab} onValueChange={(value) => setParams({ tab: value === "leaderboard" ? null : value, page: null, q: null, sort: null })}>
              <TabsList>
                {tabs.map((t) => (
                  <TabsTrigger key={t.value} value={t.value}>
                    {t.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          )}
          <MonthSwitch month={month} onChange={onMonth} />
        </div>
        {tab === "leaderboard" && !isTl && teamLeadsRanked && (
          <Tabs value={group} onValueChange={(value) => setParams({ group: value === "TL" ? "tl" : null, page: null, q: null })}>
            <TabsList>
              <TabsTrigger value="RECRUITER">Recruiters</TabsTrigger>
              <TabsTrigger value="TL">Team leads</TabsTrigger>
            </TabsList>
          </Tabs>
        )}
        {tab === "leaderboard" ? (
          <Leaderboard
            key={group}
            role={group}
            month={month}
            q={q}
            page={page}
            sort={sort}
            onSort={(value) => setParams({ sort: value === "score" ? "score" : null, page: null })}
            onSearch={(value) => setParams({ q: value || null, page: null })}
            onPage={(value) => setParams({ page: value > 1 ? String(value) : null })}
          />
        ) : tab === "teams" ? (
          <TeamsList month={month} page={page} onPage={(value) => setParams({ page: value > 1 ? String(value) : null })} />
        ) : tab === "rewards" ? (
          <RewardsList
            month={month}
            page={page}
            onPage={(value) => setParams({ page: value > 1 ? String(value) : null })}
            showRecipient
            emptyHint={mayGrant ? "Give a reward or badge to recognise someone's month." : "Rewards for your team show up here."}
          />
        ) : (
          <EmptyState icon={Lock} title="No access" hint="You can't open your team's performance or rewards. Ask your manager if you need them." />
        )}
      </div>
      {mayGrant && <RewardSheet open={giving} month={month} onOpenChange={setGiving} />}
    </>
  );
}
