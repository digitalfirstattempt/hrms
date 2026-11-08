"use client";

import { useState } from "react";
import { DEPOSIT_KINDS, DEPOSIT_KIND_LABEL, DEPOSIT_NOTE_MAX, DEPOSIT_REFERENCE_MAX, DEPOSIT_TITLE_MAX, PAYMENT_METHODS, PAYMENT_METHOD_LABEL, type DepositKind, type PaymentMethod } from "@fa/shared";
import { toast } from "sonner";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { OptionPicker, useSettledSearch, type PickerOption } from "@/components/patterns/option-picker";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { todayInIndia } from "@/lib/datetime";
import { rupeeInputToPaise } from "@/lib/money";
import { useDepositAgreements, useDepositClientOptions, useOpenDeposit } from "./queries";

const NONE = "none";

/** Opens a security deposit or advance with the money first received (`POST /client-deposits`). The API checks scope, the agreement and the date. */
export function OpenDepositForm({ onDone }: { onDone: () => void }) {
  const open = useOpenDeposit();
  const search = useSettledSearch();
  const clients = useDepositClientOptions(search.q);
  const [client, setClient] = useState<PickerOption | null>(null);
  const [kind, setKind] = useState<DepositKind>("SECURITY_DEPOSIT");
  const [agreementId, setAgreementId] = useState(NONE);
  const [method, setMethod] = useState<PaymentMethod | typeof NONE>(NONE);
  const [autoOffset, setAutoOffset] = useState(false);
  const [amountError, setAmountError] = useState<string | null>(null);
  const agreements = useDepositAgreements(client?.id ?? null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client) return;
    const data = new FormData(event.currentTarget);
    const amountPaise = rupeeInputToPaise(String(data.get("amount") ?? ""));
    if (!amountPaise) {
      setAmountError("Enter the amount received in rupees.");
      return;
    }
    setAmountError(null);
    open.mutate(
      {
        clientId: client.id,
        agreementId: agreementId === NONE ? null : agreementId,
        kind,
        title: String(data.get("title") ?? ""),
        amountPaise,
        receivedOn: String(data.get("receivedOn") ?? ""),
        method: method === NONE ? null : method,
        reference: String(data.get("reference") ?? "") || null,
        note: String(data.get("note") ?? "") || null,
        ...(kind === "ADVANCE" ? { autoOffset, expiresOn: autoOffset ? String(data.get("expiresOn") ?? "") || null : null } : {}),
      },
      {
        onSuccess: () => {
          toast.success(`${DEPOSIT_KIND_LABEL[kind]} added.`);
          onDone();
        },
      },
    );
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Add a deposit or advance</DialogTitle>
        <DialogDescription>Record the money a client handed over. Later receipts, offsets and refunds are added to its ledger.</DialogDescription>
      </DialogHeader>
      <Form error={open.error} onSubmit={onSubmit} aria-label="Add deposit" className="grid max-h-[70vh] grid-cols-[minmax(0,1fr)] gap-3 overflow-y-auto p-0.5">
        <OptionPicker
          id="clientId"
          label="Client"
          placeholder="Search by name, city or code"
          selected={client}
          onSelect={(c) => {
            setClient(c);
            setAgreementId(NONE);
          }}
          typed={search.typed}
          onType={search.setTyped}
          loadError={clients.error}
          isPending={clients.isPending}
          options={clients.data?.items.map((c) => ({ id: c.id, title: c.name, detail: [c.industry, c.city].filter(Boolean).join(" · ") || "Client" }))}
          emptyHint="No client matches."
        />
        <Field id="kind" label="Kind" required>
          <Select value={kind} onValueChange={(v) => setKind(v as DepositKind)}>
            <SelectTrigger id="kind" aria-label="Kind">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DEPOSIT_KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {DEPOSIT_KIND_LABEL[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {kind === "ADVANCE" && (
          <div className="grid gap-3 rounded-lg border p-3">
            <label className="flex items-start gap-2 text-sm" htmlFor="autoOffset">
              <input id="autoOffset" type="checkbox" className="mt-0.5 size-4 accent-primary" checked={autoOffset} onChange={(e) => setAutoOffset(e.target.checked)} />
              <span>
                Offset against later staffing invoices
                <span className="block text-xs text-muted-foreground">Each staffing invoice of this client is settled from this advance, oldest first, until it runs out.</span>
              </span>
            </label>
            {autoOffset && (
              <Field id="expiresOn" label="Offset until" hint="Optional. The last day it is offset against an invoice; any balance then stays for a refund.">
                <Input id="expiresOn" name="expiresOn" type="date" />
              </Field>
            )}
          </div>
        )}
        <Field id="title" label="Title" required>
          <Input id="title" name="title" required maxLength={DEPOSIT_TITLE_MAX} placeholder="Staffing deposit, 2026" />
        </Field>
        {client && (
          <Field id="agreementId" label="Contract" hint="Optional. Tie the money to one of this client's agreements.">
            <Select value={agreementId} onValueChange={setAgreementId}>
              <SelectTrigger id="agreementId" aria-label="Contract" {...invalidProps("agreementId", null)}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>No contract</SelectItem>
                {agreements.data?.items.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field id="amount" name="amountPaise" label="Amount received (₹)" required error={amountError}>
            <Input id="amount" name="amount" inputMode="decimal" required />
          </Field>
          <Field id="receivedOn" label="Received on" required>
            <Input id="receivedOn" name="receivedOn" type="date" required max={todayInIndia()} defaultValue={todayInIndia()} />
          </Field>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field id="method" label="Paid by">
            <Select value={method} onValueChange={(v) => setMethod(v as PaymentMethod | typeof NONE)}>
              <SelectTrigger id="method" aria-label="Paid by">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Not stated</SelectItem>
                {PAYMENT_METHODS.map((m) => (
                  <SelectItem key={m} value={m}>
                    {PAYMENT_METHOD_LABEL[m]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field id="reference" label="Reference">
            <Input id="reference" name="reference" maxLength={DEPOSIT_REFERENCE_MAX} placeholder="UTR or cheque number" />
          </Field>
        </div>
        <Field id="note" label="Note">
          <Textarea id="note" name="note" rows={2} maxLength={DEPOSIT_NOTE_MAX} />
        </Field>
        <FormErrorNote />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" disabled={!client || open.isPending}>
            {open.isPending ? "Saving…" : "Add deposit"}
          </Button>
        </DialogFooter>
      </Form>
    </>
  );
}
