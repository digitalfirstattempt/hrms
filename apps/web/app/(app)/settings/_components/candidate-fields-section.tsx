"use client";

import { CANDIDATE_FIELDS_MAX, CANDIDATE_FIELD_TYPE_LABEL, ROLE_LABEL } from "@fa/shared";
import { Archive, ListPlus, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { useCandidateFields, type CandidateField } from "@/lib/candidate-fields";
import { CandidateFieldDialog } from "./candidate-field-dialog";
import { useArchiveCandidateField } from "./candidate-field-queries";

/**
 * Owner-only "Candidate fields" (T-845, F-112): the extra attributes the agency keeps on every candidate. They appear
 * in the candidate form and sheet; the API checks each value by the field's type.
 */
export function CandidateFieldsSection() {
  const { data, error, isPending, refetch } = useCandidateFields();
  const [editing, setEditing] = useState<{ field: CandidateField | null } | null>(null);
  const [archiving, setArchiving] = useState<CandidateField | null>(null);
  const archive = useArchiveCandidateField();
  const full = (data?.total ?? 0) >= CANDIDATE_FIELDS_MAX;

  const onArchive = () => {
    if (!archiving) return;
    archive.mutate(archiving.id, {
      onSuccess: () => {
        toast.success(`${archiving.label} archived.`);
        setArchiving(null);
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  return (
    <section aria-labelledby="candidate-fields-heading" className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="candidate-fields-heading" className="text-xl font-semibold tracking-tight">
            Candidate fields
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Extra details the agency keeps on every candidate, such as a preferred shift. They show on the candidate form and sheet. A field can be hidden from some roles or required before a candidate is submitted. Archiving a field hides it; candidates keep what was entered.
          </p>
        </div>
        <Button onClick={() => setEditing({ field: null })} disabled={full} title={full ? `At most ${CANDIDATE_FIELDS_MAX} fields` : undefined}>
          <Plus /> Add field
        </Button>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <div className="grid gap-3" aria-busy="true">
          <Skeleton className="h-16 rounded-xl" />
          <Skeleton className="h-16 rounded-xl" />
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState icon={ListPlus} title="No custom fields" hint="Add one, such as Preferred shift, and it appears on every candidate." compact />
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {data.items.map((field) => (
            <li key={field.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="font-medium">{field.label}</p>
                <p className="text-sm text-muted-foreground">
                  {CANDIDATE_FIELD_TYPE_LABEL[field.type]}
                  {field.options.length > 0 && ` · ${field.options.join(", ")}`}
                </p>
                {field.hint && <p className="text-xs text-muted-foreground">{field.hint}</p>}
                {(field.requiredAtSubmission || field.hiddenFromRoles.length > 0) && (
                  <p className="text-xs text-muted-foreground">
                    {field.requiredAtSubmission && "Required before submitting"}
                    {field.requiredAtSubmission && field.hiddenFromRoles.length > 0 && " · "}
                    {field.hiddenFromRoles.length > 0 && `Hidden from ${field.hiddenFromRoles.map((r) => ROLE_LABEL[r]).join(", ")}`}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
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
      <CandidateFieldDialog open={editing !== null} field={editing?.field ?? null} onOpenChange={(open) => !open && setEditing(null)} />
      <ArchiveDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={`Archive ${archiving?.label ?? "field"}?`}
        description="It leaves the candidate form and sheet. Candidates keep the values already entered."
        confirmLabel="Archive"
        pending={archive.isPending}
        onConfirm={onArchive}
      />
    </section>
  );
}
