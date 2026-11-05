"use client";

import { INTEGRATION_NAME_MAX, INTEGRATION_URL_MAX, WEBHOOK_EVENTS, WEBHOOK_EVENT_LABEL, type WebhookEvent } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { ChoiceGroup } from "@/components/patterns/choice-group";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useCreateIntegration, useUpdateIntegration, type Integration, type IntegrationSecret } from "./integration-queries";

/** Add or edit an integration (T-872, F-139). `integration` null with `open` = add; `onCreated` gets the new integration with its one-time secret. */
export function IntegrationDialog({
  open,
  integration,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  integration: Integration | null;
  onOpenChange: (open: boolean) => void;
  onCreated: (created: IntegrationSecret) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>{open && <IntegrationForm key={integration?.id ?? "new"} integration={integration} onDone={() => onOpenChange(false)} onCreated={onCreated} />}</DialogContent>
    </Dialog>
  );
}

function IntegrationForm({ integration, onDone, onCreated }: { integration: Integration | null; onDone: () => void; onCreated: (created: IntegrationSecret) => void }) {
  const create = useCreateIntegration();
  const update = useUpdateIntegration();
  const mutation = integration ? update : create;
  const [name, setName] = useState(integration?.name ?? "");
  const [targetUrl, setTargetUrl] = useState(integration?.targetUrl ?? "");
  const [events, setEvents] = useState<WebhookEvent[]>(integration?.events ?? []);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!name.trim()) found.name = "Enter a name for the integration.";
    if (!targetUrl.trim()) found.targetUrl = "Enter the address to send events to.";
    if (events.length === 0) found.events = "Choose at least one event.";
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const body = { name: name.trim(), targetUrl: targetUrl.trim(), events };
    if (integration) {
      update.mutate(
        { id: integration.id, body },
        {
          onSuccess: () => {
            toast.success("Integration saved.");
            onDone();
          },
        },
      );
    } else {
      create.mutate(body, {
        onSuccess: (created) => {
          onDone();
          onCreated(created);
        },
      });
    }
  };

  return (
    <Form error={mutation.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>{integration ? "Edit integration" : "Add integration"}</DialogTitle>
        <DialogDescription>Each chosen event is sent to the address as a signed JSON message. Messages carry ids and the new state, never names, phone numbers or pay.</DialogDescription>
      </DialogHeader>
      <Field id="integration-name" label="Name" required error={errors.name}>
        <Input id="integration-name" value={name} maxLength={INTEGRATION_NAME_MAX} onChange={(event) => setName(event.target.value)} placeholder="Deepa's CRM" />
      </Field>
      <Field id="integration-url" label="Address" required error={errors.targetUrl} hint="An https address on the public internet. Local and private addresses are refused.">
        <Input id="integration-url" type="url" inputMode="url" value={targetUrl} maxLength={INTEGRATION_URL_MAX} onChange={(event) => setTargetUrl(event.target.value)} placeholder="https://example.com/hooks/first-attempt" />
      </Field>
      <div>
        <ChoiceGroup legend="Events" hint="Choose at least one." options={WEBHOOK_EVENTS} labels={WEBHOOK_EVENT_LABEL} chosen={events} onChange={setEvents} />
        {errors.events && (
          <p role="alert" className="mt-1 text-xs text-danger">
            {errors.events}
          </p>
        )}
      </div>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
