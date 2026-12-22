"use client";

import { VENDOR_JOB_RESPONSE_LABEL, VENDOR_JOB_RESPONSE_NOTE_MAX, VENDOR_JOB_RESPONSES, type VendorJobResponseKind } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { VendorJobResponseBadge } from "@/components/patterns/vendor-job-response-badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useCurrentVendor } from "@/lib/vendor-session";
import { useRespondToRequirement, type AssignedRequirement } from "./queries";

/**
 * The vendor's answer to one job (T-879, D-258): Accept, Interested or Decline, with an optional note. The answer can be
 * changed any time; it tells the agency what to expect and never blocks "Put forward".
 */
export function JobResponse({ requirement }: { requirement: AssignedRequirement }) {
  const { agencyName } = useCurrentVendor();
  const respond = useRespondToRequirement(requirement.id);
  const mine = requirement.myResponse;
  const [note, setNote] = useState(mine?.note ?? "");
  const [problem, setProblem] = useState<string | null>(null);

  const answer = (response: VendorJobResponseKind) => {
    setProblem(null);
    respond.mutate(
      { response, note: note.trim() || null },
      {
        onSuccess: () => toast.success(`Marked ${VENDOR_JOB_RESPONSE_LABEL[response].toLowerCase()}.`),
        onError: (e) => setProblem(errorMessage(e)),
      },
    );
  };

  return (
    <section className="mt-3 grid gap-2 border-t pt-3" aria-label={`Your response to ${requirement.title}`}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">Your response</span>
        {mine ? (
          <>
            <VendorJobResponseBadge response={mine.response} />
            <span className="text-xs text-muted-foreground">{formatDateTimeWithYear(mine.respondedAt)}</span>
          </>
        ) : (
          <span className="text-muted-foreground">Not answered yet</span>
        )}
      </div>
      <Textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={VENDOR_JOB_RESPONSE_NOTE_MAX}
        rows={2}
        placeholder={`Add a note for ${agencyName} (optional)`}
        aria-label={`Note for ${requirement.title}`}
      />
      <div className="flex flex-wrap gap-2">
        {VENDOR_JOB_RESPONSES.map((response) => (
          <Button
            key={response}
            type="button"
            size="sm"
            variant={mine?.response === response ? "default" : "outline"}
            disabled={respond.isPending}
            aria-pressed={mine?.response === response}
            onClick={() => answer(response)}
          >
            {VENDOR_JOB_RESPONSE_LABEL[response]}
          </Button>
        ))}
      </div>
      {problem && (
        <ErrorNote variant="plain" size="xs">
          {problem}
        </ErrorNote>
      )}
      {mine?.note && <p className="text-xs break-words whitespace-pre-line text-muted-foreground">Saved note: {mine.note}</p>}
    </section>
  );
}
