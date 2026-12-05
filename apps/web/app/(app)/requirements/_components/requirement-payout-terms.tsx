"use client";

import { MAX_PAYOUT_SLABS, PAYOUT_TERM_KINDS, PAYOUT_TERM_KIND_LABEL, ROLE_LABEL, type PayoutTermKind } from "@fa/shared";
import { Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { clientFeeNote, fieldsOfTerm, marginNote, payoutTermSummary, termBodyOfFields, type PayoutTermFields } from "./payout-term-form";
import { usePayoutTerms, useSetPayoutTerm, type PayoutTerm, type Requirement } from "./queries";

type Target = { party: { userId: string } | { vendorId: string }; name: string; term: PayoutTerm | null };

/**
 * What each recruiter and vendor earns on this job (T-1733, T-1790, Excel FLOW-014 to FLOW-016). The Owner and Managers
 * see and set every term; anyone else sees only their own, because the API sends only those rows. Nothing here is the
 * client's fee, and the web works out no payout: it prints the API's term and sends the one typed.
 */
export function RequirementPayoutTerms({ requirement, canEdit }: { requirement: Requirement; canEdit: boolean }) {
  const { data, isPending, error, refetch } = usePayoutTerms(requirement.id);
  const [target, setTarget] = useState<Target | null>(null);

  if (error) return <LoadError error={error} onRetry={refetch} />;
  if (isPending) return <Skeleton className="h-16" />;

  const withTerm = new Set(data.items.map((t) => t.user?.id).filter(Boolean));
  const unset = canEdit ? requirement.assignments.filter((a) => !withTerm.has(a.user.id)) : [];
  // Vendors shared on the job with no term yet (T-2124): the API lists them to the Owner and Managers only.
  const unsetVendors = canEdit ? data.unsetVendors : [];
  if (!canEdit && data.items.length === 0) return null;
  // The client fee and each margin come from the API for the Owner and Managers only (T-2431, CH-04); a warning, never a block.
  const feeNote = canEdit ? clientFeeNote(data.clientFee) : null;

  return (
    <section aria-labelledby="payout-terms-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h3 id="payout-terms-heading" className="text-sm font-semibold">
        {canEdit ? "Recruiter and vendor payouts" : "Your payout on this job"}
      </h3>
      {feeNote && <p className="text-xs text-muted-foreground">{feeNote}</p>}
      {data.items.length === 0 && <p className="text-sm text-muted-foreground">No payout terms are set yet.</p>}
      {data.items.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {data.items.map((t) => {
            const name = t.user?.name ?? t.vendor?.name ?? "";
            const margin = canEdit ? marginNote(t.margin) : null;
            return (
              <li key={t.id} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {name} {t.user && <span className="font-normal text-muted-foreground">· {ROLE_LABEL[t.user.role]}</span>}
                    {t.vendor && <span className="font-normal text-muted-foreground">· Vendor</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {PAYOUT_TERM_KIND_LABEL[t.kind]}: {payoutTermSummary(t)}
                  </p>
                  {margin && <p className="text-xs text-muted-foreground">{margin.text}</p>}
                  {margin?.warning && (
                    <ErrorNote variant="plain" size="xs" tone="warning">
                      {margin.warning} You can still save it.
                    </ErrorNote>
                  )}
                </div>
                {canEdit && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Edit payout of ${name}`}
                    onClick={() => setTarget({ party: t.user ? { userId: t.user.id } : { vendorId: t.vendor?.id ?? "" }, name, term: t })}
                  >
                    <Pencil />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {unset.length > 0 && (
        <ul className="grid gap-1">
          {unset.map((a) => (
            <li key={a.user.id} className="flex items-center gap-3 text-sm">
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{a.user.name}: no term yet</span>
              <Button type="button" variant="outline" size="sm" onClick={() => setTarget({ party: { userId: a.user.id }, name: a.user.name, term: null })}>
                <Plus /> Set payout
              </Button>
            </li>
          ))}
        </ul>
      )}
      {unsetVendors.length > 0 && (
        <ul className="grid gap-1">
          {unsetVendors.map((v) => (
            <li key={v.id} className="flex items-center gap-3 text-sm">
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{v.name} (vendor): no term yet</span>
              <Button type="button" variant="outline" size="sm" aria-label={`Set payout of ${v.name}`} onClick={() => setTarget({ party: { vendorId: v.id }, name: v.name, term: null })}>
                <Plus /> Set payout
              </Button>
            </li>
          ))}
        </ul>
      )}
      {target && <PayoutTermDialog requirementId={requirement.id} target={target} onClose={() => setTarget(null)} />}
    </section>
  );
}

function PayoutTermDialog({ requirementId, target, onClose }: { requirementId: string; target: Target; onClose: () => void }) {
  const save = useSetPayoutTerm(requirementId);
  const initial = fieldsOfTerm(target.term);
  const [fields, setFields] = useState<PayoutTermFields>(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (patch: Partial<PayoutTermFields>) => setFields((f) => ({ ...f, ...patch }));

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = termBodyOfFields(fields);
    if ("error" in result) {
      setProblem(result.error);
      return;
    }
    setProblem(null);
    save.mutate(
      { party: target.party, body: result.body },
      {
        onSuccess: (saved) => {
          toast.success(`Payout of ${target.name} saved.`);
          // Saved either way: a payout above the client fee is a warning for the manager, never a refusal (T-2431, CH-04).
          const warning = marginNote(saved.margin)?.warning;
          if (warning) toast.warning(warning);
          onClose();
        },
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Payout of {target.name}</DialogTitle>
          <DialogDescription>
            {"vendorId" in target.party ? "What this vendor earns on this job. Only the vendor and Managers see it." : "What this person earns on this job. Only they and Managers see it."}
          </DialogDescription>
        </DialogHeader>
        <Form error={save.error} onSubmit={onSubmit} className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <Field id="kind" label="Paid as">
            <Select value={fields.kind} onValueChange={(v) => set({ kind: PAYOUT_TERM_KINDS.find((k) => k === v) ?? ("FLAT_PER_JOINING" satisfies PayoutTermKind) })}>
              <SelectTrigger id="kind" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAYOUT_TERM_KINDS.map((k) => (
                  <SelectItem key={k} value={k}>
                    {PAYOUT_TERM_KIND_LABEL[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {fields.kind === "FLAT_PER_JOINING" && (
            <Field id="amount" label="Amount per joining (rupees)" required>
              <Input id="amount" inputMode="decimal" value={fields.amount} onChange={(e) => set({ amount: e.target.value })} placeholder="5000" autoComplete="off" />
            </Field>
          )}
          {fields.kind === "PERCENT_OF_REVENUE" && (
            <Field id="percent" label="Percent of revenue received" required hint="Paid only on revenue the client has actually paid.">
              <Input id="percent" inputMode="decimal" value={fields.percent} onChange={(e) => set({ percent: e.target.value })} placeholder="8.33" autoComplete="off" />
            </Field>
          )}
          {fields.kind === "CLOSURE_SLAB" && (
            <Field id="slabs" label="Slab tiers" required hint={`One tier per line: joinings in a month, then rupees per joining, for example "3 8000". At most ${MAX_PAYOUT_SLABS} tiers.`}>
              <Textarea id="slabs" rows={4} value={fields.slabs} onChange={(e) => set({ slabs: e.target.value })} />
            </Field>
          )}
          {problem && (
            <ErrorNote variant="plain" size="xs">
              {problem}
            </ErrorNote>
          )}
          <FormErrorNote />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? "Saving…" : "Save payout"}
            </Button>
          </DialogFooter>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
