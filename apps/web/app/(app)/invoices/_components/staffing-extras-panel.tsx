"use client";

import {
  STAFFING_EXTRA_KIND_LABEL,
  STAFFING_EXTRA_KINDS,
  STAFFING_EXTRA_NOTE_MAX,
  STAFFING_EXTRA_STATUS_LABEL,
  STAFFING_EXTRA_TEXT_MAX,
  STAFFING_EXTRA_TREATMENT_LABEL,
  STAFFING_EXTRA_TREATMENTS,
  staffingExtraStart,
  staffingExtraTreatmentError,
  type StaffingExtraKind,
  type StaffingExtraStatus,
  type StaffingExtraTreatment,
} from "@fa/shared";
import { Check, Plus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBusinessDate, formatMonth } from "@/lib/datetime";
import { formatRate } from "@/lib/percent";
import { basisPointsToPercentInput, formatPaise, percentInputToBasisPoints, rupeeInputToPaise } from "@/lib/money";
import { useCan } from "@/lib/permissions";
import {
  EXTRAS_PAGE_SIZE,
  useApproveExtra,
  useCancelExtra,
  useClearExtraDefault,
  useExtraDefaults,
  useRecordExtra,
  useSaveExtraDefault,
  useStaffingExtras,
  type StaffingExtra,
} from "./staffing-extras-queries";

const TONE: Record<StaffingExtraStatus, Tone> = { PENDING: "warning", CLIENT_APPROVED: "success", CANCELLED: "neutral" };

const treatmentText = (e: StaffingExtra) =>
  e.treatment === "MARKUP" && e.markupBasisPoints !== null
    ? `${STAFFING_EXTRA_TREATMENT_LABEL.MARKUP} ${formatRate(e.markupBasisPoints)}`
    : STAFFING_EXTRA_TREATMENT_LABEL.PASS_THROUGH;

function RecordForm({ clientId, month, onDone }: { clientId: string; month: string; onDone: () => void }) {
  const record = useRecordExtra(clientId);
  const defaults = useExtraDefaults(clientId);
  const saveDefault = useSaveExtraDefault(clientId);
  const clearDefault = useClearExtraDefault(clientId);
  const canSetDefault = useCan("staffing_extras", "edit");
  const [kind, setKind] = useState<StaffingExtraKind>("OVERTIME");
  // What the person changed for this kind; until then the form shows the client's default for it (T-1201, D-964).
  const [edited, setEdited] = useState<{ kind: StaffingExtraKind; treatment: StaffingExtraTreatment; markup: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saveAsDefault, setSaveAsDefault] = useState(false);
  const [pureAgentTicked, setPureAgentTicked] = useState(false);
  const rows = defaults.data?.items ?? [];
  const saved = rows.find((d) => d.kind === kind) ?? null;
  const start = staffingExtraStart(kind, rows);
  const startMarkup = start.markupBasisPoints === null ? "" : basisPointsToPercentInput(start.markupBasisPoints);
  const own = edited?.kind === kind ? edited : null;
  const treatment = own?.treatment ?? start.treatment;
  const markup = own?.markup ?? startMarkup;
  // Only a reimbursement billed at cost can be a pure agent's, outside GST value (D-1135).
  const canBePureAgent = kind === "REIMBURSEMENT" && treatment === "PASS_THROUGH";
  const pureAgent = canBePureAgent && pureAgentTicked;
  const change = (patch: { treatment?: StaffingExtraTreatment; markup?: string }) =>
    setEdited({ kind, treatment: patch.treatment ?? treatment, markup: patch.markup ?? markup });

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const cost = rupeeInputToPaise(String(data.get("cost") ?? ""));
    if (!cost) return setProblem("Enter the amount in rupees, above zero.");
    const markupBasisPoints = treatment === "MARKUP" ? percentInputToBasisPoints(markup.trim()) : null;
    const error = staffingExtraTreatmentError({ treatment, markupBasisPoints });
    if (error) return setProblem(error);
    setProblem(null);
    record.mutate(
      { month, kind, description: String(data.get("description") ?? "").trim(), costPaise: cost, treatment, markupBasisPoints, pureAgent },
      {
        onSuccess: () => {
          if (saveAsDefault) {
            saveDefault.mutate(
              { kind, treatment, markupBasisPoints },
              { onSuccess: () => toast.success(`${STAFFING_EXTRA_KIND_LABEL[kind]} default saved for this client.`) },
            );
          }
          toast.success("Amount recorded. Add the client's approval before it can be billed.");
          onDone();
        },
      },
    );
  };

  return (
    <Form error={record.error} onSubmit={onSubmit} aria-label="Record an amount" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1">
          <span className="text-sm font-medium">What</span>
          <Select
            value={kind}
            onValueChange={(v) => {
              const next = STAFFING_EXTRA_KINDS.find((k) => k === v);
              if (!next) return;
              setKind(next);
              setSaveAsDefault(false);
            }}
          >
            <SelectTrigger aria-label="Kind" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STAFFING_EXTRA_KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {STAFFING_EXTRA_KIND_LABEL[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Field id="extra-cost" name="cost" label="Cost (₹)" required hint="What it cost, before markup and GST.">
          <Input id="extra-cost" name="cost" inputMode="decimal" required />
        </Field>
      </div>
      <Field id="extra-description" name="description" label="Description" required>
        <Input id="extra-description" name="description" required maxLength={STAFFING_EXTRA_TEXT_MAX} placeholder="e.g. night shift hours, 12 people" />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1">
          <span className="text-sm font-medium">Billed</span>
          <Select
            value={treatment}
            onValueChange={(v) => {
              const next = STAFFING_EXTRA_TREATMENTS.find((t) => t === v);
              if (next) change({ treatment: next });
            }}
          >
            <SelectTrigger aria-label="Treatment" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STAFFING_EXTRA_TREATMENTS.map((t) => (
                <SelectItem key={t} value={t}>
                  {STAFFING_EXTRA_TREATMENT_LABEL[t]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {treatment === "MARKUP" && (
          <Field id="extra-markup" name="markup" label="Markup (%)" required hint="0.01 to 100, on the cost.">
            <Input id="extra-markup" name="markup" inputMode="decimal" required value={markup} onChange={(e) => change({ markup: e.target.value })} />
          </Field>
        )}
      </div>
      {canBePureAgent && (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-primary"
            checked={pureAgentTicked}
            onChange={(e) => setPureAgentTicked(e.target.checked)}
          />
          <span>
            Billed as a pure agent, without GST
            <span className="block text-xs text-muted-foreground">
              Tick only when we paid this for the client, in their name, and bill exactly what we paid. It is listed on the invoice without GST.
            </span>
          </span>
        </label>
      )}
      {canSetDefault && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <label className="flex items-center gap-2">
            <input type="checkbox" className="size-4 accent-primary" checked={saveAsDefault} onChange={(e) => setSaveAsDefault(e.target.checked)} />
            Use this as the client&apos;s default for {STAFFING_EXTRA_KIND_LABEL[kind].toLowerCase()}
          </label>
          {saved && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={clearDefault.isPending}
              onClick={() =>
                clearDefault.mutate(kind, {
                  onSuccess: () => {
                    setEdited(null);
                    toast.success(`${STAFFING_EXTRA_KIND_LABEL[kind]} default cleared.`);
                  },
                })
              }
            >
              Clear saved default
            </Button>
          )}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        The treatment is kept on the invoice line and does not change later. GST applies to the whole line, the same as the rest of the invoice, unless it is billed as a pure agent.
      </p>
      {problem && (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      )}
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Close
        </Button>
        <Button type="submit" size="sm" disabled={record.isPending}>
          {record.isPending ? "Saving…" : "Record amount"}
        </Button>
      </div>
    </Form>
  );
}

function ApproveForm({ clientId, extra, onDone }: { clientId: string; extra: StaffingExtra; onDone: () => void }) {
  const approve = useApproveExtra(clientId);
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    approve.mutate(
      {
        id: extra.id,
        body: {
          approverName: String(data.get("approverName") ?? "").trim(),
          approvedOn: String(data.get("approvedOn") ?? ""),
          note: String(data.get("note") ?? "").trim(),
        },
      },
      {
        onSuccess: () => {
          toast.success("Client approval recorded.");
          onDone();
        },
      },
    );
  };
  return (
    <Form error={approve.error} onSubmit={onSubmit} aria-label="Client approval" className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-xl border bg-muted/40 p-3">
      <Field id={`approver-${extra.id}`} name="approverName" label="Who at the client approved" required>
        <Input id={`approver-${extra.id}`} name="approverName" required maxLength={120} autoFocus />
      </Field>
      <Field id={`approved-${extra.id}`} name="approvedOn" label="Approved on" required>
        <Input id={`approved-${extra.id}`} name="approvedOn" type="date" required />
      </Field>
      <Field id={`note-${extra.id}`} name="note" label="How (email, signed sheet)" required>
        <Input id={`note-${extra.id}`} name="note" required maxLength={STAFFING_EXTRA_NOTE_MAX} />
      </Field>
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Close
        </Button>
        <Button type="submit" size="sm" disabled={approve.isPending}>
          {approve.isPending ? "Saving…" : "Save approval"}
        </Button>
      </div>
    </Form>
  );
}

function CancelForm({ clientId, extra, onDone }: { clientId: string; extra: StaffingExtra; onDone: () => void }) {
  const cancel = useCancelExtra(clientId);
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
    cancel.mutate(
      { id: extra.id, reason },
      {
        onSuccess: () => {
          toast.success("Amount cancelled.");
          onDone();
        },
      },
    );
  };
  return (
    <Form error={cancel.error} onSubmit={onSubmit} aria-label="Cancel amount" className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-xl border bg-muted/40 p-3">
      <Field id={`cancel-${extra.id}`} name="reason" label="Why cancel" required>
        <Input id={`cancel-${extra.id}`} name="reason" required autoFocus maxLength={STAFFING_EXTRA_NOTE_MAX} />
      </Field>
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Keep it
        </Button>
        <Button type="submit" size="sm" disabled={cancel.isPending}>
          {cancel.isPending ? "Saving…" : "Cancel amount"}
        </Button>
      </div>
    </Form>
  );
}

function Row({ clientId, extra }: { clientId: string; extra: StaffingExtra }) {
  const canApprove = useCan("staffing_extras", "approve");
  const canCancel = useCan("staffing_extras", "delete");
  const [step, setStep] = useState<"approve" | "cancel" | null>(null);
  const open = extra.status !== "CANCELLED" && extra.invoice === null;
  return (
    <li className="grid gap-1 rounded-md border px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          {STAFFING_EXTRA_KIND_LABEL[extra.kind]}
          {extra.employee && ` · ${extra.employee.name}`}
        </span>
        <StatusBadge tone={TONE[extra.status]}>{STAFFING_EXTRA_STATUS_LABEL[extra.status]}</StatusBadge>
      </div>
      <p className="break-words">{extra.description}</p>
      <p className="tabular text-muted-foreground">
        Cost {formatPaise(extra.costPaise)} · {treatmentText(extra)}
        {extra.pureAgent && " · pure agent, no GST"}
        {extra.markupPaise > 0 && ` (${formatPaise(extra.markupPaise)})`} · bills {formatPaise(extra.billedPaise)}
      </p>
      {extra.approverName && extra.approvedOn && (
        <p className="break-words text-muted-foreground">
          Approved by {extra.approverName} on {formatBusinessDate(extra.approvedOn)}: {extra.approvalNote}
        </p>
      )}
      {extra.status === "CANCELLED" && <p className="break-words text-muted-foreground">Cancelled: {extra.cancelReason}</p>}
      {extra.invoice && <p className="text-muted-foreground">Billed on invoice {extra.invoice.number}.</p>}
      {open && step === null && (
        <div className="flex flex-wrap gap-2">
          {canApprove && extra.status === "PENDING" && (
            <Button type="button" variant="outline" size="sm" onClick={() => setStep("approve")}>
              <Check /> Client approved
            </Button>
          )}
          {canCancel && (
            <Button type="button" variant="ghost" size="sm" onClick={() => setStep("cancel")}>
              <X /> Cancel
            </Button>
          )}
        </div>
      )}
      {open && step === "approve" && <ApproveForm clientId={clientId} extra={extra} onDone={() => setStep(null)} />}
      {open && step === "cancel" && <CancelForm clientId={clientId} extra={extra} onDone={() => setStep(null)} />}
    </li>
  );
}

/**
 * The chosen client and month's overtime, incentives and reimbursements (T-906, F-173, D-387 to D-389): record an amount
 * with how it is billed, note the client's approval, cancel it. Only client-approved, unbilled amounts reach the invoice
 * preview. The API checks every rule; this only collects the input.
 */
export function StaffingExtrasPanel({ clientId, month }: { clientId: string; month: string }) {
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const canAdd = useCan("staffing_extras", "create");
  const { data, isPending, error } = useStaffingExtras(clientId, month, page);
  return (
    <section aria-label="Overtime, incentives and reimbursements" className="grid grid-cols-[minmax(0,1fr)] content-start gap-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Overtime, incentives and reimbursements</h2>
        {canAdd && !adding && (
          <Button type="button" variant="outline" size="sm" onClick={() => setAdding(true)}>
            <Plus /> Add amount
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        For {formatMonth(month)}. Once the client approves an amount it is billed on this month&apos;s invoice, at cost or with the markup it was recorded with.
      </p>
      {adding && <RecordForm clientId={clientId} month={month} onDone={() => setAdding(false)} />}
      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing recorded for this month.</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((e) => (
              <Row key={e.id} clientId={clientId} extra={e} />
            ))}
          </ul>
          {data.total > EXTRAS_PAGE_SIZE && <Pager page={page} pageSize={EXTRAS_PAGE_SIZE} total={data.total} onPage={setPage} />}
        </>
      )}
    </section>
  );
}
