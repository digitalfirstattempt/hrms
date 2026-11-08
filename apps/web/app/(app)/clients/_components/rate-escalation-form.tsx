"use client";

import {
  commercialTermsError,
  FEE_REVISION_NOTE_MAX,
  RATE_ESCALATION_DEFAULT_LEAD_DAYS,
  RATE_ESCALATION_KIND_LABEL,
  RATE_ESCALATION_KINDS,
  RATE_ESCALATION_MAX_LEAD_DAYS,
  type RateEscalationKind,
} from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { todayInIndia } from "@/lib/datetime";
import { percentInputToBasisPoints } from "@/lib/money";
import { CommercialTermsFields, draftToTerms, useTermsDraft } from "./commercial-terms-fields";
import { useCreateEscalation, type CreateEscalationBody } from "./renewal-queries";

const ONCE = "once";
const REPEATS = [
  ["6", "Every 6 months"],
  ["12", "Every year"],
  ["24", "Every 2 years"],
] as const;

/**
 * Schedule a rate escalation for a client (T-908, D-363): a percentage rise or fixed new terms, on a
 * day, once or repeating. It only plans: each occurrence is proposed as a fee revision that a person
 * approves. The API checks the rest and its sentences show by the field.
 */
export function RateEscalationForm({ clientId, onDone }: { clientId: string; onDone: () => void }) {
  const create = useCreateEscalation(clientId);
  const [kind, setKind] = useState<RateEscalationKind>("PERCENT");
  const draft = useTermsDraft();
  const [repeat, setRepeat] = useState<string>(ONCE);
  const [problem, setProblem] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const lead = text("leadDays");
    const base: CreateEscalationBody = {
      kind,
      nextOn: text("nextOn"),
      reason: text("reason"),
      leadDays: lead === "" ? RATE_ESCALATION_DEFAULT_LEAD_DAYS : Number(lead),
      repeatMonths: kind === "PERCENT" && repeat !== ONCE ? Number(repeat) : null,
    };
    if (kind === "PERCENT") {
      const bps = percentInputToBasisPoints(text("percent"));
      if (bps === null || bps === 0) return setProblem("Enter the rise as a percentage, for example 5 or 7.5.");
      setProblem(null);
      return create.mutate({ ...base, basisPoints: bps }, { onSuccess: done });
    }
    const terms = draftToTerms(draft);
    const message = typeof terms === "string" ? terms : commercialTermsError(terms);
    setProblem(message);
    if (typeof terms === "string" || message) return;
    create.mutate({ ...base, terms }, { onSuccess: done });
  };
  const done = () => {
    toast.success("Rate escalation scheduled.");
    onDone();
  };

  return (
    <Form error={create.error} onSubmit={onSubmit} aria-label="Schedule a rate escalation" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
      <Field id="escalation-kind" name="kind" label="How the rate changes" required>
        <Select value={kind} onValueChange={(v) => setKind(RATE_ESCALATION_KINDS.find((k) => k === v) ?? "PERCENT")}>
          <SelectTrigger id="escalation-kind" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {RATE_ESCALATION_KINDS.map((k) => (
              <SelectItem key={k} value={k}>
                {RATE_ESCALATION_KIND_LABEL[k]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {kind === "PERCENT" ? (
        <Field id="escalation-percent" name="basisPoints" label="Rise (%)" required hint="Raises the fee, the minimum and the slab fees in force on the day by this share.">
          <Input id="escalation-percent" name="percent" inputMode="decimal" placeholder="5" autoComplete="off" />
        </Field>
      ) : (
        <>
          <CommercialTermsFields draft={draft} idPrefix="escalation" namePrefix="terms." />
        </>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
        <Field id="escalation-nextOn" name="nextOn" label="Effective from" required hint="The first day the new rate would apply.">
          <Input id="escalation-nextOn" name="nextOn" type="date" required min={todayInIndia()} />
        </Field>
        {kind === "PERCENT" && (
          <Field id="escalation-repeat" name="repeatMonths" label="Repeats">
            <Select value={repeat} onValueChange={setRepeat}>
              <SelectTrigger id="escalation-repeat" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ONCE}>Once</SelectItem>
                {REPEATS.map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
      </div>
      <Field id="escalation-leadDays" name="leadDays" label="Propose this many days ahead" hint={`Default ${RATE_ESCALATION_DEFAULT_LEAD_DAYS}. A revision can be proposed from that many days before the effective day.`}>
        <Input id="escalation-leadDays" name="leadDays" type="number" min={0} max={RATE_ESCALATION_MAX_LEAD_DAYS} placeholder={String(RATE_ESCALATION_DEFAULT_LEAD_DAYS)} />
      </Field>
      <Field id="escalation-reason" name="reason" label="Why the rate changes" required hint="Shown on every revision it proposes.">
        <Textarea id="escalation-reason" name="reason" required maxLength={FEE_REVISION_NOTE_MAX} rows={2} placeholder="Annual rate review agreed in the MSA" />
      </Field>
      {problem && <ErrorNote variant="plain" size="xs">{problem}</ErrorNote>}
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={create.isPending}>
          {create.isPending ? "Saving…" : "Schedule escalation"}
        </Button>
      </div>
    </Form>
  );
}
