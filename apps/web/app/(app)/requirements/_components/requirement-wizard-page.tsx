"use client";

import { ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { FileX, Lock } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { isNotFound } from "@/lib/api/errors";
import { useBeforeUnload } from "@/lib/before-unload";
import { useCurrentUser } from "@/lib/session";
import { isUuid } from "@/lib/uuid";
import { canWriteRequirements } from "./format";
import { useRequirement, type Requirement } from "./queries";
import { requirementListHref } from "./requirement-wizard";
import { RequirementWizardForm } from "./requirement-wizard-form";

/**
 * `/requirements/new` (`id` null) and `/requirements/<id>/edit` (T-2386, D-22386): the requirement wizard as a full page.
 * Only roles that write requirements get the form (the API refuses everyone else); a save goes back to the list with the
 * saved requirement open, as the sheet did. Once something is typed, Cancel, the back link and the breadcrumb ask before
 * they leave, and closing the tab asks the browser's own question (T-2386b).
 */
export function RequirementWizardPage({ id }: { id: string | null }) {
  const me = useCurrentUser();
  const item = findNavItem("requirements", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item) || !canWriteRequirements(me.role)) {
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
  const router = useRouter();
  const [dirty, setDirty] = useState(false);
  // Where the user asked to go while the form held typed text; the confirm dialog is open while it is set.
  const [leavingTo, setLeavingTo] = useState<string | null>(null);
  useBeforeUnload(dirty);
  const leave = (href: string) => (dirty ? setLeavingTo(href) : router.push(href));
  return (
    <>
      <RequirementWizardForm
        requirement={requirement}
        onDirty={setDirty}
        onBack={leave}
        onCancel={() => leave(requirementListHref(requirement?.id))}
        onSaved={(saved) => {
          setDirty(false);
          router.push(requirementListHref(saved.id));
        }}
      />
      <ConfirmDialog
        open={leavingTo !== null}
        onOpenChange={(open) => {
          if (!open) setLeavingTo(null);
        }}
        title={requirement ? "Discard your changes?" : "Discard this requirement?"}
        description="What you entered is lost."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        tone="destructive"
        pending={false}
        onConfirm={() => {
          const href = leavingTo;
          setLeavingTo(null);
          setDirty(false);
          if (href) router.push(href);
        }}
      />
    </>
  );
}
