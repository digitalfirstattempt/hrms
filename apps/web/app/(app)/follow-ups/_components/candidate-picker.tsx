"use client";

import { X } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { candidateCode } from "@/lib/codes";
import { useCandidateSearch, type FollowUpCandidate } from "./queries";

/** Results shown at once while searching. */
const PICKER_SIZE = 6;

/**
 * Picks the candidate a follow-up is about by searching name, phone or email (`GET /candidates?q=`, so
 * only candidates the caller can see). Optional: `value` is `null` until one is chosen.
 */
export function CandidatePicker({ id, value, onChange }: { id: string; value: FollowUpCandidate | null; onChange: (candidate: FollowUpCandidate | null) => void }) {
  const [text, setText] = useState("");
  const q = useDeferredValue(text.trim());
  const { data, isPending, error } = useCandidateSearch(q, PICKER_SIZE, value === null);

  if (value) {
    return (
      <div className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-primary bg-primary-soft px-3 py-2 text-sm">
        <span className="min-w-0">
          <span className="block truncate font-medium">{value.name}</span>
          <span className="block font-mono text-xs text-muted-foreground">{candidateCode(value.code)}</span>
        </span>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${value.name}`} onClick={() => onChange(null)}>
          <X />
        </Button>
      </div>
    );
  }

  return (
    <div className="grid min-w-0 gap-2">
      <Input id={id} type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search by name or phone" autoComplete="off" />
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
          {data.items.map((candidate) => (
            <li key={candidate.id}>
              <button
                type="button"
                onClick={() => onChange({ id: candidate.id, code: candidate.code, name: candidate.name })}
                className="flex w-full min-w-0 items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium">{candidate.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{candidate.currentCompany ?? candidate.currentLocation ?? "No company or place yet"}</span>
                </span>
                <span className="font-mono text-xs text-muted-foreground">{candidateCode(candidate.code)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
