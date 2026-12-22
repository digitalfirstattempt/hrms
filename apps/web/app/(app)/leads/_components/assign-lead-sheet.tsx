"use client";

import type { Stage } from "@fa/shared";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Form, FormErrorNote } from "@/components/patterns/form";
import type { PickerOption } from "@/components/patterns/option-picker";
import { RequirementPicker } from "@/components/patterns/requirement-picker";
import { Button } from "@/components/ui/button";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { candidateCode } from "@/lib/codes";
import { assignStopped, type Refusal } from "./assign-each";
import { useAssignLeads, type Lead } from "./queries";
import { useStageName } from "@/lib/pipeline-config";

/** `1 lead` / `3 leads`. */
const leadCount = (count: number) => `${count} ${count === 1 ? "lead" : "leads"}`;

function assignHint(leads: readonly Lead[], stageLabel: (stage: Stage) => string) {
  if (leads.length > 1) {
    return `Open leads become candidates you own and start at ${stageLabel("INTERESTED")} for the requirement you choose. A lead whose phone or email matches a candidate you can work on joins that record, which keeps its owner. Any it can't take are listed here with the reason; the others still go.`;
  }
  const [lead] = leads;
  return lead?.candidate
    ? `${lead.name} is already a candidate. They start at ${stageLabel("INTERESTED")} for the requirement you choose.`
    : `${lead?.name ?? "The lead"} becomes a candidate you own and starts at ${stageLabel("INTERESTED")} for the requirement you choose. If the phone or email matches a candidate you can work on, the lead joins that record, which keeps its owner.`;
}

/**
 * "Assign to requirement" (T-309, D-054; many at once T-051, D-066): put leads forward for an open
 * requirement you work on. An open lead becomes a candidate first (or joins the one with the same phone
 * or email, T-2488a), in the same step; the candidate
 * starts at Interested. Leads the API refuses stay in the sheet, named with the reason.
 * `onAssigned` gets the leads that went through, so the caller can drop them from its selection.
 */
export function AssignLeadSheet({
  leads,
  onOpenChange,
  onAssigned,
}: {
  leads: readonly Lead[] | null;
  onOpenChange: (open: boolean) => void;
  onAssigned?: (assigned: readonly Lead[]) => void;
}) {
  const stageLabel = useStageName();
  return (
    <Sheet open={leads !== null && leads.length > 0} onOpenChange={onOpenChange}>
      <SheetContent size="lg">
        <SheetHeader>
          <SheetTitle>Assign to requirement</SheetTitle>
          <SheetDescription>{assignHint(leads ?? [], stageLabel)}</SheetDescription>
        </SheetHeader>
        {leads && leads.length > 0 && (
          <AssignForm
            key={leads.map((lead) => lead.id).join()}
            leads={leads}
            onCancel={() => onOpenChange(false)}
            onDone={() => onOpenChange(false)}
            onAssigned={onAssigned}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function AssignForm({
  leads,
  onCancel,
  onDone,
  onAssigned,
}: {
  leads: readonly Lead[];
  onCancel: () => void;
  onDone: () => void;
  onAssigned?: (assigned: readonly Lead[]) => void;
}) {
  const stageLabel = useStageName();
  const router = useRouter();
  const assign = useAssignLeads();
  const [requirement, setRequirement] = useState<PickerOption | null>(null);
  const [error, setError] = useState<string | undefined>();
  /** After a part-way result: the leads the API refused, shown with their reasons. */
  const [refused, setRefused] = useState<Refusal<Lead>[]>([]);
  /** After a part-way result: the leads still to send (refused, or never tried after a stop); a second try (another requirement) sends these. */
  const [left, setLeft] = useState<readonly Lead[] | null>(null);
  const pending = left ?? leads;

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!requirement) {
      setError("Choose a requirement.");
      return;
    }
    setError(undefined);
    assign.mutate(
      { leads: pending, requirementId: requirement.id },
      {
        onSuccess: (outcome) => {
          const [first] = outcome.assigned;
          if (first) {
            const refusedIds = new Set(outcome.refused.map((r) => r.item.id));
            onAssigned?.(pending.filter((lead) => !refusedIds.has(lead.id)));
            const { candidate, requirement: job } = first.submission;
            toast.success(
              outcome.assigned.length === 1
                ? `${candidate.name} (${candidateCode(candidate.code)}) assigned to ${job.title} at ${stageLabel("INTERESTED")}.`
                : `${leadCount(outcome.assigned.length)} assigned to ${job.title} at ${stageLabel("INTERESTED")}.`,
              {
                action: {
                  label: "Open pipeline",
                  onClick: () => router.push(outcome.assigned.length === 1 ? `/candidates/pipeline?candidate=${candidate.id}` : "/candidates/pipeline"),
                },
              },
            );
          }
          if (outcome.refused.length === 0) onDone();
          else {
            setRefused(outcome.refused);
            setLeft(outcome.refused.map((r) => r.item));
          }
        },
        onError: (failure) => {
          // The loop stopped part-way: the leads before it went through. Say so, and keep the rest to send again.
          const stopped = assignStopped<Lead>(failure);
          if (!stopped) return;
          const unsent = new Set([...stopped.outcome.refused.map((r) => r.item.id), ...stopped.remaining.map((lead) => lead.id)]);
          const went = pending.filter((lead) => !unsent.has(lead.id));
          if (went.length > 0) onAssigned?.(went);
          setRefused(stopped.outcome.refused);
          setLeft([...stopped.outcome.refused.map((r) => r.item), ...stopped.remaining]);
        },
      },
    );
  };

  return (
    <Form onSubmit={onSubmit} error={assign.error} className="flex min-h-0 flex-1 flex-col">
      <SheetBody>
        {leads.length > 1 && refused.length === 0 && (
          <section aria-labelledby="assign-leads-heading" className="grid gap-2">
            <h3 id="assign-leads-heading" className="text-overline uppercase text-muted-foreground">
              {leadCount(leads.length)}
            </h3>
            <ul className="flex flex-wrap gap-1.5">
              {leads.map((lead) => (
                <li key={lead.id} className="max-w-full truncate rounded-md border px-2 py-0.5 text-xs">
                  {lead.name}
                </li>
              ))}
            </ul>
          </section>
        )}
        {refused.length > 0 && <RefusedLeads refused={refused} />}
        <RequirementPicker
          selected={requirement}
          onSelect={(option) => {
            setRequirement(option);
            setError(undefined);
          }}
          error={error}
        />
        <FormErrorNote />
      </SheetBody>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          {refused.length > 0 ? "Done" : "Cancel"}
        </Button>
        <Button type="submit" disabled={assign.isPending}>
          {assign.isPending ? "Assigning…" : pending.length === 1 ? "Assign to requirement" : `Assign ${leadCount(pending.length)}`}
        </Button>
      </SheetFooter>
    </Form>
  );
}

/** The leads the API refused, each with its reason; the sheet stays open so another requirement can be tried. */
function RefusedLeads({ refused }: { refused: readonly Refusal<Lead>[] }) {
  return (
    <section aria-labelledby="refused-leads-heading" aria-live="polite" className="grid gap-2">
      <h3 id="refused-leads-heading" className="text-sm font-medium">
        {leadCount(refused.length)} not assigned
      </h3>
      <ul className="grid gap-1.5">
        {refused.map(({ item: lead, message }) => (
          <li key={lead.id} className="rounded-md border px-3 py-2 text-sm">
            <span className="flex flex-wrap items-baseline justify-between gap-x-2">
              <span className="font-medium">{lead.name}</span>
              <span className="font-mono text-xs text-muted-foreground">{lead.phone}</span>
            </span>
            <span className="block text-danger">{message}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
