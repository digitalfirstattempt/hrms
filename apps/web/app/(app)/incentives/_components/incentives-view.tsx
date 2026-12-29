"use client";

import { ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { Lock, Plus, RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage } from "@/lib/api/errors";
import { useListParams } from "@/lib/list-params";
import { useCurrentUser } from "@/lib/session";
import { useCan } from "@/lib/permissions";
import { IncentivesTab } from "./incentives-tab";
import { useRefreshSweep } from "./queries";
import { RulesTab } from "./rules-tab";

/**
 * Incentives (T-783, F-071, D-119): rules, what people have earned under them, approval and payout. Everyone reads their
 * own part (a Recruiter their own, a Team Lead their team, a Manager their chain, the Owner all, Accounts what is approved
 * or paid); the Owner and Managers also have the Rules tab and approve; the Owner and Accounts pay by hand. The role
 * checks here only pick what to show; the API decides. Tab, search, status and page live in the URL.
 */
export function IncentivesView() {
  const me = useCurrentUser();
  const item = findNavItem("incentives", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <IncentivesBody title={item.title} purpose={item.purpose} />;
}

function IncentivesBody({ title, purpose }: { title: string; purpose: string }) {
  const me = useCurrentUser();
  const { searchParams, setParams } = useListParams();
  const canRules = useCan("incentive_rules", "view");
  const canAddRule = useCan("incentive_rules", "create");
  const canSweep = useCan("incentives", "edit");
  const tab = canRules && searchParams.get("tab") === "rules" ? "rules" : "incentives";
  const [adding, setAdding] = useState(false);
  const sweep = useRefreshSweep();

  const onRefresh = () =>
    sweep.mutate(undefined, {
      onSuccess: ({ raised, noFee }) => {
        const found = raised === 0 ? "Nothing new has matured." : `${raised} new ${raised === 1 ? "incentive" : "incentives"} raised.`;
        const missing = noFee > 0 ? ` ${noFee} ${noFee === 1 ? "joining has" : "joinings have"} no fee to work a percent from.` : "";
        toast.success(found + missing);
      },
      onError: (e) => toast.error(errorMessage(e)),
    });

  return (
    <>
      <PageHeader
        title={title}
        description={purpose}
        actions={
          <>
            {canSweep && tab === "incentives" && (
              <Button variant="outline" onClick={onRefresh} disabled={sweep.isPending}>
                <RefreshCw className={sweep.isPending ? "animate-spin" : undefined} /> Check for new
              </Button>
            )}
            {canAddRule && tab === "rules" && (
              <Button onClick={() => setAdding(true)}>
                <Plus /> Add rule
              </Button>
            )}
          </>
        }
      />
      {canRules && (
        <Tabs value={tab} onValueChange={(v) => setParams({ tab: v === "rules" ? v : null, page: null, q: null, status: null })} className="mb-4">
          <TabsList>
            <TabsTrigger value="incentives">Incentives</TabsTrigger>
            <TabsTrigger value="rules">Rules</TabsTrigger>
          </TabsList>
        </Tabs>
      )}
      {tab === "rules" ? <RulesTab adding={adding} onAddingChange={setAdding} setParams={setParams} /> : <IncentivesTab role={me.role} setParams={setParams} />}
    </>
  );
}
