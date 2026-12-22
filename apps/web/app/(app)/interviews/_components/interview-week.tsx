"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { InterviewStatusBadge } from "@/components/patterns/interview-status-badge";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBusinessDate, formatBusinessDay, formatTime, kolkataDay, mondayOf, shiftDay, todayInIndia } from "@/lib/datetime";
import { countText } from "@/lib/count-text";
import { cn } from "@/lib/utils";
import { type Interview, useInterviewWeek } from "./queries";

/**
 * The week calendar (T-766): Monday to Sunday in India time, each day's rounds that were not cancelled, by time, and their number. `monday` comes from `?week=`;
 * the days are seven columns on a wide screen and a stack on a phone. Clicking a round opens the interview sheet.
 */
export function InterviewWeek({ monday, onWeek, onOpen, enabled }: { monday: string; onWeek: (monday: string) => void; onOpen?: (interview: Interview) => void; enabled: boolean }) {
  const today = todayInIndia();
  const thisWeek = mondayOf(today);
  const days = Array.from({ length: 7 }, (_, i) => shiftDay(monday, i));
  const { data, isPending, error, isFetching } = useInterviewWeek(monday, enabled);

  return (
    <section aria-label="Week" className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 aria-live="polite" className="text-base font-semibold tabular">
          {formatBusinessDate(monday)} – {formatBusinessDate(days[6])}
          {data && <span className="ml-2 text-sm font-normal text-muted-foreground">{countText(data.length, "interview")}</span>}
        </h2>
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" aria-label="Previous week" onClick={() => onWeek(shiftDay(monday, -7))}>
            <ChevronLeft />
          </Button>
          <Button variant="outline" onClick={() => onWeek(thisWeek)} disabled={monday === thisWeek}>
            This week
          </Button>
          <Button variant="outline" size="icon" aria-label="Next week" onClick={() => onWeek(shiftDay(monday, 7))}>
            <ChevronRight />
          </Button>
        </div>
      </div>
      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <Skeleton className="h-96 rounded-xl" />
      ) : (
        <div aria-busy={isFetching} className="grid gap-3 xl:grid-cols-7">
          {days.map((day) => {
            const rounds = data.filter((interview) => kolkataDay(interview.scheduledAt) === day);
            const label = formatBusinessDay(day);
            return (
              <section key={day} aria-label={label} className={cn("flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-3", day === today && "border-primary")}>
                <h3 className="text-sm font-semibold">
                  {label}
                  {day === today && <span className="ml-2 text-xs font-normal text-primary">Today</span>}
                </h3>
                {rounds.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No interviews.</p>
                ) : (
                  <ul className="grid gap-2">
                    {rounds.map((interview) => (
                      <li key={interview.id}>
                        <button
                          type="button"
                          disabled={!onOpen}
                          onClick={() => onOpen?.(interview)}
                          className="grid w-full gap-1 rounded-md border bg-background p-2 text-left text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
                        >
                          <span className="font-medium tabular">{interview.timeSet ? formatTime(interview.scheduledAt) : "Time not set"}</span>
                          <span className="font-medium break-words">{interview.submission.candidate.name}</span>
                          <span className="text-xs break-words text-muted-foreground">
                            Round {interview.round} · {interview.submission.requirement.title}, {interview.submission.requirement.client.name}
                          </span>
                          <span>
                            <InterviewStatusBadge interview={interview} />
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}
