"use client";

import {
  AGREEMENT_FEE_MODELS,
  AGREEMENT_SERVICE_TYPE_LABEL,
  AGREEMENT_SERVICE_TYPES,
  CLIENT_AGREEMENT_HEADCOUNT_MAX,
  CLIENT_COMMERCIAL_MODEL_LABEL,
  STAFFING_FEE_BASE_LABEL,
  STAFFING_FEE_BASES,
  agreementFeeModelError,
  canSeeClientFee,
  type AgreementFeeModel,
  type AgreementServiceType,
  type StaffingFeeBase,
  CLIENT_AGREEMENT_KIND_LABEL,
  CLIENT_AGREEMENT_KINDS,
  CLIENT_AGREEMENT_STATUS_LABEL,
  CLIENT_AGREEMENT_STATUSES,
  CLIENT_AGREEMENT_TITLE_MAX,
} from "@fa/shared";
import { useState } from "react";
import { basisPointsToPercentInput, paiseToRupeeInput, percentInputToBasisPoints, rupeeInputToPaise } from "@/lib/money";
import { useCurrentUser } from "@/lib/session";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCreateAgreement, useUpdateAgreement, type ClientAgreement } from "./agreement-queries";

/** Add (`agreement` null) or edit an agreement's record, inline in the client sheet. Files are added from the list. */
export function AgreementForm({ clientId, agreement, onDone }: { clientId: string; agreement: ClientAgreement | null; onDone: () => void }) {
  const create = useCreateAgreement(clientId);
  const update = useUpdateAgreement(clientId);
  const save = agreement ? update : create;
  const [kind, setKind] = useState(agreement?.kind ?? "MSA");
  const [status, setStatus] = useState(agreement?.status ?? "DRAFT");
  // Fee terms are for the roles that may see client rates; a TL never gets the fields (D-1762, D-1913).
  const me = useCurrentUser();
  const showFees = me !== null && canSeeClientFee(me.role);
  const [serviceType, setServiceType] = useState<AgreementServiceType | "">(agreement?.serviceType ?? "");
  const [model, setModel] = useState<AgreementFeeModel | "">(agreement?.commercialModel ?? "");
  const [feeBase, setFeeBase] = useState<StaffingFeeBase | "">(agreement?.feeBase ?? "");
  const [feeProblem, setFeeProblem] = useState<string | null>(null);
  const models = AGREEMENT_FEE_MODELS.filter((m) => serviceType === "" || agreementFeeModelError(serviceType, m) === null);
  const flat = model === "FLAT" || model === "PER_HEAD" || model === "RETAINER";
  const percent = model === "PERCENT_OF_CTC" || model === "MARKUP" || model === "COST_PLUS";
  const staffingBase = model === "MARKUP" || model === "COST_PLUS";

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    let fees = {};
    if (showFees) {
      const feePaise = flat ? rupeeInputToPaise(text("feePaise")) : null;
      const feeBasisPoints = percent ? percentInputToBasisPoints(text("feePercent")) : null;
      const minFeePaise = model === "" ? null : rupeeInputToPaise(text("minFeePaise"));
      if (feePaise === undefined || minFeePaise === undefined || (percent && feeBasisPoints === null)) {
        setFeeProblem(percent && feeBasisPoints === null ? "Enter the percentage with at most two decimals." : "Enter the amount in rupees, with at most two decimals.");
        return;
      }
      setFeeProblem(null);
      fees = {
        serviceType: serviceType === "" ? null : serviceType,
        commercialModel: model === "" ? null : model,
        feePaise,
        feeBasisPoints,
        minFeePaise,
        feeBase: staffingBase && feeBase !== "" ? feeBase : null,
      };
    }
    const body = {
      ...fees,
      kind,
      status,
      title: text("title"),
      effectiveOn: text("effectiveOn"),
      expiresOn: text("expiresOn") || null,
      committedHeadcount: text("committedHeadcount") === "" ? null : Number(text("committedHeadcount")),
    };
    const onSuccess = (saved: ClientAgreement) => {
      toast.success(agreement ? `${saved.title} updated.` : `${saved.title} added.`);
      onDone();
    };
    if (agreement) update.mutate({ id: agreement.id, body }, { onSuccess });
    else create.mutate(body, { onSuccess });
  };

  return (
    <Form error={save.error} onSubmit={onSubmit} aria-label={agreement ? `Edit ${agreement.title}` : "Add agreement"} className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
        <Field id="agreement-kind" name="kind" label="Kind" required>
          <Select value={kind} onValueChange={(v) => setKind(CLIENT_AGREEMENT_KINDS.find((k) => k === v) ?? "MSA")}>
            <SelectTrigger id="agreement-kind" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CLIENT_AGREEMENT_KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {CLIENT_AGREEMENT_KIND_LABEL[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field id="agreement-status" name="status" label="Status" required>
          <Select value={status} onValueChange={(v) => setStatus(CLIENT_AGREEMENT_STATUSES.find((s) => s === v) ?? "DRAFT")}>
            <SelectTrigger id="agreement-status" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CLIENT_AGREEMENT_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {CLIENT_AGREEMENT_STATUS_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <Field id="agreement-title" name="title" label="Title" required>
        <Input id="agreement-title" name="title" required maxLength={CLIENT_AGREEMENT_TITLE_MAX} defaultValue={agreement?.title} placeholder="Master services agreement 2026" autoComplete="off" />
      </Field>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
        <Field id="agreement-effectiveOn" name="effectiveOn" label="Effective from" required>
          <Input id="agreement-effectiveOn" name="effectiveOn" type="date" required defaultValue={agreement?.effectiveOn ?? ""} />
        </Field>
        <Field id="agreement-expiresOn" name="expiresOn" label="Expires on">
          <Input id="agreement-expiresOn" name="expiresOn" type="date" defaultValue={agreement?.expiresOn ?? ""} />
        </Field>
      </div>
      <Field id="agreement-committedHeadcount" name="committedHeadcount" label="Committed headcount" hint="People this agreement commits to keeping deployed. Leave empty for no commitment.">
        <Input id="agreement-committedHeadcount" name="committedHeadcount" type="number" inputMode="numeric" min={1} max={CLIENT_AGREEMENT_HEADCOUNT_MAX} step={1} defaultValue={agreement?.committedHeadcount ?? ""} />
      </Field>
      {showFees && (
        <fieldset className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-lg border p-3">
          <legend className="px-1 text-xs text-muted-foreground">Contract pricing</legend>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
            <Field id="agreement-serviceType" name="serviceType" label="Service type" hint="The one service this agreement covers.">
              <Select
                value={serviceType === "" ? "none" : serviceType}
                onValueChange={(v) => {
                  const next = AGREEMENT_SERVICE_TYPES.find((t) => t === v) ?? "";
                  setServiceType(next);
                  if (model !== "" && agreementFeeModelError(next === "" ? null : next, model) !== null) setModel("");
                }}
              >
                <SelectTrigger id="agreement-serviceType" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Not set</SelectItem>
                  {AGREEMENT_SERVICE_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>
                      {AGREEMENT_SERVICE_TYPE_LABEL[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id="agreement-commercialModel" name="commercialModel" label="Fee model">
              <Select value={model === "" ? "none" : model} onValueChange={(v) => setModel(AGREEMENT_FEE_MODELS.find((m) => m === v) ?? "")}>
                <SelectTrigger id="agreement-commercialModel" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No fee terms</SelectItem>
                  {(serviceType === "" ? AGREEMENT_FEE_MODELS : models).map((m) => (
                    <SelectItem key={m} value={m}>
                      {CLIENT_COMMERCIAL_MODEL_LABEL[m]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          {model !== "" && (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
              {flat && (
                <Field id="agreement-feePaise" name="feePaise" label="Fee (₹)" required>
                  <Input id="agreement-feePaise" name="feePaise" inputMode="decimal" required defaultValue={agreement?.feePaise != null ? paiseToRupeeInput(agreement.feePaise) : ""} />
                </Field>
              )}
              {percent && (
                <Field id="agreement-feePercent" name="feePercent" label="Percentage" required>
                  <Input id="agreement-feePercent" name="feePercent" inputMode="decimal" required defaultValue={agreement?.feeBasisPoints != null ? basisPointsToPercentInput(agreement.feeBasisPoints) : ""} />
                </Field>
              )}
              {staffingBase && (
                <Field id="agreement-feeBase" name="feeBase" label="Percentage of" required>
                  <Select value={feeBase === "" ? undefined : feeBase} onValueChange={(v) => setFeeBase(STAFFING_FEE_BASES.find((b) => b === v) ?? "")}>
                    <SelectTrigger id="agreement-feeBase" className="w-full">
                      <SelectValue placeholder="Choose" />
                    </SelectTrigger>
                    <SelectContent>
                      {STAFFING_FEE_BASES.map((b) => (
                        <SelectItem key={b} value={b}>
                          {STAFFING_FEE_BASE_LABEL[b]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
              <Field id="agreement-minFeePaise" name="minFeePaise" label="Minimum fee (₹)" hint="Optional.">
                <Input id="agreement-minFeePaise" name="minFeePaise" inputMode="decimal" defaultValue={agreement?.minFeePaise != null ? paiseToRupeeInput(agreement.minFeePaise) : ""} />
              </Field>
            </div>
          )}
          {feeProblem && <p role="alert" className="text-sm text-destructive">{feeProblem}</p>}
          <p className="text-xs text-muted-foreground">An active agreement with fee terms prices its service from the first day it covers. When two cover a month, the later effective date wins.</p>
        </fieldset>
      )}
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={save.isPending}>
          {save.isPending ? "Saving…" : agreement ? "Save agreement" : "Add agreement"}
        </Button>
      </div>
    </Form>
  );
}
