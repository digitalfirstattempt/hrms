"use client";

import { CLIENT_CUSTOM_FIELD_TYPE_LABEL, CLIENT_CUSTOM_FIELDS_MAX } from "@fa/shared";
import { Plus } from "lucide-react";
import { useId, useState } from "react";
import { LoadError } from "@/components/patterns/load-error";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useCan } from "@/lib/permissions";
import { ClientCustomFieldDialog } from "@/components/patterns/client-custom-field-dialog";
import { useClientCustomFields, type ClientCustomField } from "@/components/patterns/client-custom-field-queries";

/**
 * "Add question" inside a flow (T-2460, D-22457): opens the client's own add-field dialog so the Owner or a Manager adds a
 * question without leaving the form. Renders nothing for other roles or before a client is chosen. `onAdded` gets the saved
 * field, so the open form can ask it at once. The API checks the role and the client's scope (a refusal shows as a toast).
 */
export function AddClientQuestionButton({ clientId, onAdded, disabled }: { clientId: string | null; onAdded?: (field: ClientCustomField) => void; disabled?: boolean }) {
  const canAdd = useCan("client_submission_fields", "create");
  const [open, setOpen] = useState(false);
  if (!clientId || !canAdd) return null;
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="justify-self-start"
        onClick={() => setOpen(true)}
        disabled={disabled}
        title={disabled ? `At most ${CLIENT_CUSTOM_FIELDS_MAX} questions` : undefined}
      >
        <Plus /> Add question
      </Button>
      <ClientCustomFieldDialog clientId={clientId} open={open} field={null} onOpenChange={setOpen} onSaved={onAdded} />
    </>
  );
}

/**
 * The chosen client's questions, read-only, in a requirement form (T-2460): label, type and a Required badge, with "Add
 * question". Questions belong to the client, not the requirement, so nothing here goes into the requirement body. Only the
 * Owner and Managers may read them (`GET /clients/{clientId}/custom-submission-fields`); others see nothing.
 */
export function ClientQuestionsList({ clientId }: { clientId: string | null }) {
  const canRead = useCan("client_submission_fields", "view");
  const headingId = useId();
  const allowed = canRead && clientId !== null;
  const { data, error, isPending, refetch } = useClientCustomFields(clientId ?? "", allowed);
  if (!allowed) return null;
  return (
    <section aria-labelledby={headingId} className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <h3 id={headingId} className="text-sm font-medium">
        Client questions
      </h3>
      <p className="text-xs text-muted-foreground">Asked when a candidate is put forward to any of this client&apos;s jobs.</p>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-10 rounded-lg" />
      ) : data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No client questions yet</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {data.items.map((field) => (
            <li key={field.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0">
                <p className="text-sm font-medium break-words">{field.label}</p>
                <p className="text-xs text-muted-foreground">{CLIENT_CUSTOM_FIELD_TYPE_LABEL[field.type]}</p>
              </div>
              {field.required && <Badge variant="secondary">Required</Badge>}
            </li>
          ))}
        </ul>
      )}
      <AddClientQuestionButton clientId={clientId} disabled={(data?.items.length ?? 0) >= CLIENT_CUSTOM_FIELDS_MAX} />
    </section>
  );
}
