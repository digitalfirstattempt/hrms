"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Form, FormErrorNote } from "@/components/patterns/form";
import type { PickerOption } from "@/components/patterns/option-picker";
import { RequirementPicker } from "@/components/patterns/requirement-picker";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { candidateCode } from "@/lib/codes";
import { useAssignLead, type Lead } from "./queries";

/**
 * "Assign to requirement" (T-309, D-054): put a lead forward for an open requirement you work on.
 * An open lead becomes a candidate first, in the same step; the candidate starts at Interested.
 */
export function AssignLeadSheet({ lead, onOpenChange }: { lead: Lead | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={lead !== null} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Assign to requirement</SheetTitle>
          <SheetDescription>
            {lead?.candidate
              ? `${lead.name} is already a candidate. They start at Interested for the requirement you choose.`
              : `${lead?.name ?? "The lead"} becomes a candidate you own and starts at Interested for the requirement you choose.`}
          </SheetDescription>
        </SheetHeader>
        {lead && <AssignForm key={lead.id} lead={lead} onCancel={() => onOpenChange(false)} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function AssignForm({ lead, onCancel, onDone }: { lead: Lead; onCancel: () => void; onDone: () => void }) {
  const router = useRouter();
  const assign = useAssignLead();
  const [requirement, setRequirement] = useState<PickerOption | null>(null);
  const [error, setError] = useState<string | undefined>();

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!requirement) {
      setError("Choose a requirement.");
      return;
    }
    setError(undefined);
    assign.mutate(
      { id: lead.id, requirementId: requirement.id },
      {
        onSuccess: ({ submission }) => {
          toast.success(`${submission.candidate.name} (${candidateCode(submission.candidate.code)}) assigned to ${submission.requirement.title} at Interested.`, {
            action: { label: "Open pipeline", onClick: () => router.push(`/candidates/pipeline?candidate=${submission.candidate.id}`) },
          });
          onDone();
        },
      },
    );
  };

  return (
    <Form onSubmit={onSubmit} error={assign.error} className="grid grid-cols-[minmax(0,1fr)] gap-6 px-4 pb-6">
      <RequirementPicker
        selected={requirement}
        onSelect={(option) => {
          setRequirement(option);
          setError(undefined);
        }}
        error={error}
      />
      <FormErrorNote />
      <SheetFooter className="flex-row justify-end p-0">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={assign.isPending}>
          {assign.isPending ? "Assigning…" : "Assign to requirement"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
