"use client";

import { useState } from "react";
import {
  BILLING_INTERVALS,
  BILLING_INTERVAL_LABEL,
  isPlatformAdmin,
  ROLE_LABEL,
  SUBSCRIPTION_CHANGE_LABEL,
  SUBSCRIPTION_STATUS_LABEL,
  canAccess,
  findNavItem,
  SUBSCRIPTION_RENEW_WINDOW_DAYS,
  type BillingInterval,
  type SubscriptionStatus,
} from "@fa/shared";
import { Lock } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate, formatDateTimeWithYear, kolkataDay } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { PlatformAgencies } from "./platform-agencies";
import { PlatformPlans } from "./platform-plans";
import {
  useCancelSubscription,
  useChangePlan,
  useRenewSubscription,
  useResumeSubscription,
  useSubscribe,
  useSubscription,
  useSubscriptionChanges,
  useSubscriptionPlans,
  type Subscription,
  type SubscriptionPlan,
} from "./queries";
import { UsageCard } from "./usage-card";

const STATUS_TONE: Record<SubscriptionStatus, Tone> = { TRIALING: "info", ACTIVE: "success", CANCELLED: "neutral", EXPIRED: "danger" };

const day = (iso: string) => formatBusinessDate(kolkataDay(iso));
const priceFor = (plan: SubscriptionPlan, interval: BillingInterval) => (interval === "YEARLY" ? plan.yearlyPaise : plan.monthlyPaise);
const per = (interval: BillingInterval) => (interval === "YEARLY" ? "year" : "month");

type Pending = { kind: "plan"; plan: SubscriptionPlan; interval: BillingInterval } | { kind: "cancel" };

/**
 * The agency's subscription (T-823, F-090, D-680): the current plan and its dates, the plans to choose from, and the
 * history. Owner only. The API decides what each step does (upgrade now, downgrade at renewal, cancel at the period
 * end) and every date and amount shown here is as it sends them.
 */
export function SubscriptionView() {
  const me = useCurrentUser();
  const item = findNavItem("subscription", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}.`} />;
  }
  return <Subscriptions description={item.purpose} />;
}

function Subscriptions({ description }: { description: string }) {
  const { data, error, refetch } = useSubscription();
  const plans = useSubscriptionPlans();
  const platform = isPlatformAdmin(useCurrentUser());
  return (
    <>
      <PageHeader title="Subscription" description={description} />
      {error ? (
        <LoadError error={error} onRetry={refetch} />
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
          {data ? <CurrentPlan subscription={data} plans={plans.data?.items ?? []} /> : <Skeleton className="h-40" />}
          <UsageCard />
          <History />
          {platform && <PlatformAgencies />}
          {platform && <PlatformPlans />}
        </div>
      )}
    </>
  );
}

function periodLine(s: Subscription): string {
  if (s.status === "TRIALING") return `Your free trial ends on ${day(s.currentPeriodEnd)}.`;
  if (s.status === "ACTIVE" && s.cancelAtPeriodEnd) return `Cancelled. You keep access until ${day(s.currentPeriodEnd)}, then it stops.`;
  if (s.status === "ACTIVE") return `Renews on ${day(s.currentPeriodEnd)}${s.nextRenewalPaise !== null ? ` for ${formatPaise(s.nextRenewalPaise)}` : ""}.`;
  if (s.status === "CANCELLED") return `Cancelled. Access ended on ${day(s.currentPeriodEnd)}.`;
  return `The trial ended on ${day(s.currentPeriodEnd)}. Choose a plan to continue.`;
}

function CurrentPlan({ subscription: s, plans }: { subscription: Subscription; plans: SubscriptionPlan[] }) {
  const [interval, setInterval] = useState<BillingInterval>(s.status === "ACTIVE" ? s.interval : "YEARLY");
  const [pending, setPending] = useState<Pending | null>(null);
  const subscribe = useSubscribe();
  const change = useChangePlan();
  const cancel = useCancelSubscription();
  const resume = useResumeSubscription();
  const renew = useRenewSubscription();
  const busy = subscribe.isPending || change.isPending || cancel.isPending || resume.isPending || renew.isPending;
  const fail = (err: unknown) => toast.error(errorMessage(err));

  const confirm = () => {
    if (!pending) return;
    const done = (message: string) => ({
      onSuccess: () => {
        setPending(null);
        toast.success(message);
      },
      onError: fail,
    });
    if (pending.kind === "cancel") return cancel.mutate(undefined, done("Cancellation scheduled."));
    const body = { planCode: pending.plan.code, interval: pending.interval };
    if (s.status === "ACTIVE") return change.mutate(body, done("Plan updated."));
    return subscribe.mutate(body, done("Subscribed."));
  };

  return (
    <>
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="text-xl">
              {s.plan.name} <span className="text-base font-normal text-muted-foreground">· {BILLING_INTERVAL_LABEL[s.interval].toLowerCase()}</span>
            </CardTitle>
            <StatusBadge tone={STATUS_TONE[s.status]}>{SUBSCRIPTION_STATUS_LABEL[s.status]}</StatusBadge>
          </div>
          <CardDescription>{periodLine(s)}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {s.pendingChange && (
            <p className="rounded-md border bg-muted/50 px-3 py-2 text-sm">
              At your next renewal this changes to {s.pendingChange.plan.name}, {BILLING_INTERVAL_LABEL[s.pendingChange.interval].toLowerCase()}.
            </p>
          )}
          {s.status === "ACTIVE" && !s.cancelAtPeriodEnd && !s.canRenew && (
            <p className="text-sm text-muted-foreground">You can renew early in the last {SUBSCRIPTION_RENEW_WINDOW_DAYS} days of the period.</p>
          )}
          <div className="flex flex-wrap gap-2">
            {s.canRenew && (
              <Button
                disabled={busy}
                onClick={() => renew.mutate(undefined, { onSuccess: () => toast.success("Renewed."), onError: fail })}
              >
                Renew now
              </Button>
            )}
            {s.status === "ACTIVE" && s.cancelAtPeriodEnd && (
              <Button
                disabled={busy}
                onClick={() => resume.mutate(undefined, { onSuccess: () => toast.success("Cancellation withdrawn."), onError: fail })}
              >
                Keep my subscription
              </Button>
            )}
            {(s.status === "TRIALING" || (s.status === "ACTIVE" && !s.cancelAtPeriodEnd)) && (
              <Button variant="outline" disabled={busy} onClick={() => setPending({ kind: "cancel" })}>
                {s.status === "TRIALING" ? "End trial" : "Cancel subscription"}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <section aria-labelledby="plans-heading" className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="plans-heading" className="text-xl font-semibold tracking-tight">
            Plans
          </h2>
          <div role="group" aria-label="Billing interval" className="inline-flex rounded-md border p-0.5">
            {BILLING_INTERVALS.map((value) => (
              <Button key={value} size="sm" variant={interval === value ? "default" : "ghost"} aria-pressed={interval === value} onClick={() => setInterval(value)}>
                {BILLING_INTERVAL_LABEL[value]}
              </Button>
            ))}
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {plans.map((plan) => (
            <PlanCard key={plan.id} plan={plan} interval={interval} subscription={s} busy={busy} onChoose={() => setPending({ kind: "plan", plan, interval })} />
          ))}
        </div>
      </section>

      <Dialog open={pending !== null} onOpenChange={(open) => !open && setPending(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{pending?.kind === "cancel" ? (s.status === "TRIALING" ? "End your trial?" : "Cancel your subscription?") : "Confirm your plan"}</DialogTitle>
            <DialogDescription>{pending ? confirmText(pending, s) : ""}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPending(null)}>
              Back
            </Button>
            <Button type="button" variant={pending?.kind === "cancel" ? "destructive" : "default"} disabled={busy} onClick={confirm}>
              {busy ? "Saving…" : pending?.kind === "cancel" ? "Yes, cancel" : "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function confirmText(pending: Pending, s: Subscription): string {
  if (pending.kind === "cancel") {
    return s.status === "TRIALING"
      ? "Your trial ends now and your agency loses access to the plan."
      : `You keep access until ${day(s.currentPeriodEnd)}. After that the subscription stops. You can change your mind until then.`;
  }
  const price = `${formatPaise(priceFor(pending.plan, pending.interval))} per ${per(pending.interval)}`;
  if (s.status !== "ACTIVE") return `${pending.plan.name}, ${BILLING_INTERVAL_LABEL[pending.interval].toLowerCase()}, ${price}. It starts today.`;
  if (pending.plan.sortOrder > s.plan.sortOrder) {
    return `Move to ${pending.plan.name}, ${BILLING_INTERVAL_LABEL[pending.interval].toLowerCase()}, ${price}. It starts today and a new billing period begins.`;
  }
  return `Move to ${pending.plan.name}, ${BILLING_INTERVAL_LABEL[pending.interval].toLowerCase()}, ${price}. You keep your current plan until ${day(s.currentPeriodEnd)}, then this applies.`;
}

function PlanCard({
  plan,
  interval,
  subscription: s,
  busy,
  onChoose,
}: {
  plan: SubscriptionPlan;
  interval: BillingInterval;
  subscription: Subscription;
  busy: boolean;
  onChoose: () => void;
}) {
  const active = s.status === "ACTIVE";
  const current = active && s.plan.id === plan.id && s.interval === interval;
  const keep = current && s.pendingChange !== null;
  const label = !active ? "Subscribe" : current ? (keep ? "Keep this plan" : "Current plan") : plan.sortOrder > s.plan.sortOrder ? "Upgrade" : "Switch at renewal";
  return (
    <Card className={current ? "border-primary" : undefined}>
      <CardHeader>
        <CardTitle>{plan.name}</CardTitle>
        <CardDescription>{plan.description}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <p>
          <span className="tabular text-2xl font-semibold">{formatPaise(priceFor(plan, interval))}</span>
          <span className="text-sm text-muted-foreground"> per {per(interval)}</span>
        </p>
        <Button variant={current && !keep ? "outline" : "default"} disabled={busy || (current && !keep)} onClick={onChoose}>
          {label}
        </Button>
      </CardContent>
    </Card>
  );
}

function History() {
  const [page, setPage] = useState(1);
  const { data, error, refetch } = useSubscriptionChanges(page);
  useClampPage(data, setPage);
  return (
    <section aria-labelledby="history-heading" className="grid gap-3">
      <h2 id="history-heading" className="text-xl font-semibold tracking-tight">
        History
      </h2>
      {error ? (
        <LoadError error={error} compact onRetry={refetch} />
      ) : !data ? (
        <Skeleton className="h-24" />
      ) : data.total === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing has changed yet.</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((row) => (
              <li key={row.id} className="rounded-md border px-3 py-2 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-medium">{SUBSCRIPTION_CHANGE_LABEL[row.action]}</span>
                  <span className="text-xs text-muted-foreground">
                    {formatDateTimeWithYear(row.createdAt)} · {row.changedByName ?? "Automatic"}
                  </span>
                </div>
                {row.detail && <p className="text-muted-foreground">{row.detail}</p>}
              </li>
            ))}
          </ul>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </>
      )}
    </section>
  );
}
