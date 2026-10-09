"use client";

import { ROLE_LABEL } from "@fa/shared";
import { Check } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api/errors";
import { useVoteAnnouncement, type Announcement } from "./queries";

type Poll = NonNullable<Announcement["poll"]>;

/**
 * The poll on an announcement (T-413, D-024). The author and the Owner get counts from the API and see results; everyone
 * else votes once and then sees their own choice. The API decides who sees counts (`votes` is `null` otherwise).
 */
export function AnnouncementPoll({ announcement, poll }: { announcement: Announcement; poll: Poll }) {
  if (poll.totalVotes !== null) return <PollResults poll={poll} totalVotes={poll.totalVotes} />;
  if (poll.myVoteOptionId !== null) return <PollChoice poll={poll} optionId={poll.myVoteOptionId} />;
  return <PollVote announcement={announcement} poll={poll} />;
}

function PollResults({ poll, totalVotes }: { poll: Poll; totalVotes: number }) {
  return (
    <section aria-label="Poll results" className="grid gap-3 rounded-lg border p-3">
      <ul className="grid gap-3">
        {poll.options.map((option) => {
          const votes = option.votes ?? 0;
          const share = totalVotes === 0 ? 0 : Math.round((votes / totalVotes) * 100);
          return (
            <li key={option.id} className="grid gap-1">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="flex min-w-0 items-center gap-1 break-words">
                  {option.label}
                  {option.id === poll.myVoteOptionId && <Check aria-label="Your vote" className="size-4 shrink-0 text-primary" />}
                </span>
                <span className="tabular shrink-0 text-muted-foreground">
                  {votes} · {share}%
                </span>
              </div>
              <progress
                value={votes}
                max={Math.max(totalVotes, 1)}
                aria-label={`${option.label}: ${votes} of ${totalVotes} votes`}
                className="h-2 w-full appearance-none overflow-hidden rounded-full bg-muted [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary"
              />
            </li>
          );
        })}
      </ul>
      <p className="tabular text-xs text-muted-foreground">
        {totalVotes === 1 ? "1 vote" : `${totalVotes} votes`} · Only the author and the {ROLE_LABEL.BOSS} see the results.
      </p>
    </section>
  );
}

function PollChoice({ poll, optionId }: { poll: Poll; optionId: string }) {
  return (
    <section aria-label="Poll" className="grid gap-2 rounded-lg border p-3">
      <ul className="grid gap-2">
        {poll.options.map((option) => (
          <li
            key={option.id}
            className={
              option.id === optionId
                ? "flex items-center justify-between gap-2 rounded-md bg-primary-soft px-3 py-2 text-sm font-medium"
                : "rounded-md px-3 py-2 text-sm text-muted-foreground"
            }
          >
            <span className="min-w-0 break-words">{option.label}</span>
            {option.id === optionId && <Check aria-hidden className="size-4 shrink-0 text-primary" />}
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">You voted. Only the author and the {ROLE_LABEL.BOSS} see the results.</p>
    </section>
  );
}

function PollVote({ announcement, poll }: { announcement: Announcement; poll: Poll }) {
  const vote = useVoteAnnouncement();
  const name = `poll-${announcement.id}`;

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const optionId = new FormData(event.currentTarget).get(name);
    if (typeof optionId !== "string") {
      toast.error("Choose an option first.");
      return;
    }
    vote.mutate(
      { id: announcement.id, optionId },
      {
        onSuccess: () => toast.success("Vote recorded."),
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  };

  return (
    <form onSubmit={onSubmit} className="grid gap-3 rounded-lg border p-3">
      <fieldset className="grid gap-2">
        <legend className="sr-only">{announcement.title}</legend>
        {poll.options.map((option) => (
          <label
            key={option.id}
            className="flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm has-checked:border-primary has-checked:bg-primary-soft"
          >
            <input type="radio" name={name} value={option.id} required className="size-4 shrink-0 accent-primary" />
            <span className="min-w-0 break-words">{option.label}</span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">You can vote once. Only the author and the {ROLE_LABEL.BOSS} see the results.</p>
        <Button type="submit" size="sm" disabled={vote.isPending}>
          {vote.isPending ? "Voting…" : "Vote"}
        </Button>
      </div>
    </form>
  );
}
