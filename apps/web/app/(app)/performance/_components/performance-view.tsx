"use client";

import { ROLE_LABEL, canAccess, canGrantRewards, findNavItem, isMonth, isRecruiter } from "@fa/shared";
import { Award, Lock } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { currentMonthInIndia } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { Leaderboard } from "./leaderboard";
import { MonthSwitch } from "./month-switch";
import { MyPerformance } from "./my-performance";
import { RewardSheet } from "./reward-sheet";
import { RewardsList } from "./rewards-list";

const TABS = ["leaderboard", "rewards"] as const;

/** URL state: `month` (this month when absent), `tab`, `page`, `q`. An empty value removes the key. */
function useViewParams() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const setParams = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };
  const thisMonth = currentMonthInIndia();
  const month = searchParams.get("month") ?? "";
  return {
    month: isMonth(month) ? month : thisMonth,
    thisMonth,
    tab: TABS.find((t) => t === searchParams.get("tab")) ?? "leaderboard",
    page: Math.max(1, Number(searchParams.get("page")) || 1),
    q: searchParams.get("q") ?? "",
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
  const onMonth = (value: string) => setParams({ month: value === thisMonth ? null : value, page: null });
  return (
    <>
      <PageHeader title={title} description="Your month against your targets, your rank in your team and the rewards you have earned." />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
        <MonthSwitch month={month} onChange={onMonth} />
        <MyPerformance month={month} />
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
      </div>
    </>
  );
}

function TeamView({ title, purpose }: { title: string; purpose: string }) {
  const me = useCurrentUser();
  const { month, thisMonth, tab, page, q, setParams } = useViewParams();
  const [giving, setGiving] = useState(false);
  const mayGrant = canGrantRewards(me.role);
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
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Tabs value={tab} onValueChange={(value) => setParams({ tab: value === "leaderboard" ? null : value, page: null, q: null })}>
            <TabsList>
              <TabsTrigger value="leaderboard">Leaderboard</TabsTrigger>
              <TabsTrigger value="rewards">Rewards</TabsTrigger>
            </TabsList>
          </Tabs>
          <MonthSwitch month={month} onChange={onMonth} />
        </div>
        {tab === "leaderboard" ? (
          <Leaderboard
            month={month}
            q={q}
            page={page}
            onSearch={(value) => setParams({ q: value || null, page: null })}
            onPage={(value) => setParams({ page: value > 1 ? String(value) : null })}
          />
        ) : (
          <RewardsList
            month={month}
            page={page}
            onPage={(value) => setParams({ page: value > 1 ? String(value) : null })}
            showRecipient
            emptyHint={mayGrant ? "Give a reward or badge to recognise someone's month." : "Rewards for your team show up here."}
          />
        )}
      </div>
      {mayGrant && <RewardSheet open={giving} month={month} onOpenChange={setGiving} />}
    </>
  );
}
