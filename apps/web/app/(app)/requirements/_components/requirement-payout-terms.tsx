"use client";

import { canManage, isRecruiter, MAX_PAYOUT_SLABS, PAYOUT_TERM_KINDS, PAYOUT_TERM_KIND_LABEL, ROLE_LABEL, type PayoutTermKind } from "@fa/shared";
import { Pencil, Plus, Users } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import {
  clientFeeNote,
  fieldsOfTerm,
  marginNote,
  payoutTermChangeText,
  payoutTermSummary,
  sameTermConfirmText,
  sameTermTargets,
  termBodyOfFields,
  type PayoutTermFields,
  type SameTermTarget,
} from "./payout-term-form";
import { usePayoutTermChanges, usePayoutTerms, useSetPayoutTerm, useSetSamePayoutTerm, type PayoutTerm, type Requirement } from "./queries";

type Target = { party: { userId: string } | { vendorId: string }; name: string; term: PayoutTerm | null };

/**
 * What each recruiter and vendor earns on this job (T-1733, T-1790, Excel FLOW-014 to FLOW-016). The Owner and Managers
 * see and set every term; anyone else sees only their own, because the API sends only those rows. Nothing here is the
 * client's fee, and the web works out no payout: it prints the API's term and sends the one typed.
 */
export function RequirementPayoutTerms({ requirement, canEdit }: { requirement: Requirement; canEdit: boolean }) {
  const me = useCurrentUser();
  const [page, setPage] = useState(1);
  const { data, isPending, error, refetch } = usePayoutTerms(requirement.id, page);
  useClampPage(data, setPage);
  const [target, setTarget] = useState<Target | null>(null);
  const [settingAll, setSettingAll] = useState(false);
  // The API sends the history to the Owner and Managers (every term) and a Recruiter (their own); nobody else asks.
  const readsHistory = canManage(me.role) || isRecruiter(me.role);

  if (error) return <LoadError error={error} onRetry={refetch} />;
  if (isPending) return <Skeleton className="h-16" />;

  // Who is on the job with no term yet, recruiters (T-2140) and vendors (T-2124): the API lists them to the Owner and
  // Managers only, against every term, so a page of terms never decides it.
  const unset = canEdit ? data.unsetRecruiters : [];
  const unsetVendors = canEdit ? data.unsetVendors : [];
  if (!canEdit && data.total === 0) return null;
  // The client fee and each margin come from the API for the Owner and Managers only (T-2431, CH-04); a warning, never a block.
  const feeNote = canEdit ? clientFeeNote(data.clientFee) : null;
  const recruiterCount = requirement.assignments.length;
  const vendorCount = data.vendorCount;
  const targets = canEdit ? sameTermTargets(recruiterCount, vendorCount) : [];

  return (
    <section aria-labelledby="payout-terms-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="payout-terms-heading" className="text-sm font-semibold">
          {canEdit ? "Recruiter and vendor payouts" : "Your payout on this job"}
        </h3>
        {targets.length > 0 && (
          <Button type="button" variant="outline" size="sm" onClick={() => setSettingAll(true)}>
            <Users /> Set for all
          </Button>
        )}
      </div>
      {feeNote && <p className="text-xs text-muted-foreground">{feeNote}</p>}
      {data.total === 0 && <p className="text-sm text-muted-foreground">No payout terms are set yet.</p>}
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
      {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      {unset.length > 0 && (
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-1">
          {unset.map((user) => (
            <li key={user.id} className="flex items-center gap-3 text-sm">
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{user.name}: no term yet</span>
              <Button type="button" variant="outline" size="sm" aria-label={`Set payout of ${user.name}`} onClick={() => setTarget({ party: { userId: user.id }, name: user.name, term: null })}>
                <Plus /> Set payout
              </Button>
            </li>
          ))}
        </ul>
      )}
      {unsetVendors.length > 0 && (
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-1">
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
      {readsHistory && <PayoutTermHistory requirementId={requirement.id} hideWhenEmpty={!canEdit} />}
      {target && <PayoutTermDialog requirementId={requirement.id} target={target} onClose={() => setTarget(null)} />}
      {settingAll && (
        <SameTermDialog
          requirementId={requirement.id}
          targets={targets}
          recruiters={recruiterCount}
          vendors={vendorCount}
          onClose={() => setSettingAll(false)}
        />
      )}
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
          <TermFieldInputs fields={fields} set={set} />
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

/** The term fields both dialogs share: how the person is paid and the one value of that kind. */
function TermFieldInputs({ fields, set }: { fields: PayoutTermFields; set: (patch: Partial<PayoutTermFields>) => void }) {
  return (
    <>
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
    </>
  );
}

/**
 * "Set for all" (Excel FLOW-014, FLOW-015): one term for every recruiter, every vendor or both on the job, through
 * `PUT /requirements/:id/payout-terms/same`. The form checks the term with the same `payoutTermError` as one person's
 * term, then asks to confirm, because it replaces the terms they have now.
 */
function SameTermDialog({
  requirementId,
  targets,
  recruiters,
  vendors,
  onClose,
}: {
  requirementId: string;
  targets: { value: SameTermTarget; label: string }[];
  recruiters: number;
  vendors: number;
  onClose: () => void;
}) {
  const save = useSetSamePayoutTerm(requirementId);
  const [applyTo, setApplyTo] = useState<SameTermTarget>(targets[0]?.value ?? "RECRUITERS");
  const [fields, setFields] = useState<PayoutTermFields>(fieldsOfTerm(null));
  const [problem, setProblem] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<{ text: string; body: Parameters<typeof save.mutate>[0] } | null>(null);
  const set = (patch: Partial<PayoutTermFields>) => setFields((f) => ({ ...f, ...patch }));

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = termBodyOfFields(fields);
    if ("error" in result) {
      setProblem(result.error);
      return;
    }
    setProblem(null);
    setConfirming({ text: sameTermConfirmText(applyTo, recruiters, vendors, result.body), body: { ...result.body, applyTo } });
  };

  const onConfirm = () => {
    if (!confirming) return;
    save.mutate(confirming.body, {
      onSuccess: (out) => {
        toast.success(`Payout set for all ${out.updated}.`);
        onClose();
      },
      // The error shows in the form under the fields.
      onError: () => setConfirming(null),
    });
  };

  if (confirming) {
    return (
      <ConfirmDialog
        open
        onOpenChange={(open) => !open && setConfirming(null)}
        description={confirming.text}
        confirmLabel="Set for all"
        pendingLabel="Saving…"
        pending={save.isPending}
        onConfirm={onConfirm}
      />
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Set one payout for all</DialogTitle>
          <DialogDescription>Everyone you pick gets the same term on this job. Only they and Managers see it.</DialogDescription>
        </DialogHeader>
        <Form error={save.error} onSubmit={onSubmit} className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <Field id="apply-to" label="Who">
            <Select value={applyTo} onValueChange={(v) => setApplyTo(targets.find((t) => t.value === v)?.value ?? applyTo)}>
              <SelectTrigger id="apply-to" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {targets.map((t) => (
                  <SelectItem key={t.value} value={t.value}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <TermFieldInputs fields={fields} set={set} />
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
            <Button type="submit">Continue</Button>
          </DialogFooter>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Who set, changed or cleared a payout term on this job, newest first, server-paginated (the shape of
 * `RequirementChanges`). The Owner and Managers read every term's history, a Recruiter only their own; it never holds a
 * margin or the client fee.
 */
function PayoutTermHistory({ requirementId, hideWhenEmpty }: { requirementId: string; hideWhenEmpty: boolean }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = usePayoutTermChanges(requirementId, page);
  if (hideWhenEmpty && data?.total === 0) return null;
  return (
    <section aria-labelledby="payout-term-history" className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <h4 id="payout-term-history" className="text-overline text-muted-foreground uppercase">
        Payout history
      </h4>
      {error ? (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      ) : isPending ? (
        <Skeleton className="h-12" />
      ) : data.items.length === 0 ? (
        <p className="text-xs text-muted-foreground">No payout changes yet. Each set, change or clear will show here.</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((change) => (
              <li key={change.id} className="grid gap-0.5 rounded-md border px-3 py-2 text-xs">
                <span className="font-medium">
                  {change.user?.name ?? change.vendor?.name ?? "Someone no longer listed"}
                  {change.vendor && <span className="font-normal text-muted-foreground"> · Vendor</span>}
                </span>
                <span className="tabular break-words">{payoutTermChangeText(change)}</span>
                <span className="text-muted-foreground">
                  {change.changedBy.name} · {formatDateTimeWithYear(change.createdAt)}
                </span>
              </li>
            ))}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
    </section>
  );
}
