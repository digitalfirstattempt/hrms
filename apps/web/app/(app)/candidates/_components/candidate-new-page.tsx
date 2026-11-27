"use client";

import { ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { Lock } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { pageCrumbs } from "@/components/patterns/page-crumbs";
import { useBeforeUnload } from "@/lib/before-unload";
import { useCan } from "@/lib/permissions";
import { useCurrentUser } from "@/lib/session";
import { candidateListHref } from "./candidate-wizard";
import { CandidateWizardForm } from "./candidate-wizard-form";

/**
 * `/candidates/new` (T-2378, D-22378): the add-candidate wizard as a full page. Only someone who may open Candidates
 * and create candidates gets the form (the API refuses everyone else). A save goes back to the list with the new
 * candidate open (`?candidate=<id>`). Once something is typed, Cancel, the back link and the breadcrumb ask before
 * they leave, and closing the tab asks the browser's own question (T-2386b).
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
  const router = useRouter();
  const [dirty, setDirty] = useState(false);
  const [leavingTo, setLeavingTo] = useState<string | null>(null);
  useBeforeUnload(dirty);
  const leave = (href: string) => (dirty ? setLeavingTo(href) : router.push(href));
  // "Candidates" as this role's sidebar names it; the wizard adds "Add candidate" as the last step.
  const breadcrumb = pageCrumbs("/candidates", { role: me.role }).map((crumb) => ({ label: crumb.title, href: crumb.href ?? candidateListHref() }));
  return (
    <>
      <CandidateWizardForm
        breadcrumb={breadcrumb}
        onDirty={setDirty}
        onBack={leave}
        onCancel={() => leave(candidateListHref())}
        onSaved={(saved) => {
          setDirty(false);
          router.push(candidateListHref(saved.id));
        }}
      />
      <ConfirmDialog
        open={leavingTo !== null}
        onOpenChange={(open) => {
          if (!open) setLeavingTo(null);
        }}
        title="Discard this candidate?"
        description="What you entered is lost. Nothing has been saved yet."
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
