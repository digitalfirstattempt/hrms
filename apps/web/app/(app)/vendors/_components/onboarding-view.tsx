"use client";

import {
  DEFAULT_PAGE_SIZE,
  ROLE_LABEL,
  VENDOR_ONBOARDING_STATES,
  VENDOR_ONBOARDING_STATE_LABEL,
  VENDOR_TYPE_LABEL,
  canAccess,
  canViewVendorOnboarding,
  findNavItem,
} from "@fa/shared";
import { useState } from "react";
import { ListChecks, Lock } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { vendorCode } from "@/lib/codes";
import { formatDateTime } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { OnboardingProgress } from "./onboarding-progress";
import { useResumeVendorDraft, useVendorOnboarding, type VendorDraft } from "./queries";
import { VendorFormSheet } from "./vendor-form-sheet";
import { VendorOnboardingBadge } from "@/components/patterns/vendor-onboarding-badge";
import { VendorStatusBadge } from "./vendor-status-badge";
import { VendorsViewSwitch } from "./view-switch";

const NONE = <span className="text-muted-foreground">—</span>;

/**
 * Vendor onboarding progress tracker (T-878, F-145, D-402 to D-404): every vendor in onboarding and every open add-vendor
 * draft with its derived state, a chip per state with its count, and one vendor's timeline in a sheet. Owner and Manager;
 * the API scopes the rows (a Manager sees their vendors and drafts). State, search, page and the open vendor live in the URL.
 */
export function OnboardingView() {
  const me = useCurrentUser();
  const item = findNavItem("vendors", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item) || !canViewVendorOnboarding(me.role)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open vendor onboarding. Ask your manager if you need it.`} />;
  }
  return <OnboardingList />;
}

function OnboardingList() {
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const state = VENDOR_ONBOARDING_STATES.find((s) => s === searchParams.get("state"));
  const openId = searchParams.get("open");
  const { data, isPending, error, isFetching } = useVendorOnboarding({ q: q || undefined, state, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const filtered = Boolean(q || state);
  // A Draft row opens its draft in the add-vendor wizard (T-1261, D-651); the API refuses another Manager's draft.
  const resume = useResumeVendorDraft();
  const [draft, setDraft] = useState<VendorDraft | null>(null);
  const openDraft = (id: string) => resume.mutate({ id }, { onSuccess: setDraft, onError: (failure) => toast.error(failure.message) });
  const everything = data?.counts.reduce((sum, c) => sum + c.count, 0) ?? 0;

  return (
    <>
      <PageHeader
        title="Vendor onboarding"
        description="Where each new vendor stands, from a saved draft to approved or rejected, and what happened on the way."
        actions={<VendorsViewSwitch current="onboarding" />}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by onboarding state">
          <StateChip active={!state} label="All" count={data ? everything : null} onClick={() => setParams({ state: null, page: null })} />
          {VENDOR_ONBOARDING_STATES.map((s) => (
            <StateChip key={s} active={state === s} label={VENDOR_ONBOARDING_STATE_LABEL[s]} count={data ? (data.counts.find((c) => c.state === s)?.count ?? 0) : null} onClick={() => setParams({ state: s, page: null })} />
          ))}
        </div>
        <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search by agency name or city" label="Search vendor onboarding" />

        {error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <div className="grid gap-2 rounded-xl border bg-card p-4">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState icon={ListChecks} title={filtered ? "No vendors match these filters" : "No vendors in onboarding yet"} hint={filtered ? "Try another state or search." : "Add a vendor from Vendors and it appears here."} />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Vendor</TableHead>
                  <TableHead className="text-overline uppercase">State</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Type</TableHead>
                  <TableHead className="hidden text-overline uppercase lg:table-cell">Manager</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Started</TableHead>
                  <TableHead className="w-24 text-overline uppercase">
                    <span className="sr-only">Open</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((item) => (
                  <TableRow key={`${item.kind}-${item.id}`}>
                    <TableCell className="min-w-32 max-w-72 whitespace-normal">
                      <span className="block font-medium">{item.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        {item.code !== null ? <span className="font-mono">{vendorCode(item.code)}</span> : item.savedByVendor ? "Saved by the vendor on your public page" : "Not a vendor yet"}
                        {item.city ? ` · ${item.city}` : ""}
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <span className="flex flex-wrap items-center gap-1">
                        <VendorOnboardingBadge state={item.state} />
                        {item.vendorStatus !== null && item.vendorStatus !== "ACTIVE" && <VendorStatusBadge status={item.vendorStatus} />}
                      </span>
                      {item.waitingOnVendor > 0 && (
                        <span className="mt-1 block text-xs text-muted-foreground">
                          {item.waitingOnVendor} {item.waitingOnVendor === 1 ? "document" : "documents"} waiting on the vendor
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">{item.vendorType ? VENDOR_TYPE_LABEL[item.vendorType] : NONE}</TableCell>
                    <TableCell className="hidden lg:table-cell">{item.ownerName}</TableCell>
                    <TableCell className="hidden sm:table-cell tabular">{formatDateTime(item.startedAt)}</TableCell>
                    <TableCell>
                      {item.kind === "VENDOR" ? (
                        <Button type="button" variant="outline" size="sm" onClick={() => setParams({ open: item.id })} aria-label={`Open onboarding of ${item.name}`}>
                          Open
                        </Button>
                      ) : item.savedByVendor ? (
                        // The vendor finishes it from the link it was emailed (T-2150a, D-22150a); staff cannot open it.
                        <span className="text-xs text-muted-foreground">With the vendor</span>
                      ) : (
                        <Button type="button" size="sm" disabled={resume.isPending} onClick={() => openDraft(item.id)} aria-label={`Resume the draft of ${item.name}`}>
                          Resume
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
            </div>
          </div>
        )}
      </div>
      <VendorFormSheet
        key={draft?.id}
        vendor={null}
        draft={draft}
        open={draft !== null}
        onOpenChange={(isOpen) => !isOpen && setDraft(null)}
        onSaved={(saved) => {
          setDraft(null);
          setParams({ open: saved.id });
        }}
      />
      <Sheet open={openId !== null} onOpenChange={(next) => !next && setParams({ open: null })}>
        <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">{openId && <OnboardingProgress key={openId} vendorId={openId} />}</SheetContent>
      </Sheet>
    </>
  );
}

function StateChip({ active, label, count, onClick }: { active: boolean; label: string; count: number | null; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "inline-flex h-8 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
        active && "border-primary bg-primary-soft text-primary",
      )}
    >
      {label}
      <span className="tabular text-xs text-muted-foreground">{count ?? "–"}</span>
    </button>
  );
}
