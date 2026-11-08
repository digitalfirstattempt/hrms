"use client";

import {
  CLIENT_AGREEMENT_HEADCOUNT_MAX,
  CLIENT_AGREEMENT_KIND_LABEL,
  CLIENT_AGREEMENT_KINDS,
  CLIENT_AGREEMENT_STATUS_LABEL,
  CLIENT_AGREEMENT_STATUSES,
  CLIENT_AGREEMENT_TITLE_MAX,
} from "@fa/shared";
import { useState } from "react";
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

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const body = {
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
