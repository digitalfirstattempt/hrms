"use client";

import { canUseAssistant } from "@fa/shared";
import { Sparkles } from "lucide-react";
import Link from "next/link";
import { ErrorNote } from "@/components/patterns/error-note";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatTime } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { useAssistantStatus, useSuggestions } from "@/lib/assistant";
import { DashboardCard } from "./dashboard-card";

/**
 * "Focus today" (T-810, F-076): up to five short items the AI wrote from the signed-in person's own counts (stale
 * submissions, interviews today, overdue follow-ups, open jobs with no candidate). The API writes them once a day;
 * the model sees counts and codes, never a name. Owner, Manager and Team Lead only. Without an AI key it says so and
 * the rest of the dashboard is untouched; a failure shows here, once, with a retry.
 */
export function AiSuggestions() {
  const me = useCurrentUser();
  if (!canUseAssistant(me.role)) return null;
  return <SuggestionsCard />;
}

function SuggestionsCard() {
  const status = useAssistantStatus();
  const enabled = status.data?.enabled === true;
  const suggestions = useSuggestions(enabled);
  const { data, error, isFetching } = suggestions;

  return (
    <DashboardCard
      id="ai-suggestions-heading"
      icon={Sparkles}
      title="First Attempt AI"
      aside={<span className="rounded-full bg-primary-soft px-2 py-0.5 text-xs font-medium text-primary">Beta</span>}
    >
      <p className="mb-3 text-sm text-muted-foreground">Focus today: your suggestions from today&rsquo;s counts.</p>
      {status.error ? (
        <ErrorNote>{errorMessage(status.error)}</ErrorNote>
      ) : !status.data ? (
        <Skeleton className="h-16" />
      ) : !enabled ? (
        <p className="text-sm text-muted-foreground">AI suggestions are not set up yet. Ask the Owner to add the AI key. The rest of the dashboard works without it.</p>
      ) : error ? (
        <div className="grid gap-2">
          <ErrorNote>{errorMessage(error)}</ErrorNote>
          <div>
            <Button variant="outline" size="sm" disabled={isFetching} onClick={() => void suggestions.refetch()}>
              {isFetching ? "Trying…" : "Try again"}
            </Button>
          </div>
        </div>
      ) : !data ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing needs your attention today.</p>
      ) : (
        <>
          <ul className="grid gap-1.5 text-sm">
            {data.items.map((item) => (
              <li key={item} className="flex gap-2">
                <Sparkles aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
                <span className="min-w-0">{item}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">Written by AI from your own counts at {formatTime(data.generatedAt)}. Check before you act.</p>
        </>
      )}
      {enabled && (
        <Button asChild className="mt-4 w-full">
          <Link href="/ai">
            <Sparkles /> Ask First Attempt AI
          </Link>
        </Button>
      )}
    </DashboardCard>
  );
}
