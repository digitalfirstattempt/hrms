"use client";

import { ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { Lock } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { pageCrumbs } from "@/components/patterns/page-crumbs";
import { useLeaveGuard } from "@/lib/leave-guard";
import { useCan } from "@/lib/permissions";
import { useCurrentUser } from "@/lib/session";
import { mayAddToRequirement } from "../pipeline/_components/interested-flow";
import { candidateListHref } from "./candidate-wizard";
import { CandidateWizardForm } from "./candidate-wizard-form";

/**
 * `/candidates/new` (T-2378, D-22378): the add-candidate wizard as a full page. Only someone who may open Candidates
 * and create candidates gets the form (the API refuses everyone else). A save goes back to the list with the new
 * candidate open (`?candidate=<id>`). Once something is typed, nothing leaves the page without the discard dialog
 * (`useLeaveGuard`, T-2395): Cancel, the back link, any sidebar, top bar or breadcrumb link, the command menu and the
 * browser's Back; closing the tab asks the browser's own question (T-2386b).
 */
export function CandidateNewPage() {
  const me = useCurrentUser();
  const canCreate = useCan("candidates", "create");
  const item = findNavItem("candidates", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item) || !canCreate) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't add candidates. Ask your manager if you need it.`} />;
  }
  return <NewCandidate />;
}

function NewCandidate() {
  const me = useCurrentUser();
  const canLogContact = useCan("reengagement", "create");
  const [dirty, setDirty] = useState(false);
  const guard = useLeaveGuard(dirty);
  // "Candidates" as this role's sidebar names it; the wizard adds "Add candidate" as the last step.
  const breadcrumb = pageCrumbs("/candidates", { role: me.role }).map((crumb) => ({ label: crumb.title, href: crumb.href ?? candidateListHref() }));
  return (
    <>
      <CandidateWizardForm
        breadcrumb={breadcrumb}
        onDirty={setDirty}
        canPutForward={mayAddToRequirement(me.role, false) && canLogContact}
        onBack={guard.leave}
        onCancel={() => guard.leave(candidateListHref())}
        onSaved={(saved) => {
          setDirty(false);
          guard.go(candidateListHref(saved.id));
        }}
      />
      <ConfirmDialog
        open={guard.dialog.open}
        onOpenChange={guard.dialog.onOpenChange}
        title="Discard this candidate?"
        description="What you entered is lost. Nothing has been saved yet."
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
