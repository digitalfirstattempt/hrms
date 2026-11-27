"use client";

import { ROLE_LABEL, VENDOR_DRAFT_IDLE_DAYS, canAccess, canWriteVendors, findNavItem, type VendorDraftState } from "@fa/shared";
import { FileX, Lock } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useBeforeUnload } from "@/lib/before-unload";
import { useCurrentUser } from "@/lib/session";
import { useVendorDraft, type VendorDraft } from "./queries";
import { VendorForm } from "./vendor-form";
import { vendorReturnHref } from "./vendor-wizard";

/** What an ended draft says in place of the form (T-2386b): the API returns drafts in every state. */
const ENDED_DRAFT: Record<Exclude<VendorDraftState, "OPEN">, { title: string; hint: string }> = {
  SUBMITTED: { title: "This draft was already added", hint: "The vendor was added from it. Find it in the list." },
  DISCARDED: { title: "This draft was discarded", hint: "It can no longer be resumed. Start a new vendor if you need one." },
  EXPIRED: { title: "This draft has expired", hint: `A draft expires ${VENDOR_DRAFT_IDLE_DAYS} days after its last save. Start a new vendor if you need one.` },
};

/**
 * `/vendors/new` (T-2386, D-22386): the add-vendor wizard as a full page. `?draft=<id>` resumes a saved draft (the API
 * scopes it: a Manager opens only their own); a draft that is no longer open shows why instead of the form.
 * `?from=onboarding` sends Back, Cancel and the saved vendor to the onboarding tracker instead of the list. Only roles
 * that write vendors get the form.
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
  // The draft as first loaded: the form keeps it even if a later refetch fails or says SUBMITTED (the submit ends the
  // draft before the page leaves).
  const [first, setFirst] = useState<VendorDraft | null>(null);
  if (draft.data && first === null) setFirst(draft.data);
  if (draftId === null) return <NewVendorForm draft={null} from={from} />;
  if (first) {
    if (first.state !== "OPEN") {
      const ended = ENDED_DRAFT[first.state];
      return (
        <EmptyState
          icon={FileX}
          title={ended.title}
          hint={ended.hint}
          action={
            <Button asChild variant="outline">
              <Link href={vendorReturnHref(from)}>{from === "onboarding" ? "Back to onboarding" : "Back to vendors"}</Link>
            </Button>
          }
        />
      );
    }
    return <NewVendorForm key={first.id} draft={first} from={from} />;
  }
  if (draft.error) return <LoadError error={draft.error} onRetry={() => draft.refetch()} />;
  return <Skeleton className="h-96" />;
}

function NewVendorForm({ draft, from }: { draft: VendorDraft | null; from: string | null }) {
  const router = useRouter();
  // Four steps of typing: Cancel, the back link and the breadcrumb ask before they throw it away (Save draft keeps it),
  // and closing the tab asks the browser's own question (T-2386b).
  const [dirty, setDirty] = useState(false);
  const [leavingTo, setLeavingTo] = useState<string | null>(null);
  useBeforeUnload(dirty);
  const leave = (href: string) => (dirty ? setLeavingTo(href) : router.push(href));
  return (
    <>
      <VendorForm
        vendor={null}
        draft={draft}
        onDirty={setDirty}
        onBack={leave}
        onCancel={() => leave(vendorReturnHref(from))}
        onClose={() => router.push(vendorReturnHref(from))}
        onSaved={(saved) => {
          setDirty(false);
          router.push(vendorReturnHref(from, saved.id));
        }}
        backLink={from === "onboarding" ? { label: "Back to onboarding", href: vendorReturnHref(from) } : undefined}
      />
      <ConfirmDialog
        open={leavingTo !== null}
        onOpenChange={(open) => {
          if (!open) setLeavingTo(null);
        }}
        title="Discard this vendor?"
        description="What you entered since the last save is lost. Use Save draft first to keep it."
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
