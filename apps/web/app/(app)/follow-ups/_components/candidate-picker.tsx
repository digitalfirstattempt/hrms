"use client";

import { X } from "lucide-react";
import { OptionPicker, pagedPicker, useSettledSearch } from "@/components/patterns/option-picker";
import { Button } from "@/components/ui/button";
import { candidateCode } from "@/lib/codes";
import { useCandidateSearch, type FollowUpCandidate } from "./queries";

/**
 * Picks the candidate a follow-up is about by searching name, phone or email (`GET /candidates?q=`, so only candidates the
 * caller can see), a page at a time (T-2444b). Optional: `value` is `null` until one is chosen, and "Remove" clears it. It
 * draws its own `Field`.
 */
export function CandidatePicker({ id, value, onChange }: { id: string; value: FollowUpCandidate | null; onChange: (candidate: FollowUpCandidate | null) => void }) {
  const search = useSettledSearch();
  const candidates = pagedPicker(useCandidateSearch(search.q));
  return (
    <div className="grid min-w-0 gap-2">
      <OptionPicker
        {...candidates.props}
        id={id}
        label="Candidate"
        placeholder="Search by name or phone"
        required={false}
        selected={value && { id: value.id, title: value.name, detail: candidateCode(value.code) }}
        onSelect={(option) => {
          const chosen = candidates.items?.find((c) => c.id === option.id);
          if (chosen) onChange({ id: chosen.id, code: chosen.code, name: chosen.name });
        }}
        typed={search.typed}
        onType={search.setTyped}
        options={candidates.items?.map((c) => ({ id: c.id, title: c.name, detail: [candidateCode(c.code), c.currentCompany ?? c.currentLocation].filter(Boolean).join(" · ") }))}
        emptyHint="No candidates found."
      />
      {value && (
        <Button type="button" variant="ghost" size="sm" className="w-fit" aria-label={`Remove ${value.name}`} onClick={() => onChange(null)}>
          <X /> Remove
        </Button>
      )}
    </div>
  );
}
