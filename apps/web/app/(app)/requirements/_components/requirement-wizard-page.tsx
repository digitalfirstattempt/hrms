"use client";

import { ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { FileX, Lock } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { isNotFound } from "@/lib/api/errors";
import { useLeaveGuard } from "@/lib/leave-guard";
import { useCan } from "@/lib/permissions";
import { useCurrentUser } from "@/lib/session";
import { isUuid } from "@/lib/uuid";
import { useRequirement, type Requirement } from "./queries";
import { requirementListHref } from "./requirement-wizard";
import { RequirementWizardForm } from "./requirement-wizard-form";

/**
 * `/requirements/new` (`id` null) and `/requirements/<id>/edit` (T-2386, D-22386): the requirement wizard as a full page.
 * Only roles that write requirements get the form (the API refuses everyone else); a save goes back to the list with the
 * saved requirement open, as the sheet did. Once something is typed, nothing leaves the page without the discard dialog
 * (`useLeaveGuard`, T-2395): Cancel, the back link, any in-app link, the command menu and the browser's Back; closing
 * the tab asks the browser's own question (T-2386b).
 */
export function RequirementWizardPage({ id }: { id: string | null }) {
  const me = useCurrentUser();
  const item = findNavItem("requirements", me.role);
  const canWrite = useCan("requirements", id === null ? "create" : "edit");
  if (!item) return null;
  if (!canAccess(me.role, item) || !canWrite) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't add or edit requirements. Ask your manager if you need it.`} />;
  }
  return id === null ? <GuardedForm requirement={null} /> : <EditRequirement id={id} />;
}

/**
 * An edit link to a requirement that is not there (T-2386c): an id that is not a UUID, or one the API does not find for
 * this caller (missing, archived or out of scope). Trying again cannot help, so there is only the way back to the list.
 */
function RequirementNotFound() {
  return (
    <EmptyState
      icon={FileX}
      title="Requirement not found"
      hint="It may have been archived, or the link is wrong. Find it in the list."
      action={
        <Button asChild variant="outline">
          <Link href={requirementListHref()}>Back to requirements</Link>
        </Button>
      }
    />
  );
}

function EditRequirement({ id }: { id: string }) {
  // The API answers an id that is not a UUID with "Validation failed (uuid is expected)"; nothing to ask it.
  if (!isUuid(id)) return <RequirementNotFound />;
  return <LoadRequirement id={id} />;
}

function LoadRequirement({ id }: { id: string }) {
  const { data, isPending, error, refetch } = useRequirement(id);
  if (isPending) return <Skeleton className="h-96" />;
  if (isNotFound(error)) return <RequirementNotFound />;
  if (error) return <LoadError error={error} onRetry={() => refetch()} />;
  return <GuardedForm key={data.id} requirement={data} />;
}

function GuardedForm({ requirement }: { requirement: Requirement | null }) {
  const [dirty, setDirty] = useState(false);
  const guard = useLeaveGuard(dirty);
  return (
    <>
      <RequirementWizardForm
        requirement={requirement}
        onDirty={setDirty}
        onBack={guard.leave}
        onCancel={() => guard.leave(requirementListHref(requirement?.id))}
        onSaved={(saved) => {
          setDirty(false);
          guard.go(requirementListHref(saved.id));
        }}
      />
      <ConfirmDialog
        open={guard.dialog.open}
        onOpenChange={guard.dialog.onOpenChange}
        title={requirement ? "Discard your changes?" : "Discard this requirement?"}
        description="What you entered is lost."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        tone="destructive"
        pending={false}
        onConfirm={() => {
          setDirty(false);
          guard.dialog.onConfirm();
        }}
      />
    </>
  );
}
