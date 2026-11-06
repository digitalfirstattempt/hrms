"use client";

import { DEPLOYMENT_PLACE_MAX, DEPLOYMENT_REASON_MAX } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { OptionPicker, useSettledSearch, type PickerOption } from "@/components/patterns/option-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { clientCode } from "@/lib/codes";
import { shiftDay, todayInIndia } from "@/lib/datetime";
import { useDeploymentAgreements, useDeploymentClients, useTransferDeployment, type Deployment } from "./queries";

const NO_CONTRACT = "none";

/**
 * Moves the person to another client or site (F-171, T-904, D-354). The old deployment ends the day before the new
 * one starts, in one API call, so the person always has one active deployment.
 */
export function DeploymentTransferForm({ deployment, onDone }: { deployment: Deployment; onDone: () => void }) {
  const transfer = useTransferDeployment();
  const search = useSettledSearch();
  const clients = useDeploymentClients(search.q);
  const [client, setClient] = useState<PickerOption | null>({ id: deployment.client.id, title: deployment.client.name, detail: clientCode(deployment.client.code) });
  const agreements = useDeploymentAgreements(client?.id ?? null);
  const [agreementId, setAgreementId] = useState(deployment.agreement?.id ?? NO_CONTRACT);
  const [site, setSite] = useState("");
  const [branch, setBranch] = useState("");
  const [department, setDepartment] = useState("");
  const [startsOn, setStartsOn] = useState(todayInIndia() > deployment.startsOn ? todayInIndia() : shiftDay(deployment.startsOn, 1));
  const [reason, setReason] = useState("");

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client) return;
    transfer.mutate(
      { id: deployment.id, body: { clientId: client.id, agreementId: agreementId === NO_CONTRACT ? null : agreementId, site, branch, department, startsOn, reason } },
      {
        onSuccess: () => {
          toast.success(`${deployment.employee.name} transferred to ${client.title}.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={transfer.error} onSubmit={onSubmit} className="grid gap-3 rounded-lg bg-muted/50 p-3">
      <p className="text-sm font-medium">Transfer from {deployment.client.name}</p>
      <OptionPicker
        id="transferClientId"
        label="New client"
        placeholder="Search by client name"
        selected={client}
        onSelect={(option) => {
          setClient(option);
          setAgreementId(NO_CONTRACT);
        }}
        typed={search.typed}
        onType={search.setTyped}
        loadError={clients.error}
        isPending={clients.isPending}
        options={clients.data?.items.map((c) => ({ id: c.id, title: c.name, detail: clientCode(c.code) }))}
        emptyHint="No client matches."
      />
      <Field id="transferAgreementId" label="Contract">
        <Select value={agreementId} onValueChange={setAgreementId} disabled={!client}>
          <SelectTrigger id="transferAgreementId" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_CONTRACT}>No contract</SelectItem>
            {agreements.data?.items.map((a) => (
              <SelectItem key={a.id} value={a.id}>
                {a.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id="transferSite" label="Site" required>
        <Input id="transferSite" name="site" required maxLength={DEPLOYMENT_PLACE_MAX} autoComplete="off" value={site} onChange={(event) => setSite(event.target.value)} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="transferBranch" label="Branch">
          <Input id="transferBranch" name="branch" maxLength={DEPLOYMENT_PLACE_MAX} autoComplete="off" value={branch} onChange={(event) => setBranch(event.target.value)} />
        </Field>
        <Field id="transferDepartment" label="Department">
          <Input id="transferDepartment" name="department" maxLength={DEPLOYMENT_PLACE_MAX} autoComplete="off" value={department} onChange={(event) => setDepartment(event.target.value)} />
        </Field>
        <Field id="transferStartsOn" label="Starts on" required hint={`The current deployment ends the day before.`}>
          <Input id="transferStartsOn" name="startsOn" type="date" required min={shiftDay(deployment.startsOn, 1)} value={startsOn} onChange={(event) => setStartsOn(event.target.value)} />
        </Field>
      </div>
      <Field id="transferReason" label="Reason" required>
        <Textarea id="transferReason" name="reason" rows={2} required maxLength={DEPLOYMENT_REASON_MAX} value={reason} onChange={(event) => setReason(event.target.value)} />
      </Field>
      <FormErrorNote />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!client || transfer.isPending}>
          {transfer.isPending ? "Saving…" : "Transfer"}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </Form>
  );
}
