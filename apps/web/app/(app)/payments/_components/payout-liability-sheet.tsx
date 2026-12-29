"use client";

import {
  MAX_LIABILITY_NOTE,
  VENDOR_LIABILITY_REASONS,
  VENDOR_LIABILITY_REASON_LABEL,
  VENDOR_LIABILITY_RULE_LABEL,
  VENDOR_LIABILITY_STATUS_LABEL,
  type VendorLiabilityReason,
} from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { vendorPayoutCode } from "@/lib/codes";
import { formatBusinessDate, kolkataDay, todayInIndia } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { mutateThen } from "@/lib/mutate-then";
import { useCan } from "@/lib/permissions";
import { useLiabilityStep, useNetClawback, usePayoutLedger, useRecordLiability, useVendorPayoutList, type PayoutLiability, type VendorPayout } from "./queries";

const TONE: Record<PayoutLiability["status"], Tone> = { PROPOSED: "warning", APPROVED: "danger", REJECTED: "neutral" };

/**
 * The replacement liability of one vendor payout (T-851, F-118, D-351 to D-353): the cases recorded against it, what each
 * holds back from what is still owed and what is left to take back from the vendor. Accounts and the Owner record and
 * mark a claw-back recovered; the Owner and Managers approve or reject. Every amount is the API's.
 */
export function PayoutLiabilitySheet({ payout, canRecord, canDecide, onOpenChange }: { payout: VendorPayout | null; canRecord: boolean; canDecide: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={payout !== null} onOpenChange={onOpenChange}>
      <SheetContent size="lg">
        <SheetHeader>
          <SheetTitle>Replacement liability</SheetTitle>
          <SheetDescription>What the vendor owes back when a placed candidate leaves inside the replacement period.</SheetDescription>
        </SheetHeader>
        {payout && <Body key={payout.id} payout={payout} canRecord={canRecord} canDecide={canDecide} />}
      </SheetContent>
    </Sheet>
  );
}

function Body({ payout, canRecord, canDecide }: { payout: VendorPayout; canRecord: boolean; canDecide: boolean }) {
  const { data, isPending, error } = usePayoutLedger(payout.id);
  const live = data?.liabilities.some((l) => l.status !== "REJECTED") ?? false;
  return (
    <SheetBody className="gap-5">
      <div className="grid gap-1 rounded-md border bg-primary-soft px-3 py-2 text-sm">
        <span className="min-w-0 truncate font-medium">{payout.vendor.name}</span>
        <span className="text-xs text-muted-foreground">
          <span className="font-mono">{vendorPayoutCode(payout.code)}</span> · {payout.candidate.name} · joined {formatBusinessDate(payout.joiningDate)}
          {payout.replacementEndsOn && ` · replacement period to ${formatBusinessDate(payout.replacementEndsOn)}`}
        </span>
      </div>
      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <Skeleton className="h-24" />
      ) : (
        <>
          {data.liabilities.length === 0 && <p className="text-sm text-muted-foreground">No liability recorded.</p>}
          <ul className="grid gap-3">
            {data.liabilities.map((l) => (
              <LiabilityCard key={l.id} liability={l} payout={payout} canDecide={canDecide} />
            ))}
          </ul>
          {canRecord && !live && payout.status !== "CANCELLED" && <RecordForm payout={payout} />}
        </>
      )}
    </SheetBody>
  );
}

function LiabilityCard({ liability: l, payout, canDecide }: { liability: PayoutLiability; payout: VendorPayout; canDecide: boolean }) {
  const canRecover = useCan("vendor_recoveries", "edit");
  const step = useLiabilityStep();
  const [note, setNote] = useState("");
  const run = (which: "approve" | "reject" | "recover") => {
    if (which === "reject" && !note.trim()) {
      toast.error("Give a reason to reject.");
      return;
    }
    step.mutate(
      { id: l.id, step: which, note: note.trim() || undefined },
      { onSuccess: () => toast.success(which === "approve" ? "Liability approved." : which === "reject" ? "Liability rejected." : "Claw-back marked as recovered."), onError: (e) => toast.error(e.message) },
    );
  };
  return (
    <li className="grid gap-2 rounded-md border px-3 py-3 text-sm">
      <span className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="tabular text-base font-semibold">{formatPaise(l.amountPaise)}</span>
        <StatusBadge tone={TONE[l.status]}>{VENDOR_LIABILITY_STATUS_LABEL[l.status]}</StatusBadge>
      </span>
      <span className="text-xs whitespace-normal text-muted-foreground">
        {VENDOR_LIABILITY_REASON_LABEL[l.reason]} on {formatBusinessDate(l.droppedOn)}, day {l.daysServed} of {l.periodDays} · {VENDOR_LIABILITY_RULE_LABEL[l.rule]} · recorded by {l.recordedBy.name}
      </span>
      {l.note && <span className="text-xs whitespace-normal">{l.note}</span>}
      {l.decidedBy && (
        <span className="text-xs whitespace-normal text-muted-foreground">
          {l.status === "APPROVED" ? "Approved" : "Rejected"} by {l.decidedBy.name}
          {l.decisionNote && `: ${l.decisionNote}`}
        </span>
      )}
      {l.status === "APPROVED" && (
        <span className="text-xs text-muted-foreground tabular">
          {formatPaise(l.reducedPaise ?? 0)} held back from what was owed · {formatPaise(l.clawbackPaise ?? 0)} to take back
          {l.recoveredAt && ` · recovered ${formatBusinessDate(kolkataDay(l.recoveredAt))} by ${l.recoveredBy?.name ?? "someone"}`}
        </span>
      )}
      {l.status === "APPROVED" && l.offsets.length > 0 && (
        <div className="grid gap-1 rounded-md border p-2" aria-label="Claw-back offsets">
          <span className="text-xs font-medium">Netted into later payouts</span>
          <ul className="grid gap-1">
            {l.offsets.map((o) => (
              <li key={o.id} className="text-xs text-muted-foreground tabular whitespace-normal">
                {vendorPayoutCode(o.payoutCode)} · {formatPaise(o.offsetPaise)} taken · {formatPaise(o.balanceAfterPaise)} left · {formatBusinessDate(kolkataDay(o.at))} · {o.by.name}
              </li>
            ))}
          </ul>
        </div>
      )}
      {l.status === "APPROVED" && (l.clawbackPaise ?? 0) > 0 && (
        <span className="text-xs tabular">{l.remainingPaise > 0 ? `${formatPaise(l.remainingPaise)} still to recover` : "Nothing left to recover"}</span>
      )}
      {canRecover && l.status === "APPROVED" && l.remainingPaise > 0 && !l.recoveredAt && <NetForm liability={l} payout={payout} />}
      {((canDecide && l.status === "PROPOSED") || (canRecover && l.status === "APPROVED" && l.remainingPaise > 0 && !l.recoveredAt)) && (
        <div className="grid gap-2">
          <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={MAX_LIABILITY_NOTE} placeholder={l.status === "PROPOSED" ? "Note (required to reject)" : "Note, for example the refund reference"} aria-label="Note" autoComplete="off" />
          <div className="flex flex-wrap justify-end gap-2">
            {canDecide && l.status === "PROPOSED" && (
              <>
                <Button type="button" variant="outline" size="sm" disabled={step.isPending} onClick={() => run("reject")}>
                  Reject
                </Button>
                <Button type="button" size="sm" disabled={step.isPending} onClick={() => run("approve")}>
                  Approve
                </Button>
              </>
            )}
            {canRecover && l.status === "APPROVED" && (
              <Button type="button" size="sm" disabled={step.isPending} onClick={() => run("recover")}>
                Mark claw-back recovered
              </Button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

function RecordForm({ payout }: { payout: VendorPayout }) {
  const record = useRecordLiability();
  const [reason, setReason] = useState<VendorLiabilityReason>("DROPOUT");
  const today = todayInIndia();
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void mutateThen(
      record,
      { id: payout.id, body: { reason, droppedOn: String(form.get("droppedOn") ?? ""), note: String(form.get("note") ?? "").trim() || null } },
      { onSuccess: () => toast.success("Liability recorded. It waits for approval.") },
    );
  };
  return (
    <Form error={record.error} className="grid gap-3 rounded-md border p-3" onSubmit={onSubmit} aria-label="Record a liability">
      <h3 className="text-overline uppercase">Record a liability</h3>
      <Field id="liability-reason" name="reason" label="Why" required>
        <Select value={reason} onValueChange={(v) => setReason(VENDOR_LIABILITY_REASONS.find((r) => r === v) ?? "DROPOUT")}>
          <SelectTrigger id="liability-reason" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {VENDOR_LIABILITY_REASONS.map((r) => (
              <SelectItem key={r} value={r}>
                {VENDOR_LIABILITY_REASON_LABEL[r]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id="liability-day" name="droppedOn" label="Day they left" required hint="A dropout owes the share of the replacement period not served; a replacement owes the whole payout.">
        <Input id="liability-day" name="droppedOn" type="date" required min={payout.joiningDate} max={today} defaultValue={today} />
      </Field>
      <Field id="liability-note" name="note" label="Note">
        <Input id="liability-note" name="note" maxLength={MAX_LIABILITY_NOTE} autoComplete="off" />
      </Field>
      <FormErrorNote />
      <Button type="submit" className="justify-self-end" disabled={record.isPending}>
        {record.isPending ? "Saving…" : "Record liability"}
      </Button>
    </Form>
  );
}

/** Picks one of the vendor's other due payouts to take what fits of an open claw-back off; the rest carries forward (T-2303, D-22303). The API checks the rest. */
function NetForm({ liability: l, payout }: { liability: PayoutLiability; payout: VendorPayout }) {
  const net = useNetClawback();
  const [target, setTarget] = useState("");
  const due = useVendorPayoutList({ vendorId: payout.vendor.id, status: "DUE", pageSize: 50 });
  const options = (due.data?.items ?? []).filter((p) => p.id !== payout.id && p.outstandingPaise > 1);
  const chosen = options.find((p) => p.id === target);
  const takes = chosen ? Math.min(l.remainingPaise, chosen.outstandingPaise - 1) : 0;
  return (
    <div className="grid gap-2 rounded-md border bg-primary-soft p-2">
      <span className="text-xs text-muted-foreground">Or take it off a later payout of this vendor as an adjustment. What does not fit carries forward to the next one.</span>
      <div className="flex flex-wrap items-center gap-2">
        <Select value={target} onValueChange={setTarget}>
          <SelectTrigger className="min-w-0 flex-1" aria-label="Payout to net against">
            <SelectValue placeholder={options.length === 0 ? "No other due payout to take it" : "Choose a due payout"} />
          </SelectTrigger>
          <SelectContent>
            {options.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {vendorPayoutCode(p.code)} · owes {formatPaise(p.outstandingPaise)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!target || net.isPending}
          onClick={() => void mutateThen(net, { id: l.id, payoutId: target }, { onSuccess: (r) => toast.success(r.remainingPaise > 0 ? `Netted. ${formatPaise(r.remainingPaise)} carries forward.` : "Claw-back netted and cleared."), onError: (e) => toast.error(e.message) })}
        >
          Net into payout
        </Button>
      </div>
      {chosen && (
        <span className="text-xs text-muted-foreground tabular">
          Will take {formatPaise(takes)}
          {l.remainingPaise > takes ? `, ${formatPaise(l.remainingPaise - takes)} carries forward.` : ", clearing the claw-back."}
        </span>
      )}
    </div>
  );
}
