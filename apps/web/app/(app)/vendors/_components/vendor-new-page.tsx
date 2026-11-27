"use client";

import { ROLE_LABEL, canAccess, canWriteVendors, findNavItem } from "@fa/shared";
import { Lock } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrentUser } from "@/lib/session";
import { useVendorDraft, type VendorDraft } from "./queries";
import { VendorForm } from "./vendor-form";
import { vendorReturnHref } from "./vendor-wizard";

/**
 * `/vendors/new` (T-2386, D-22386): the add-vendor wizard as a full page. `?draft=<id>` resumes a saved draft (the API
 * scopes it: a Manager opens only their own); `?from=onboarding` sends Back, Cancel and the saved vendor to the
 * onboarding tracker instead of the list. Only roles that write vendors get the form.
 */
export function VendorNewPage() {
  const me = useCurrentUser();
  const item = findNavItem("vendors", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item) || !canWriteVendors(me.role)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't add vendors. Ask your manager if you need it.`} />;
  }
  return <NewVendor />;
}

function NewVendor() {
  const searchParams = useSearchParams();
  const draftId = searchParams.get("draft");
  const from = searchParams.get("from");
  const draft = useVendorDraft(draftId);
  if (draftId === null) return <NewVendorForm draft={null} from={from} />;
  // Once loaded, the form keeps its draft even if a later refetch fails (the submit ends the draft before the page leaves).
  if (draft.data) return <NewVendorForm key={draft.data.id} draft={draft.data} from={from} />;
  if (draft.error) return <LoadError error={draft.error} onRetry={() => draft.refetch()} />;
  return <Skeleton className="h-96" />;
}

function NewVendorForm({ draft, from }: { draft: VendorDraft | null; from: string | null }) {
  const router = useRouter();
  // Four steps of typing: Cancel asks before it throws that away (Save draft keeps it).
  const [dirty, setDirty] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const leave = () => router.push(vendorReturnHref(from));
  return (
    <>
      <VendorForm
        vendor={null}
        draft={draft}
        onDirty={setDirty}
        onCancel={() => (dirty ? setConfirming(true) : leave())}
        onClose={leave}
        onSaved={(saved) => {
          setDirty(false);
          router.push(vendorReturnHref(from, saved.id));
        }}
        backLink={from === "onboarding" ? { label: "Back to onboarding", href: vendorReturnHref(from) } : undefined}
      />
      <ArchiveDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Discard this vendor?"
        description="What you entered since the last save is lost. Use Save draft first to keep it."
        confirmLabel="Discard"
        pending={false}
        onConfirm={() => {
          setConfirming(false);
          setDirty(false);
          leave();
        }}
      />
    </>
  );
}
