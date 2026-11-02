"use client";

import { SCHEDULE_MAX_RECIPIENTS, ROLE_LABEL } from "@fa/shared";
import { Search, X } from "lucide-react";
import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { useSettledSearch } from "@/components/patterns/option-picker";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { useClampPage } from "@/lib/pagination";
import { cn } from "@/lib/utils";
import {
  useScheduleRecipients,
  type ScheduleRecipient,
} from "./schedule-queries";

const PAGE_SIZE = 6;

/**
 * The people a schedule mails (T-811): tick up to `SCHEDULE_MAX_RECIPIENTS` from the ones the API offers the caller (the
 * Owner anyone, a Manager their team). The chosen people stay as state across pages and searches.
 */
export function ScheduleRecipientPicker({
  chosen,
  onChange,
}: {
  chosen: ScheduleRecipient[];
  onChange: (next: ScheduleRecipient[]) => void;
}) {
  // Not `SearchBox`: it is a form of its own and this picker sits inside the schedule's form.
  const { typed, setTyped, q } = useSettledSearch();
  const [page, setPage] = useState(1);
  const { data, error, isPending } = useScheduleRecipients(
    { q: q || undefined, page, pageSize: PAGE_SIZE },
    true,
  );
  useClampPage(data, setPage);
  const full = chosen.length >= SCHEDULE_MAX_RECIPIENTS;

  const toggle = (person: ScheduleRecipient) =>
    onChange(
      chosen.some((c) => c.id === person.id)
        ? chosen.filter((c) => c.id !== person.id)
        : [...chosen, person],
    );

  return (
    <Field
      id="recipient-search"
      name="recipientIds"
      label="Send to"
      required
      hint={`Pick up to ${SCHEDULE_MAX_RECIPIENTS} people. They get the file by email.`}
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
        {chosen.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {chosen.map((person) => (
              <Button
                key={person.id}
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => toggle(person)}
                aria-label={`Remove ${person.name}`}
              >
                {person.name} <X />
              </Button>
            ))}
          </div>
        )}
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            id="recipient-search"
            type="search"
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              setPage(1);
            }}
            // Enter in the search box must not save the schedule.
            onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
            placeholder="Search people by name"
            aria-label="Search people"
            className="pl-8"
          />
        </div>
        {error ? (
          <ErrorNote size="xs">{errorMessage(error)}</ErrorNote>
        ) : isPending ? (
          <Skeleton className="h-24" />
        ) : data.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {q
              ? "No one matches this search."
              : "There is no one you can send reports to yet."}
          </p>
        ) : (
          <ul className="grid gap-1">
            {data.items.map((person) => {
              const checked = chosen.some((c) => c.id === person.id);
              const blocked = full && !checked;
              return (
                <li key={person.id}>
                  <label
                    className={cn(
                      "flex items-center gap-3 rounded-md border px-3 py-2 text-sm",
                      blocked
                        ? "opacity-60"
                        : "cursor-pointer hover:bg-muted/50",
                      checked && "border-primary bg-primary/5",
                    )}
                  >
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      checked={checked}
                      disabled={blocked}
                      onChange={() => toggle(person)}
                      aria-label={`Send to ${person.name}`}
                    />
                    <span className="font-medium">{person.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {ROLE_LABEL[person.role]}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        {data && data.total > PAGE_SIZE && (
          <Pager
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            onPage={setPage}
          />
        )}
      </div>
    </Field>
  );
}
