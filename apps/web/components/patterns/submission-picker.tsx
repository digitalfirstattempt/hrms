"use client";

import { type Stage } from "@fa/shared";
import { useQuery } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";
import { invalidProps } from "@/components/patterns/field";
import { ErrorNote } from "@/components/patterns/error-note";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { cn } from "@/lib/utils";
import { StageBadge } from "./status-badge";

/** Results shown at once while searching. */
const PICKER_SIZE = 6;

/**
 * Picks one candidate in the pipeline (a submission) by searching candidate, job or client
 * (`GET /submissions?q=`, optionally one `stage`). Pass the `Field`'s `error` so the search box is marked invalid. Used by Interviews and Joinings.
 */
export function SubmissionPicker({ id, value, onChange, stage, error: fieldError = null }: { id: string; value: string; onChange: (id: string) => void; stage?: Stage; error?: string | null }) {
  const [text, setText] = useState("");
  const q = useDeferredValue(text.trim());
  const { data, isPending, error } = useQuery({
    queryKey: ["submission-picker", { stage, q }],
    queryFn: () => unwrap(api.GET("/submissions", { params: { query: { stage, q: q || undefined, page: 1, pageSize: PICKER_SIZE } } })),
  });

  return (
    <div className="grid min-w-0 gap-2">
      <Input id={id} type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search candidate, job or client" autoComplete="off" {...invalidProps(id, fieldError)} />
      {error ? (
        <ErrorNote variant="plain" size="xs">
          Could not load candidates. Try again.
        </ErrorNote>
      ) : isPending ? (
        <p className="text-xs text-muted-foreground">Loading…</p>
      ) : data.items.length === 0 ? (
        <p className="text-xs text-muted-foreground">No candidates found.</p>
      ) : (
        <ul className="grid gap-1" aria-label="Candidates">
          {data.items.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                aria-pressed={value === s.id}
                onClick={() => onChange(s.id)}
                className={cn(
                  "flex w-full min-w-0 items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  value === s.id ? "border-primary bg-primary-soft" : "hover:bg-muted",
                )}
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium">{s.candidate.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {s.requirement.title} · {s.requirement.client.name}
                  </span>
                </span>
                <StageBadge stage={s.stage} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
