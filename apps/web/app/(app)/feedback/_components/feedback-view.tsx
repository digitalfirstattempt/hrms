"use client";

import { DEFAULT_PAGE_SIZE, FEEDBACK_STATUSES, ROLE_LABEL, canAccess, findNavItem, isRecruiter, type FeedbackStatus } from "@fa/shared";
import { Lock, MessageSquareText, Search, Send } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage } from "@/lib/api/errors";
import { todayInIndia } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { FeedbackCard } from "./feedback-card";
import { useFeedback, type Feedback, type FeedbackListParams } from "./queries";
import { ReviewFeedbackSheet } from "./review-feedback-sheet";
import { SendFeedbackSheet } from "./send-feedback-sheet";

/**
 * Daily feedback (T-404, T-412). A recruiter sends one update a day and sees the replies; a TL reviews their team's,
 * a Manager the chain below them, the Owner everyone's.
 * The role checks here only pick the view; the API decides who sees and does what (`dailyFeedbackScope`).
 */
export function FeedbackView() {
  const me = useCurrentUser();
  const item = findNavItem("feedback", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return isRecruiter(me.role) ? <MyFeedback title={item.title} /> : <TeamFeedback title={item.title} />;
}

/** URL list state: page, search and review tab. An empty value removes the key. */
function useListParams() {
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
  return {
    page: Math.max(1, Number(searchParams.get("page")) || 1),
    q: searchParams.get("q") ?? "",
    status: FEEDBACK_STATUSES.find((s) => s === searchParams.get("status")),
    setParams,
  };
}

function MyFeedback({ title }: { title: string }) {
  const { page, setParams } = useListParams();
  const [sending, setSending] = useState(false);
  const latest = useFeedback({ page: 1, pageSize: 1 });
  const sentToday = latest.data?.items[0]?.date === todayInIndia();

  return (
    <>
      <PageHeader
        title={title}
        description="Send your end-of-day update. Your team lead or manager reviews it and may reply."
        actions={
          <Button onClick={() => setSending(true)} disabled={latest.isPending || sentToday}>
            <Send /> {sentToday ? "Sent for today" : "Send today's feedback"}
          </Button>
        }
      />
      <FeedbackList
        params={{ page, pageSize: DEFAULT_PAGE_SIZE }}
        showAuthor={false}
        onPage={(value) => setParams({ page: value > 1 ? String(value) : null })}
        empty={{ title: "No feedback sent yet", hint: "At the end of your day, send a short update on calls, CVs and interviews." }}
      />
      <SendFeedbackSheet open={sending} onOpenChange={setSending} />
    </>
  );
}

function TeamFeedback({ title }: { title: string }) {
  const { page, q, status = "PENDING", setParams } = useListParams();
  const [reviewing, setReviewing] = useState<Feedback | null>(null);

  const onSearch = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setParams({ q: String(new FormData(event.currentTarget).get("q") ?? "").trim(), page: null });
  };

  return (
    <>
      <PageHeader title={title} description="End-of-day updates from the recruiters below you. Review each one and reply if needed." />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs value={status} onValueChange={(v) => setParams({ status: v === "PENDING" ? null : v, page: null })}>
          <TabsList>
            <TabsTrigger value="PENDING">To review</TabsTrigger>
            <TabsTrigger value="REVIEWED">Reviewed</TabsTrigger>
          </TabsList>
        </Tabs>
        <form role="search" onSubmit={onSearch} className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input key={q} name="q" defaultValue={q} placeholder="Search name or update" aria-label="Search feedback" className="pl-8" />
        </form>
      </div>
      <FeedbackList
        params={{ page, pageSize: DEFAULT_PAGE_SIZE, status, q: q || undefined }}
        showAuthor
        onPage={(value) => setParams({ page: value > 1 ? String(value) : null })}
        action={(feedback) =>
          feedback.reviewedAt === null && (
            <Button size="sm" onClick={() => setReviewing(feedback)}>
              Review
            </Button>
          )
        }
        empty={emptyTeamState(status, q)}
      />
      <ReviewFeedbackSheet feedback={reviewing} onOpenChange={(open) => !open && setReviewing(null)} />
    </>
  );
}

function emptyTeamState(status: FeedbackStatus, q: string) {
  if (q) return { title: "No feedback matches your search", hint: "Try a different name or word." };
  return status === "PENDING"
    ? { title: "Nothing to review", hint: "When recruiters below you send their end-of-day update, it shows up here." }
    : { title: "No reviewed feedback yet", hint: "Feedback you review moves here." };
}

function FeedbackList({
  params,
  showAuthor,
  onPage,
  action,
  empty,
}: {
  params: FeedbackListParams;
  showAuthor: boolean;
  onPage: (page: number) => void;
  action?: (feedback: Feedback) => React.ReactNode;
  empty: { title: string; hint: string };
}) {
  const { data, isPending, error, isFetching } = useFeedback(params);

  if (error) {
    return (
      <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
        {errorMessage(error)}
      </p>
    );
  }
  if (isPending) {
    return (
      <div className="grid gap-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-28 rounded-xl" />
        ))}
      </div>
    );
  }
  if (data.items.length === 0) return <EmptyState icon={MessageSquareText} title={empty.title} hint={empty.hint} />;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3" aria-busy={isFetching}>
      {data.items.map((feedback) => (
        <FeedbackCard key={feedback.id} feedback={feedback} showAuthor={showAuthor} action={action?.(feedback)} />
      ))}
      <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={onPage} />
    </div>
  );
}
