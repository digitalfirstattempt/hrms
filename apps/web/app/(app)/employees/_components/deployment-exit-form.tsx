"use client";

import { DEPLOYMENT_REASON_MAX } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { todayInIndia } from "@/lib/datetime";
import { useExitDeployment, type Deployment } from "./queries";

/**
 * Records an exit (F-171, T-904, D-354): last working day and reason. The API ends the deployment and, for Owner and
 * Accounts, drafts the final settlement; nothing is paid.
 */
export function DeploymentExitForm({ deployment, onDone }: { deployment: Deployment; onDone: () => void }) {
  const exit = useExitDeployment();
  const [lastWorkingDay, setLastWorkingDay] = useState(todayInIndia());
  const [noticeGivenOn, setNoticeGivenOn] = useState("");
  const [reason, setReason] = useState("");

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    exit.mutate(
      { id: deployment.id, body: { lastWorkingDay, reason, ...(noticeGivenOn ? { noticeGivenOn } : {}) } },
      {
        onSuccess: (result) => {
          toast.success(`${deployment.employee.name} exited ${deployment.client.name}.${result.settlementNote ? ` ${result.settlementNote}` : ""}`);
          if (result.underCommitmentBy !== null) toast.warning(`The contract is now ${result.underCommitmentBy} under its committed headcount.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={exit.error} onSubmit={onSubmit} className="grid gap-3 rounded-lg bg-muted/50 p-3">
      <p className="text-sm font-medium">Exit from {deployment.client.name}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="lastWorkingDay" label="Last working day" required>
          <Input id="lastWorkingDay" name="lastWorkingDay" type="date" required min={deployment.startsOn} max={todayInIndia()} value={lastWorkingDay} onChange={(event) => setLastWorkingDay(event.target.value)} />
        </Field>
        <Field id="noticeGivenOn" label="Notice given on" hint="Leave empty if no notice was given. It sets the notice shortfall in the settlement.">
          <Input id="noticeGivenOn" name="noticeGivenOn" type="date" min={deployment.startsOn} max={lastWorkingDay} value={noticeGivenOn} onChange={(event) => setNoticeGivenOn(event.target.value)} />
        </Field>
      </div>
      <Field id="exitReason" label="Reason" required>
        <Textarea id="exitReason" name="reason" rows={2} required maxLength={DEPLOYMENT_REASON_MAX} value={reason} onChange={(event) => setReason(event.target.value)} />
      </Field>
      <FormErrorNote />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={exit.isPending}>
          {exit.isPending ? "Saving…" : "Record exit"}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </Form>
  );
}
