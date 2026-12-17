"use client";

import {
  VENDOR_ONBOARDING_EVENT_LABEL,
  VENDOR_ONBOARDING_RULE,
  VENDOR_ONBOARDING_STATE_LABEL,
  VENDOR_STEP_STATUS_LABEL,
  VENDOR_TYPE_LABEL,
  VENDOR_VERIFICATION_STEP_LABEL,
  vendorOnboardingHint,
  type VendorOnboardingState,
} from "@fa/shared";
import { useState } from "react";
import { DetailList, type DetailItem } from "@/components/patterns/detail-list";
import { ErrorNote } from "@/components/patterns/error-note";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Stepper } from "@/components/patterns/stepper";
import { SheetBody, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { vendorCode } from "@/lib/codes";
import { formatDateTime, formatDateTimeWithYear } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import { useVendorOnboardingDetail, useVendorOnboardingTimeline } from "./queries";
import { VendorOnboardingBadge } from "@/components/patterns/vendor-onboarding-badge";
import { VendorStatusBadge } from "./vendor-status-badge";

const TIMELINE_PAGE_SIZE = 10;

/** Which step of the four-step track a state sits on. Display only: the state itself is the API's. */
function trackIndex(state: VendorOnboardingState): number {
  switch (state) {
    case "DRAFT":
    case "NOT_SUBMITTED":
      return 0;
    case "SUBMITTED":
      return 1;
    case "IN_VERIFICATION":
    case "CORRECTION":
      return 2;
    case "APPROVED":
    case "REJECTED":
      return 3;
  }
}

/**
 * One vendor's onboarding progress (T-878, F-145, D-402 to D-404) for the tracker's dialog: the derived state with what it
 * means, the track, the three checks, the open document requests and the timeline. It prints what the API sends and works
 * out nothing.
 */
export function OnboardingProgress({ vendorId }: { vendorId: string }) {
  const { data, isPending, error } = useVendorOnboardingDetail(vendorId);
  if (error) {
    return (
      <>
        <SheetHeader>
          <SheetTitle>Vendor onboarding</SheetTitle>
          <SheetDescription className="sr-only">The vendor&apos;s onboarding could not be loaded.</SheetDescription>
        </SheetHeader>
        <SheetBody>
          <LoadError error={error} />
        </SheetBody>
      </>
    );
  }
  if (isPending) {
    return (
      <>
        <SheetHeader>
          <SheetTitle className="sr-only">Vendor onboarding</SheetTitle>
          <SheetDescription className="sr-only">Loading the vendor&apos;s onboarding.</SheetDescription>
          <Skeleton className="h-6 w-48" />
        </SheetHeader>
        <SheetBody>
          <Skeleton className="h-24" />
        </SheetBody>
      </>
    );
  }
  const decided = data.state === "APPROVED" || data.state === "REJECTED";
  const steps = [
    { key: "draft", label: data.state === "NOT_SUBMITTED" ? VENDOR_ONBOARDING_STATE_LABEL.NOT_SUBMITTED : "Draft" },
    { key: "submitted", label: "Submitted" },
    { key: "verification", label: "In verification" },
    { key: "decision", label: decided ? VENDOR_ONBOARDING_STATE_LABEL[data.state] : "Decision" },
  ];
  const fields: DetailItem[] = [
    { label: "Type", value: VENDOR_TYPE_LABEL[data.vendorType] },
    { label: "Manager", value: data.ownerName },
    { label: "Started", value: formatDateTimeWithYear(data.startedAt) },
    { label: "Submitted", value: data.submittedAt && formatDateTimeWithYear(data.submittedAt) },
    { label: "Decided", value: data.decidedAt && formatDateTimeWithYear(data.decidedAt) },
  ];
  const open = data.openRequests;
  return (
    <>
      <SheetHeader>
        <p className="font-mono text-xs text-muted-foreground">{vendorCode(data.code)}</p>
        <div className="flex flex-wrap items-center gap-2">
          <SheetTitle>{data.name}</SheetTitle>
          <VendorOnboardingBadge state={data.state} />
          {data.vendorStatus !== "ACTIVE" && <VendorStatusBadge status={data.vendorStatus} />}
        </div>
        <SheetDescription>{data.city}</SheetDescription>
      </SheetHeader>
      <SheetBody>
        {data.archived && <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">This vendor is archived. Its history stays here.</p>}
        <p className="text-sm">{vendorOnboardingHint(data.state, data.vendorStatus)}</p>
        <Stepper label="Onboarding progress" steps={steps} current={trackIndex(data.state)} />
        <DetailList items={fields} />
        <section aria-label="Checks" className="grid gap-2">
          <h3 className="text-overline uppercase text-muted-foreground">Checks</h3>
          <ul className="grid gap-1 text-sm">
            {data.steps.map((s) => (
              <li key={s.step} className="flex items-center justify-between gap-2 rounded-md border px-3 py-1.5">
                <span>{VENDOR_VERIFICATION_STEP_LABEL[s.step]}</span>
                <span className={s.status === "FAILED" ? "text-danger" : s.status === "VERIFIED" ? "text-success" : "text-muted-foreground"}>{VENDOR_STEP_STATUS_LABEL[s.status]}</span>
              </li>
            ))}
          </ul>
        </section>
        <section aria-label="Open document requests" className="grid gap-2">
          <h3 className="text-overline uppercase text-muted-foreground">Open document requests</h3>
          <p className="tabular text-sm">
            {open.requested} asked for · {open.submitted} waiting for review · {open.correctionNeeded} waiting for a correction
          </p>
        </section>
        <Timeline vendorId={vendorId} />
        <p className="text-xs text-muted-foreground">{VENDOR_ONBOARDING_RULE}</p>
      </SheetBody>
    </>
  );
}

function Timeline({ vendorId }: { vendorId: string }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useVendorOnboardingTimeline(vendorId, { page, pageSize: TIMELINE_PAGE_SIZE });
  useClampPage(data, setPage);
  return (
    <section aria-label="Timeline" className="grid gap-2">
      <h3 className="text-overline uppercase text-muted-foreground">Timeline</h3>
      {error ? (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      ) : isPending ? (
        <p className="text-xs text-muted-foreground">Loading…</p>
      ) : data.items.length === 0 ? (
        <p className="text-xs text-muted-foreground">Nothing is logged for this vendor yet.</p>
      ) : (
        <>
          <ol className="grid gap-2">
            {data.items.map((e) => (
              <li key={`${e.source}-${e.id}`} className="grid gap-0.5 rounded-md border px-3 py-2 text-xs">
                <span className="font-medium">
                  {VENDOR_ONBOARDING_EVENT_LABEL[e.kind]}
                  {e.subject ? ` · ${e.subject}` : ""}
                </span>
                {e.note && <span className="whitespace-pre-line">{e.note}</span>}
                <span className="text-muted-foreground">
                  {e.actorName ?? "Vendor"} · {formatDateTime(e.at)}
                </span>
              </li>
            ))}
          </ol>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </>
      )}
    </section>
  );
}
