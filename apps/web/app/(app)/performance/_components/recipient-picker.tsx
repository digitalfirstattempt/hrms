"use client";

import { ROLE_LABEL } from "@fa/shared";
import { useDeferredValue, useState } from "react";
import { invalidProps } from "@/components/patterns/field";
import { ErrorNote } from "@/components/patterns/error-note";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useRecipients } from "./queries";

/**
 * Picks one person to reward by searching the people the caller may reward (`GET /performance/rewards/recipients`).
 * Pass the `Field`'s `error` so the search box is marked invalid.
 */
export function RecipientPicker({ id, value, onChange, error: fieldError = null }: { id: string; value: string; onChange: (id: string) => void; error?: string | null }) {
  const [text, setText] = useState("");
  const q = useDeferredValue(text.trim());
  const { data, isPending, error } = useRecipients(q);

  return (
    <div className="grid min-w-0 gap-2">
      <Input id={id} type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search by name" autoComplete="off" {...invalidProps(id, fieldError)} />
      {error ? (
        <ErrorNote variant="plain" size="xs">
          Could not load people. Try again.
        </ErrorNote>
      ) : isPending ? (
        <p className="text-xs text-muted-foreground">Loading…</p>
      ) : data.items.length === 0 ? (
        <p className="text-xs text-muted-foreground">No one found. You can reward team leads and recruiters in your team.</p>
      ) : (
        <ul className="grid gap-1" aria-label="People">
          {data.items.map((person) => (
            <li key={person.id}>
              <button
                type="button"
                aria-pressed={value === person.id}
                onClick={() => onChange(person.id)}
                className={cn(
                  "flex w-full min-w-0 items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  value === person.id ? "border-primary bg-primary-soft" : "hover:bg-muted",
                )}
              >
                <span className="min-w-0 truncate font-medium">{person.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{ROLE_LABEL[person.role]}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
