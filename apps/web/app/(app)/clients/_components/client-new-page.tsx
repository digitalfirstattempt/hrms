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
import { ClientWizardForm } from "./client-wizard-form";
import { clientListHref } from "./client-wizard";

/**
 * `/clients/new` (T-2447, D-22447, CH-16): the add-client wizard as a full page, the shape of `/vendors/new`. Only someone
 * who may open Clients and create clients gets the form (the API refuses everyone else). A save goes back to the list
 * with the new client open (`?open=<id>`). Once something is typed, nothing leaves the page without the discard dialog
 * (`useLeaveGuard`, T-2395); closing the tab asks the browser's own question.
 */
export function ClientNewPage() {
  const me = useCurrentUser();
  const canCreate = useCan("clients", "create");
  const item = findNavItem("clients", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item) || !canCreate) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't add clients. Ask your manager if you need it.`} />;
  }
  return <NewClient />;
}

function NewClient() {
  const me = useCurrentUser();
  const [dirty, setDirty] = useState(false);
  const guard = useLeaveGuard(dirty);
  // "Clients" as this role's sidebar names it; the wizard adds "Add client" as the last step.
  const breadcrumb = pageCrumbs("/clients", { role: me.role }).map((crumb) => ({ label: crumb.title, href: crumb.href ?? clientListHref() }));
  return (
    <>
      <ClientWizardForm
        breadcrumb={breadcrumb}
        onDirty={setDirty}
        onBack={guard.leave}
        onCancel={() => guard.leave(clientListHref())}
        onSaved={(saved) => {
          setDirty(false);
          guard.go(clientListHref(saved.id));
        }}
      />
      <ConfirmDialog
        open={guard.dialog.open}
        onOpenChange={guard.dialog.onOpenChange}
        title="Discard this client?"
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
