"use client";

import { RENEWAL_NOTE_MAX } from "@fa/shared";
import { CalendarPlus, SkipForward, Square } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatBusinessDate, todayInIndia } from "@/lib/datetime";
import { useEscalationStep, type RateEscalation } from "./renewal-queries";

type Step = "propose" | "skip" | "end";

const COPY: Record<Step, { title: string; description: string; done: string; button: string }> = {
  propose: {
    title: "Propose the fee revision",
    description: "This adds a fee revision that waits for approval. No rate changes until it is approved, and invoices already raised keep their rate.",
    done: "Revision proposed. It now waits for approval.",
    button: "Propose revision",
  },
  skip: {
    title: "Skip this occurrence",
    description: "Nothing is proposed for this day. A repeating schedule moves on to its next day; a one-off ends.",
    done: "Occurrence skipped.",
    button: "Skip",
  },
  end: {
    title: "End this schedule",
    description: "No more revisions are proposed from it. Revisions already proposed stay as they are.",
    done: "Schedule ended.",
    button: "End schedule",
  },
};

/**
 * Propose, skip or end a rate escalation schedule (T-908, D-363). Proposing only ever adds a PENDING
 * fee revision (T-895); a person still approves it. Shown to the Owner and the client's Manager.
 */
export function RateEscalationActions({ clientId, escalation }: { clientId: string; escalation: RateEscalation }) {
  const [step, setStep] = useState<Step | null>(null);
  if (escalation.status !== "ACTIVE") return null;
  const due = escalation.dueState === "DUE" || escalation.dueState === "OVERDUE";
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" disabled={!due} title={due ? undefined : `Can be proposed from ${formatBusinessDate(escalation.proposeFrom)}`} onClick={() => setStep("propose")}>
          <CalendarPlus /> Propose revision
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setStep("skip")}>
          <SkipForward /> Skip
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setStep("end")}>
          <Square /> End schedule
        </Button>
      </div>
      <Dialog open={step !== null} onOpenChange={(open) => !open && setStep(null)}>
        <DialogContent>{step && <StepForm key={step} clientId={clientId} escalation={escalation} step={step} onClose={() => setStep(null)} />}</DialogContent>
      </Dialog>
    </>
  );
}

function StepForm({ clientId, escalation, step, onClose }: { clientId: string; escalation: RateEscalation; step: Step; onClose: () => void }) {
  const run = useEscalationStep(clientId);
  const copy = COPY[step];
  const overdue = step === "propose" && escalation.dueState === "OVERDUE";

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim() || null;
    run.mutate(
      { id: escalation.id, step: step === "propose" ? { action: "propose", effectiveFrom: text("effectiveFrom") } : { action: step, note: text("note") } },
      {
        onSuccess: () => {
          toast.success(copy.done);
          onClose();
        },
      },
    );
  };

  return (
    <Form error={run.error} onSubmit={onSubmit} aria-label={copy.title} className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <DialogHeader>
        <DialogTitle>{copy.title}</DialogTitle>
        <DialogDescription>{copy.description}</DialogDescription>
      </DialogHeader>
      {step === "propose" && (
        <p className="text-sm">
          Effective from <span className="font-medium">{formatBusinessDate(escalation.nextOn)}</span>
          {overdue && ", which has passed. Give a day from today."}
        </p>
      )}
      {overdue && (
        <Field id="step-effectiveFrom" name="effectiveFrom" label="Effective from" required>
          <Input id="step-effectiveFrom" name="effectiveFrom" type="date" required min={todayInIndia()} />
        </Field>
      )}
      {step !== "propose" && (
        <Field id="step-note" name="note" label="Note">
          <Textarea id="step-note" name="note" maxLength={RENEWAL_NOTE_MAX} rows={2} />
        </Field>
      )}
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={run.isPending}>
          {run.isPending ? "Saving…" : copy.button}
        </Button>
      </DialogFooter>
    </Form>
  );
}
