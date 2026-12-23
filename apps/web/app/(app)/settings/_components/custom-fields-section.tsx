"use client";

import { CUSTOM_FIELDS_MAX_PER_ENTITY, CUSTOM_FIELD_ENTITIES, CUSTOM_FIELD_ENTITY_LABEL, CUSTOM_FIELD_TYPE_LABEL, ROLE_LABEL, type CustomFieldEntity } from "@fa/shared";
import { Archive, ArrowDown, ArrowUp, ListPlus, Pencil, Plus, RotateCcw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { CUSTOM_FIELD_ENTITIES_IN_FORMS, useArchivedCustomFields, useCustomFields, type CustomField } from "@/lib/custom-field-list";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { cn } from "@/lib/utils";
import { CustomFieldDialog } from "./custom-field-dialog";
import { entityFromParam, movedIds } from "./custom-field-order";
import { useArchiveCustomField, useReorderCustomFields, useRestoreCustomField } from "./custom-field-queries";

/**
 * Owner-only "Custom fields" (T-845, T-2424, D-22407): the extra attributes the agency keeps on candidates, clients, jobs
 * and vendors, one record kind at a time (`?entity=`). The API checks each value by the field's type. Only kinds whose
 * forms show their fields are offered (`CUSTOM_FIELD_ENTITIES_IN_FORMS`, T-2507); another kind stays listed while it has
 * live fields, with a note and no "Add field". "Show archived" pages through the archived fields, each with Restore (T-2424a).
 */
export function CustomFieldsSection() {
  const { get, setParams } = useListParams();
  const entity = entityFromParam(get("entity"));
  const { data, error, isPending, refetch } = useCustomFields(entity);
  const [editing, setEditing] = useState<{ field: CustomField | null } | null>(null);
  const [archiving, setArchiving] = useState<CustomField | null>(null);
  const [archivedPage, setArchivedPage] = useState(1);
  const [showArchived, setShowArchived] = useState(false);
  const archive = useArchiveCustomField();
  const restore = useRestoreCustomField();
  const reorder = useReorderCustomFields();
  const used = data?.total ?? 0;
  const full = used >= CUSTOM_FIELDS_MAX_PER_ENTITY;
  const noun = CUSTOM_FIELD_ENTITY_LABEL[entity].toLowerCase();
  const inForms = CUSTOM_FIELD_ENTITIES_IN_FORMS.includes(entity);
  const kinds = useOfferedKinds(entity);
  const archived = useArchivedCustomFields(entity, archivedPage, showArchived);
  useClampPage(archived.data, setArchivedPage);

  const onArchive = () => {
    if (!archiving) return;
    const field = archiving;
    archive.mutate(field.id, {
      onSuccess: () => {
        toast.success(`${field.label} archived.`);
        setArchiving(null);
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  const onRestore = (field: CustomField) =>
    restore.mutate(field.id, {
      onSuccess: () => toast.success(`${field.label} restored.`),
      onError: (err) => toast.error(errorMessage(err)),
    });

  const onMove = (index: number, delta: -1 | 1) => {
    if (!data) return;
    reorder.mutate({ entity, ids: movedIds(data.items.map((f) => f.id), index, delta) }, { onError: (err) => toast.error(errorMessage(err)) });
  };

  return (
    <section aria-labelledby="custom-fields-heading" className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="custom-fields-heading" className="text-xl font-semibold tracking-tight">
            Custom fields
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Extra details the agency keeps on each {noun.replace(/s$/, "")}, such as a preferred shift. A field can be hidden from some roles or required. Archiving a field hides it; records keep what was entered. Custom fields are not for sensitive data such as ID numbers, bank or health details.
          </p>
        </div>
        {inForms && (
          <Button onClick={() => setEditing({ field: null })} disabled={full}>
            <Plus /> Add field
          </Button>
        )}
      </div>
      {kinds.length > 1 && (
        <div role="group" aria-label="Fields for" className="flex flex-wrap gap-2">
          {kinds.map((e) => (
            <Button
              key={e}
              size="sm"
              variant={e === entity ? "default" : "outline"}
              aria-pressed={e === entity}
              onClick={() => {
                setArchivedPage(1);
                setParams({ entity: e });
              }}
            >
              {CUSTOM_FIELD_ENTITY_LABEL[e]}
            </Button>
          ))}
        </div>
      )}
      {!inForms && <p className="rounded-md bg-muted px-3 py-2 text-sm">These fields are not shown in the {noun.replace(/s$/, "")} forms yet.</p>}
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <p className={cn("tabular", full ? "text-destructive" : "text-muted-foreground")} aria-live="polite">
          {used}/{CUSTOM_FIELDS_MAX_PER_ENTITY} fields used
          {full && ` · ${CUSTOM_FIELD_ENTITY_LABEL[entity]} already have the most fields allowed. Archive one to add another.`}
        </p>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="showArchived" className="size-4 accent-primary" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
          Show archived
        </label>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <div className="grid gap-3" aria-busy="true">
          <Skeleton className="h-16 rounded-xl" />
          <Skeleton className="h-16 rounded-xl" />
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState icon={ListPlus} title="No custom fields" hint={inForms ? `Add one, such as Preferred shift, and it appears on every ${noun.replace(/s$/, "")}.` : undefined} compact />
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {data.items.map((field, index) => (
            <li key={field.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="font-medium break-words">{field.label}</p>
                <p className="text-sm break-words text-muted-foreground">
                  {CUSTOM_FIELD_TYPE_LABEL[field.type]}
                  {field.options.length > 0 && ` · ${field.options.join(", ")}`}
                </p>
                {field.hint && <p className="text-xs text-muted-foreground">{field.hint}</p>}
                {(field.required || field.requiredAtSubmission || field.askOnApplicationForms || field.hiddenFromRoles.length > 0) && (
                  <p className="text-xs text-muted-foreground">
                    {[field.required && "Required", field.requiredAtSubmission && "Required before submitting", field.askOnApplicationForms && "Asked on application forms", field.hiddenFromRoles.length > 0 && `Hidden from ${field.hiddenFromRoles.map((r) => ROLE_LABEL[r]).join(", ")}`].filter(Boolean).join(" · ")}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="icon-sm" onClick={() => onMove(index, -1)} disabled={index === 0 || reorder.isPending} aria-label={`Move ${field.label} up`}>
                  <ArrowUp />
                </Button>
                <Button variant="outline" size="icon-sm" onClick={() => onMove(index, 1)} disabled={index === data.items.length - 1 || reorder.isPending} aria-label={`Move ${field.label} down`}>
                  <ArrowDown />
                </Button>
                <Button variant="outline" size="sm" onClick={() => setEditing({ field })} aria-label={`Edit ${field.label}`}>
                  <Pencil /> Edit
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setArchiving(field)} aria-label={`Archive ${field.label}`}>
                  <Archive /> Archive
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {showArchived && (
        <div className="grid gap-2">
          <h3 className="text-sm font-medium">Archived fields</h3>
          {archived.error ? (
            <LoadError error={archived.error} compact onRetry={() => void archived.refetch()} />
          ) : !archived.data ? (
            <Skeleton className="h-12 rounded-xl" />
          ) : archived.data.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">No archived fields.</p>
          ) : (
            <>
              <ul className="divide-y rounded-xl border bg-card">
                {archived.data.items.map((field) => (
                  <li key={field.id} className="flex items-center justify-between gap-3 px-4 py-3">
                    <span className="min-w-0 break-words text-muted-foreground">{field.label}</span>
                    <Button variant="outline" size="sm" disabled={restore.isPending || full} onClick={() => onRestore(field)} aria-label={`Restore ${field.label}`}>
                      <RotateCcw /> Restore
                    </Button>
                  </li>
                ))}
              </ul>
              {archived.data.total > archived.data.pageSize && <Pager page={archived.data.page} pageSize={archived.data.pageSize} total={archived.data.total} onPage={setArchivedPage} />}
            </>
          )}
        </div>
      )}
      <CustomFieldDialog open={editing !== null} entity={entity} field={editing?.field ?? null} onOpenChange={(open) => !open && setEditing(null)} />
      <ArchiveDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={`Archive ${archiving?.label ?? "field"}?`}
        description={`It leaves the ${noun.replace(/s$/, "")} form and sheet. Records keep the values already entered.`}
        confirmLabel="Archive"
        pending={archive.isPending}
        onConfirm={onArchive}
      />
    </section>
  );
}

/** The record kinds to show: those in forms, the one open by its link, and any other that already has live fields. */
function useOfferedKinds(current: CustomFieldEntity): CustomFieldEntity[] {
  const used: Record<CustomFieldEntity, boolean> = {
    CANDIDATE: true,
    CLIENT: hasFields(useCustomFields("CLIENT").data),
    REQUIREMENT: hasFields(useCustomFields("REQUIREMENT").data),
    VENDOR: hasFields(useCustomFields("VENDOR").data),
  };
  return CUSTOM_FIELD_ENTITIES.filter((e) => e === current || used[e]);
}

const hasFields = (page: { total: number } | undefined) => (page?.total ?? 0) > 0;
