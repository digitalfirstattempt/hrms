"use client";

import { DEPLOYMENT_NOTE_MAX, DEPLOYMENT_PLACE_MAX } from "@fa/shared";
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
import { todayInIndia } from "@/lib/datetime";
import { useCreateDeployment, useDeploymentAgreements, useDeploymentClients, useUpdateDeployment, type Deployment } from "./queries";

const NO_CONTRACT = "none";

/**
 * Deploys the person (no `deployment`) or edits a deployment. The client is chosen when deploying
 * and fixed after: to move someone to another client, end the deployment and add a new one. The
 * contract choice lists the chosen client's agreements. A 409 means they already have an active deployment.
 */
export function DeploymentForm({
  employeeId,
  employeeName,
  deployment,
  onDone,
}: {
  employeeId: string;
  employeeName: string;
  deployment?: Deployment;
  onDone: () => void;
}) {
  const create = useCreateDeployment();
  const update = useUpdateDeployment();
  const mutation = deployment ? update : create;
  const search = useSettledSearch();
  const clients = useDeploymentClients(search.q);
  const [client, setClient] = useState<PickerOption | null>(deployment ? { id: deployment.client.id, title: deployment.client.name, detail: clientCode(deployment.client.code) } : null);
  const agreements = useDeploymentAgreements(client?.id ?? null);
  const [agreementId, setAgreementId] = useState(deployment?.agreement?.id ?? NO_CONTRACT);
  const [site, setSite] = useState(deployment?.site ?? "");
  const [branch, setBranch] = useState(deployment?.branch ?? "");
  const [department, setDepartment] = useState(deployment?.department ?? "");
  const [startsOn, setStartsOn] = useState(deployment?.startsOn ?? todayInIndia());
  const [endsOn, setEndsOn] = useState(deployment?.endsOn ?? "");
  const [note, setNote] = useState(deployment?.note ?? "");

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client) return;
    const fields = { agreementId: agreementId === NO_CONTRACT ? null : agreementId, site, branch, department, startsOn, endsOn: endsOn || null, note };
    const onSuccess = () => {
      toast.success(deployment ? "Deployment updated." : `${employeeName} deployed to ${client.title}.`);
      onDone();
    };
    if (deployment) update.mutate({ id: deployment.id, body: fields }, { onSuccess });
    else create.mutate({ userId: employeeId, clientId: client.id, ...fields }, { onSuccess });
  };

  return (
    <Form error={mutation.error} onSubmit={onSubmit} className="grid gap-3 rounded-lg bg-muted/50 p-3">
      {deployment ? (
        <p className="text-sm">
          <span className="text-muted-foreground">Client</span> <span className="font-medium">{deployment.client.name}</span>
        </p>
      ) : (
        <OptionPicker
          id="clientId"
          label="Client"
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
      )}
      <Field id="agreementId" label="Contract" hint={client ? undefined : "Choose a client first."}>
        <Select value={agreementId} onValueChange={setAgreementId} disabled={!client}>
          <SelectTrigger id="agreementId" className="w-full">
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
      <Field id="site" label="Site" required>
        <Input id="site" name="site" required maxLength={DEPLOYMENT_PLACE_MAX} autoComplete="off" value={site} onChange={(event) => setSite(event.target.value)} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="branch" label="Branch">
          <Input id="branch" name="branch" maxLength={DEPLOYMENT_PLACE_MAX} autoComplete="off" value={branch} onChange={(event) => setBranch(event.target.value)} />
        </Field>
        <Field id="department" label="Department">
          <Input id="department" name="department" maxLength={DEPLOYMENT_PLACE_MAX} autoComplete="off" value={department} onChange={(event) => setDepartment(event.target.value)} />
        </Field>
        <Field id="startsOn" label="Starts on" required>
          <Input id="startsOn" name="startsOn" type="date" required value={startsOn} onChange={(event) => setStartsOn(event.target.value)} />
        </Field>
        <Field id="endsOn" label="Ends on" hint="Leave empty if open-ended.">
          <Input id="endsOn" name="endsOn" type="date" min={startsOn || undefined} value={endsOn} onChange={(event) => setEndsOn(event.target.value)} />
        </Field>
      </div>
      <Field id="note" label="Note">
        <Textarea id="note" name="note" rows={2} maxLength={DEPLOYMENT_NOTE_MAX} value={note} onChange={(event) => setNote(event.target.value)} />
      </Field>
      <FormErrorNote />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!client || mutation.isPending}>
          {mutation.isPending ? "Saving…" : deployment ? "Save" : "Deploy"}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </Form>
  );
}
