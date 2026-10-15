"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, canGrantRewards, isOwner } from "@fa/shared";
import { Award } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear, formatMonth } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { useRewards, useWithdrawReward, type Reward } from "./queries";

/**
 * Rewards for one month (T-405, D-055), newest first: a recruiter sees their own, a TL their team's, a Manager their
 * chain's, the Owner everyone's. The Owner may withdraw any, a Manager the ones they gave; the API enforces it.
 */
export function RewardsList({ month, page, onPage, showRecipient, emptyHint }: { month: string; page: number; onPage: (page: number) => void; showRecipient: boolean; emptyHint: string }) {
  const me = useCurrentUser();
  const { data, isPending, error, isFetching } = useRewards({ month, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, onPage);
  const withdraw = useWithdrawReward();
  const [withdrawing, setWithdrawing] = useState<Reward | null>(null);

  if (error) return <LoadError error={error} />;
  if (isPending) {
    return (
      <div className="grid gap-3">
        {[0, 1].map((i) => (
          <Skeleton key={i} className="h-24 rounded-xl" />
        ))}
      </div>
    );
  }
  if (data.items.length === 0) return <EmptyState icon={Award} title={`No rewards for ${formatMonth(month)}`} hint={emptyHint} />;

  const mayWithdraw = (reward: Reward) => canGrantRewards(me.role) && (isOwner(me.role) || reward.grantedBy.id === me.id);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3" aria-busy={isFetching}>
      {data.items.map((reward) => (
        <article key={reward.id} className="grid gap-2 rounded-xl border bg-card p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Award className="size-4 shrink-0 text-warning" aria-hidden />
              <h3 className="min-w-0 text-base font-semibold break-words">{reward.title}</h3>
            </div>
            <div className="flex items-center gap-2">
              <StatusBadge tone="primary">{formatMonth(reward.month)}</StatusBadge>
              {mayWithdraw(reward) && (
                <Button size="sm" variant="outline" onClick={() => setWithdrawing(reward)}>
                  Withdraw
                </Button>
              )}
            </div>
          </div>
          {showRecipient && (
            <p className="text-sm">
              <span className="font-medium">{reward.recipient.name}</span> <span className="text-muted-foreground">· {ROLE_LABEL[reward.recipient.role]}</span>
            </p>
          )}
          {reward.note && <p className="text-sm break-words whitespace-pre-line text-muted-foreground">{reward.note}</p>}
          <p className="text-xs text-muted-foreground">
            Given by {reward.grantedBy.name} · {formatDateTimeWithYear(reward.createdAt)}
          </p>
        </article>
      ))}
      <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={onPage} />
      <ArchiveDialog
        open={withdrawing !== null}
        onOpenChange={(open) => !open && setWithdrawing(null)}
        title="Withdraw this reward?"
        description={withdrawing ? `"${withdrawing.title}" for ${withdrawing.recipient.name} will no longer be shown to anyone.` : ""}
        confirmLabel="Withdraw reward"
        pendingLabel="Withdrawing…"
        pending={withdraw.isPending}
        onConfirm={() => {
          if (!withdrawing) return;
          withdraw.mutate(withdrawing.id, {
            onSuccess: () => {
              toast.success("Reward withdrawn.");
              setWithdrawing(null);
            },
            onError: (e) => {
              toast.error(errorMessage(e));
              setWithdrawing(null);
            },
          });
        }}
      />
    </div>
  );
}
