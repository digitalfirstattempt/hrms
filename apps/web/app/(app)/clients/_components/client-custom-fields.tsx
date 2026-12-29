"use client";

import { CLIENT_CUSTOM_FIELD_TYPE_LABEL, CLIENT_CUSTOM_FIELDS_MAX } from "@fa/shared";
import { Archive, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { useCan } from "@/lib/permissions";
import { ClientCustomFieldDialog } from "@/components/patterns/client-custom-field-dialog";
import { useArchiveClientCustomField, useClientCustomFields, type ClientCustomField } from "@/components/patterns/client-custom-field-queries";

/**
 * "Submission fields" (T-2457, D-22457, CH-27): the client's own questions staff answer when they put a candidate forward to
 * one of its jobs. Mounted only for the Owner and Managers (`canSetSubmissionFields`); `canEdit` is off on an archived client,
 * which then reads the list. The API checks the role and the client's scope.
 */
export function ClientCustomFields({ clientId, canEdit }: { clientId: string; canEdit: boolean }) {
  const canAdd = useCan("client_submission_fields", "create") && canEdit;
  const canChange = useCan("client_submission_fields", "edit") && canEdit;
  const canRemove = useCan("client_submission_fields", "delete") && canEdit;
  const { data, error, isPending, refetch } = useClientCustomFields(clientId);
  const [editing, setEditing] = useState<{ field: ClientCustomField | null } | null>(null);
  const [archiving, setArchiving] = useState<ClientCustomField | null>(null);
  const archive = useArchiveClientCustomField(clientId);
  const full = (data?.items.length ?? 0) >= CLIENT_CUSTOM_FIELDS_MAX;

  const onArchive = () => {
    if (!archiving) return;
    archive.mutate(archiving.id, {
      onSuccess: () => {
        toast.success(`${archiving.label} removed.`);
        setArchiving(null);
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  return (
    <section aria-labelledby="client-custom-fields-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="client-custom-fields-heading" className="text-overline text-muted-foreground uppercase">
          Submission fields
        </h3>
        {canAdd && (
          <Button type="button" size="sm" variant="outline" onClick={() => setEditing({ field: null })} disabled={full} title={full ? `At most ${CLIENT_CUSTOM_FIELDS_MAX} fields` : undefined}>
            <Plus /> Add field
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">Questions staff answer when they put a candidate forward to this client. Required ones must be answered.</p>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-12 rounded-lg" />
      ) : data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No submission fields.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {data.items.map((field) => (
            <li key={field.id} className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-sm font-medium">
                  {field.label}
                  {field.required && (
                    <span className="text-destructive" aria-label="required">
                      {" "}
                      *
                    </span>
                  )}
                </p>
                <p className="text-xs text-muted-foreground">
                  {CLIENT_CUSTOM_FIELD_TYPE_LABEL[field.type]}
                  {field.type === "CHOICE" && field.options.length > 0 && `: ${field.options.join(", ")}`}
                  {field.required ? " · Required" : " · Optional"}
                </p>
              </div>
              {(canChange || canRemove) && (
                <div className="flex flex-wrap gap-2">
                  {canChange && (
                    <Button type="button" variant="outline" size="sm" onClick={() => setEditing({ field })} aria-label={`Edit ${field.label}`}>
                      <Pencil /> Edit
                    </Button>
                  )}
                  {canRemove && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => setArchiving(field)} aria-label={`Remove ${field.label}`}>
                      <Archive /> Remove
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <ClientCustomFieldDialog clientId={clientId} open={editing !== null} field={editing?.field ?? null} onOpenChange={(open) => !open && setEditing(null)} />
      <ArchiveDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={`Remove ${archiving?.label ?? "field"}?`}
        description="It is no longer asked. Answers already given stay on those candidates."
        confirmLabel="Remove"
        pending={archive.isPending}
        onConfirm={onArchive}
      />
    </section>
  );
}
