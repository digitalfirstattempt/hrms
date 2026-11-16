"use client";

import { MAX_ASSISTANT_MESSAGE, MAX_ASSISTANT_MESSAGES, ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { Loader2, Lock, Send, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { ErrorNote } from "@/components/patterns/error-note";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { SUGGESTIONS, lookupSummary } from "./format";
import { useAssistantStatus } from "@/lib/assistant";
import { useAskAssistant, type AssistantMessage } from "./queries";

type Turn = AssistantMessage & { lookups?: string[] };

/**
 * AI assistant (T-603, D-094): ask questions about your own data and match candidates to jobs. The
 * API runs every lookup with the signed-in user's data scope, so an answer only ever holds what that
 * person may see. The conversation lives in this component only; reload or "New chat" clears it.
 */
export function AssistantView() {
  const me = useCurrentUser();
  const item = findNavItem("ai", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <AssistantBody title={item.title} purpose={item.purpose} />;
}

/** Rendered only for roles that may open the module, so a refused role never calls the API. */
function AssistantBody({ title, purpose }: { title: string; purpose: string }) {
  const status = useAssistantStatus();
  const ask = useAskAssistant();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [turns, ask.isPending]);

  const full = turns.length + 1 > MAX_ASSISTANT_MESSAGES;

  function send(question: string) {
    const trimmed = question.trim();
    if (!trimmed || ask.isPending || full) return;
    const next: Turn[] = [...turns, { role: "user", text: trimmed }];
    setTurns(next);
    setText("");
    ask.mutate(
      next.map(({ role, text: t }) => ({ role, text: t })),
      {
        onSuccess: (reply) => setTurns([...next, { role: "assistant", text: reply.answer, lookups: reply.lookups }]),
        // The question goes back into the box, so a failed answer costs nothing to retry.
        onError: () => {
          setTurns(turns);
          setText(trimmed);
        },
      },
    );
  }

  const header = (
    <PageHeader
      title={title}
      description={purpose}
      actions={
        turns.length > 0 ? (
          // Not while a question runs: its answer would put the cleared conversation back.
          <Button
            variant="outline"
            disabled={ask.isPending}
            onClick={() => {
              setTurns([]);
              ask.reset();
            }}
          >
            New chat
          </Button>
        ) : undefined
      }
    />
  );

  if (status.isPending) {
    return (
      <>
        {header}
        <Skeleton className="h-64" />
      </>
    );
  }
  if (status.error) {
    return (
      <>
        {header}
        <LoadError error={status.error} onRetry={() => status.refetch()} />
      </>
    );
  }
  if (status.data.aiOff) {
    return (
      <>
        {header}
        <EmptyState icon={Sparkles} title="AI is off for your agency" hint="The Owner can turn it on in Settings. Until then nothing you type here is sent anywhere." />
      </>
    );
  }
  if (!status.data.enabled) {
    return (
      <>
        {header}
        <EmptyState
          icon={Sparkles}
          title="The AI assistant is not set up yet"
          hint="It needs an Anthropic API key on the server. Ask the Owner to add it. Until then nothing you type here is sent anywhere."
        />
      </>
    );
  }

  return (
    <>
      {header}
      <div className="flex flex-col rounded-xl border bg-card">
        <div className="flex min-h-[50vh] flex-1 flex-col gap-4 p-4" aria-live="polite">
          {turns.length === 0 && !ask.isPending ? (
            <div className="m-auto flex w-full max-w-md min-w-0 flex-col items-center gap-4 text-center">
              <div className="flex size-12 items-center justify-center rounded-full bg-primary-soft text-primary">
                <Sparkles className="size-6" />
              </div>
              <div>
                <h2 className="text-base font-semibold">Ask about your data</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Answers only use what you can see in the app. Candidates are matched by code, without names or contact details.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                {SUGGESTIONS.map((s) => (
                  <Button key={s} variant="outline" size="sm" className="h-auto max-w-full whitespace-normal py-1.5" onClick={() => send(s)}>
                    {s}
                  </Button>
                ))}
              </div>
            </div>
          ) : (
            turns.map((turn, i) => <Bubble key={i} turn={turn} />)
          )}
          {ask.isPending && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden /> Looking it up…
            </p>
          )}
          <div ref={end} />
        </div>
        <form
          className="flex flex-col gap-2 border-t p-3"
          onSubmit={(e) => {
            e.preventDefault();
            send(text);
          }}
        >
          {ask.error && <ErrorNote>{errorMessage(ask.error)}</ErrorNote>}
          {full && <ErrorNote tone="warning">This chat is full. Start a new chat to keep asking.</ErrorNote>}
          <div className="flex items-end gap-2">
            <Textarea
              aria-label="Your question"
              placeholder="How many joinings this month?"
              className="min-h-10 max-h-40 flex-1 resize-none"
              rows={1}
              maxLength={MAX_ASSISTANT_MESSAGE}
              value={text}
              disabled={full}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send(text);
                }
              }}
            />
            <Button type="submit" disabled={ask.isPending || full || text.trim() === ""}>
              <Send className="size-4" aria-hidden /> Ask
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Read only: the assistant never changes anything. Check numbers that matter against Reports.</p>
        </form>
      </div>
    </>
  );
}

function Bubble({ turn }: { turn: Turn }) {
  const mine = turn.role === "user";
  return (
    <div className={cn("flex flex-col gap-1", mine ? "items-end" : "items-start")}>
      <div className={cn("max-w-[85%] whitespace-pre-wrap rounded-xl px-3 py-2 text-sm", mine ? "bg-primary text-primary-foreground" : "border bg-background")}>
        {turn.text}
      </div>
      {turn.lookups && turn.lookups.length > 0 && <p className="text-xs text-muted-foreground">Looked at: {lookupSummary(turn.lookups)}</p>}
    </div>
  );
}
