"use client";

import { ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { Lock } from "lucide-react";
import { useRouter } from "next/navigation";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrentUser } from "@/lib/session";
import { canWriteRequirements } from "./format";
import { useRequirement, type Requirement } from "./queries";
import { requirementListHref } from "./requirement-wizard";
import { RequirementWizardForm } from "./requirement-wizard-form";

/**
 * `/requirements/new` (`id` null) and `/requirements/<id>/edit` (T-2386, D-22386): the requirement wizard as a full page.
 * Only roles that write requirements get the form (the API refuses everyone else); a save goes back to the list with the
 * saved requirement open, as the sheet did.
 */
export function RequirementWizardPage({ id }: { id: string | null }) {
  const me = useCurrentUser();
  const item = findNavItem("requirements", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item) || !canWriteRequirements(me.role)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't add or edit requirements. Ask your manager if you need it.`} />;
  }
  return id === null ? <NewRequirement /> : <EditRequirement id={id} />;
}

function NewRequirement() {
  const router = useRouter();
  return (
    <RequirementWizardForm
      requirement={null}
      onCancel={() => router.push(requirementListHref())}
      onSaved={(saved: Requirement) => router.push(requirementListHref(saved.id))}
    />
  );
}

function EditRequirement({ id }: { id: string }) {
  const router = useRouter();
  const { data, isPending, error, refetch } = useRequirement(id);
  if (isPending) return <Skeleton className="h-96" />;
  if (error) return <LoadError error={error} onRetry={() => refetch()} />;
  return (
    <RequirementWizardForm
      key={data.id}
      requirement={data}
      onCancel={() => router.push(requirementListHref(data.id))}
      onSaved={(saved) => router.push(requirementListHref(saved.id))}
    />
  );
}
