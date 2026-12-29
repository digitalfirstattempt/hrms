"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, VENDOR_SPECIALTIES, VENDOR_SPECIALTY_LABEL, VENDOR_STATUS_LABEL, VENDOR_STATUSES, VENDOR_VERIFICATION_STATUSES, VENDOR_VERIFICATION_STATUS_LABEL, canAccess, canWriteVendors, findNavItem, isOwner } from "@fa/shared";
import { FileClock, Handshake, Lock, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { CustomValueFilter, customFilterQuery } from "@/components/patterns/custom-value-filter";
import { EmptyState } from "@/components/patterns/empty-state";
import { FiltersPopover, clearFilterParams } from "@/components/patterns/filters-popover";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { LoadError } from "@/components/patterns/load-error";
import { SearchBox } from "@/components/patterns/search-box";
import { Button, buttonVariants } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { vendorCode } from "@/lib/codes";
import { useCustomFields } from "@/lib/custom-field-list";
import { useListParams } from "@/lib/list-params";
import { useCreatePageFromUrl } from "@/lib/quick-action";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { describePayoutTerms } from "@/lib/vendor-payouts";
import { useCan } from "@/lib/permissions";
import { useCurrentUser } from "@/lib/session";
import { VendorDetailSheet } from "./vendor-detail-sheet";
import { VendorDraftsSheet } from "./vendor-drafts-sheet";
import { VendorFormSheet } from "./vendor-form-sheet";
import { StatusBadge } from "@/components/patterns/status-badge";
import { VendorStatusBadge } from "./vendor-status-badge";
import { VendorAgreementBadge } from "./vendor-agreement-badge";
import { VendorVerificationBadge } from "./vendor-verification-badge";
import { recruiterFilter, UNMAPPED_RECRUITER } from "./format";
import { VENDOR_PANEL_KEYS, vendorPanelCount } from "./list-filters";
import { useManagerOptions, useResumeVendorDraft, useVendorRecruiterOptions, useVendors, type Vendor } from "./queries";
import { vendorNewHref } from "./vendor-wizard";

const ALL = "all";
const NONE = <span className="text-muted-foreground">—</span>;

/**
 * Vendors: the partner agencies that send candidates (T-307). List, add, edit and archive for the
 * Owner and Managers; Accounts reads only. Search, status, manager (Owner only) and page live in
 * the URL. The API enforces roles and scope: a Manager sees their own vendors (D-040).
 */
export function VendorsView() {
  const me = useCurrentUser();
  const item = findNavItem("vendors", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <VendorList title={item.title} purpose={item.purpose} />;
}

/** The module body, rendered only for roles that may open it, so a refused role never calls the API. */
function VendorList({ title, purpose }: { title: string; purpose: string }) {
  const me = useCurrentUser();
  const canWrite = canWriteVendors(me.role);
  const canCreate = useCan("vendors", "create");
  const meIsOwner = isOwner(me.role);
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const status = VENDOR_STATUSES.find((s) => s === searchParams.get("status"));
  const specialty = VENDOR_SPECIALTIES.find((s) => s === searchParams.get("specialty"));
  const verification = VENDOR_VERIFICATION_STATUSES.find((s) => s === searchParams.get("verification"));
  // The document review select holds one choice, so a URL with both keys shows and sends one: files waiting wins.
  const filesWaiting = searchParams.get("filesWaiting") === "true" ? true : undefined;
  const reviewDue = !filesWaiting && searchParams.get("reviewDue") === "true" ? true : undefined;
  // "Unmapped" (T-2081) sends `unmapped: true`; any other value is a recruiter's id.
  const recruiterParam = canWrite ? (searchParams.get("recruiter") ?? undefined) : undefined;
  const { recruiterId, unmapped } = recruiterFilter(recruiterParam ?? null);
  const ownerId = meIsOwner ? (searchParams.get("manager") ?? undefined) : undefined;

  // The vendor in the edit sheet. Adding is the full page `/vendors/new` (T-2386, D-22386); the detail sheet's vendor is
  // `?open=<id>`, so the add page comes back here with the saved vendor open.
  const router = useRouter();
  const [editing, setEditing] = useState<Vendor | null>(null);
  const openId = searchParams.get("open");
  const setOpenId = (id: string | null) => setParams({ open: id });

  // The list of saved add-vendor drafts (T-875, D-384); Resume opens the add page on that draft.
  const [draftsOpen, setDraftsOpen] = useState(false);

  useCreatePageFromUrl(canCreate, vendorNewHref());

  // `#resume=<token>` is a draft's resume link (T-875, D-385). A fragment is never sent to a server or copied into a
  // `/login?next=` address; it is read here and removed from the bar at once, for every role (only a writer redeems it).
  const resume = useResumeVendorDraft();
  const resumed = useRef<string | null>(null);
  const redeem = resume.mutate;
  useEffect(() => {
    const read = () => {
      const token = new URLSearchParams(window.location.hash.slice(1)).get("resume");
      if (token === null) return;
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      if (!canWrite || resumed.current === token) return;
      resumed.current = token;
      redeem({ token }, {
        onSuccess: (found) => router.push(vendorNewHref(found.id)),
        onError: (failure) => toast.error(failure.message),
      });
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [canWrite, redeem, router]);

  const managers = useManagerOptions(meIsOwner);
  const recruiters = useVendorRecruiterOptions(canWrite);
  const customFields = useCustomFields("VENDOR").data?.items ?? [];
  const custom = customFilterQuery(customFields, searchParams);
  const { data, isPending, error, isFetching } = useVendors({ q: q || undefined, status, specialty, verification, reviewDue, filesWaiting, ownerId, recruiterId, unmapped, ...custom, page, pageSize: DEFAULT_PAGE_SIZE });

  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const filtered = Boolean(q || status || specialty || verification || reviewDue || filesWaiting || ownerId || recruiterParam || custom.customField);
  const addButton = canCreate && (
    <Link href={vendorNewHref()} className={buttonVariants()}>
      <Plus /> Add vendor
    </Link>
  );

  return (
    <>
      <PageHeader
        title={title}
        description={purpose}
        actions={
          <>
            {canCreate && (
              <Button variant="outline" onClick={() => setDraftsOpen(true)}>
                <FileClock /> Drafts
              </Button>
            )}
            {addButton}
          </>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search agency, contact, city or code" label="Search vendors" />
          <Select value={status ?? ALL} onValueChange={(v) => setParams({ status: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-40" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All statuses</SelectItem>
              {VENDOR_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {VENDOR_STATUS_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FiltersPopover active={vendorPanelCount({ verification, specialty, reviewDue, filesWaiting, recruiter: recruiterParam, ownerId, customField: custom.customField })} onClearAll={() => setParams(clearFilterParams(VENDOR_PANEL_KEYS))}>
            <Select value={verification ?? ALL} onValueChange={(v) => setParams({ verification: v === ALL ? null : v, page: null })}>
              <SelectTrigger className="w-full" aria-label="Filter by onboarding review">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All reviews</SelectItem>
                {VENDOR_VERIFICATION_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {VENDOR_VERIFICATION_STATUS_LABEL[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={specialty ?? ALL} onValueChange={(v) => setParams({ specialty: v === ALL ? null : v, page: null })}>
              <SelectTrigger className="w-full" aria-label="Filter by specialty">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All specialties</SelectItem>
                {VENDOR_SPECIALTIES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {VENDOR_SPECIALTY_LABEL[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={filesWaiting ? "WAITING" : reviewDue ? "DUE" : ALL} onValueChange={(v) => setParams({ reviewDue: v === "DUE" ? "true" : null, filesWaiting: v === "WAITING" ? "true" : null, page: null })}>
              <SelectTrigger className="w-full" aria-label="Filter by document review">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All documents</SelectItem>
                <SelectItem value="DUE">Review due or expired</SelectItem>
                <SelectItem value="WAITING">Files waiting for review</SelectItem>
              </SelectContent>
            </Select>
            {canWrite && (
              <Select value={recruiterParam ?? ALL} onValueChange={(v) => setParams({ recruiter: v === ALL ? null : v, page: null })}>
                <SelectTrigger className="w-full" aria-label="Filter by recruiter">
                  <SelectValue placeholder="All recruiters" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All recruiters</SelectItem>
                  <SelectItem value={UNMAPPED_RECRUITER}>Unmapped</SelectItem>
                  {recruiterId && !recruiters.data?.items.some((o) => o.recruiter.id === recruiterId) && <SelectItem value={recruiterId}>Selected recruiter</SelectItem>}
                  {recruiters.data?.items.map((o) => (
                    <SelectItem key={o.recruiter.id} value={o.recruiter.id}>
                      {o.recruiter.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {meIsOwner && (
              <Select value={ownerId ?? ALL} onValueChange={(v) => setParams({ manager: v === ALL ? null : v, page: null })}>
                <SelectTrigger className="w-full" aria-label="Filter by manager">
                  <SelectValue placeholder="All managers" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All managers</SelectItem>
                  <SelectItem value={me.id}>Me ({ROLE_LABEL[me.role]})</SelectItem>
                  {managers.data?.items.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <CustomValueFilter fields={customFields} params={searchParams} setParams={setParams} />
          </FiltersPopover>
        </div>

        {error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <div className="grid gap-2 rounded-xl border bg-card p-4">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState
            icon={Handshake}
            title={filtered ? "No vendors match these filters" : "No vendors yet"}
            hint={
              filtered
                ? "Try another status, specialty, manager or search."
                : canCreate
                  ? "Add the partner agencies that share candidates with you."
                  : "Vendors show here once the Owner or a manager adds them."
            }
            action={filtered ? undefined : addButton}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Vendor</TableHead>
                  <TableHead className="text-overline uppercase">Contact</TableHead>
                  <TableHead className="text-overline uppercase">City</TableHead>
                  <TableHead className="text-overline uppercase">Specialties</TableHead>
                  <TableHead className="text-overline uppercase">Manager</TableHead>
                  <TableHead className="text-overline text-right uppercase">Candidates</TableHead>
                  <TableHead className="text-overline uppercase">Payout terms</TableHead>
                  <TableHead className="text-overline text-right uppercase">Unpaid payouts</TableHead>
                  <TableHead className="text-overline uppercase">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((vendor) => (
                  <TableRow key={vendor.id}>
                    <TableCell>
                      <button
                        type="button"
                        onClick={() => setOpenId(vendor.id)}
                        className="rounded-sm text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <span className="block font-medium hover:underline">{vendor.name}</span>
                        <span className="block font-mono text-xs text-muted-foreground">{vendorCode(vendor.code)}</span>
                      </button>
                    </TableCell>
                    <TableCell>
                      <span className="block">{vendor.contactName}</span>
                      <span className="tabular block text-xs text-muted-foreground">{vendor.contactPhone}</span>
                    </TableCell>
                    <TableCell>{vendor.city}</TableCell>
                    <TableCell>{vendor.specialties.length > 0 ? vendor.specialties.map((s) => VENDOR_SPECIALTY_LABEL[s]).join(", ") : NONE}</TableCell>
                    <TableCell>{vendor.owner.id === me.id ? `${vendor.owner.name} (you)` : vendor.owner.name}</TableCell>
                    <TableCell className="tabular text-right">{vendor.candidatesCount}</TableCell>
                    <TableCell className="min-w-44 max-w-64 whitespace-normal">
                      {describePayoutTerms({ kind: vendor.payoutKind, basisPoints: vendor.payoutBasisPoints, flatPaise: vendor.payoutFlatPaise, days: vendor.payoutDays }) ?? NONE}
                    </TableCell>
                    <TableCell className="tabular text-right">
                      {vendor.payoutDueCount > 0 ? (
                        <>
                          <span className="block">{formatPaise(vendor.payoutDuePaise)}</span>
                          <span className="block text-xs text-muted-foreground">{vendor.payoutDueCount === 1 ? "1 payout" : `${vendor.payoutDueCount} payouts`}</span>
                        </>
                      ) : (
                        NONE
                      )}
                    </TableCell>
                    <TableCell>
                      <VendorStatusBadge status={vendor.status} />
                      {vendor.verificationStatus !== "APPROVED" && (
                        <span className="mt-1 block">
                          <VendorVerificationBadge status={vendor.verificationStatus} />
                        </span>
                      )}
                      {vendor.agreementState !== "ACTIVE" && (
                        <span className="mt-1 block">
                          <VendorAgreementBadge state={vendor.agreementState} />
                        </span>
                      )}
                      {vendor.filesWaitingCount > 0 && (
                        <span className="mt-1 block">
                          <StatusBadge tone="info">{vendor.filesWaitingCount === 1 ? "1 file waiting" : `${vendor.filesWaitingCount} files waiting`}</StatusBadge>
                        </span>
                      )}
                      {vendor.documentsDueCount > 0 && (
                        <span className="mt-1 block">
                          <StatusBadge tone="warning">{vendor.documentsDueCount === 1 ? "1 document due" : `${vendor.documentsDueCount} documents due`}</StatusBadge>
                        </span>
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
      {canWrite && (
        <VendorFormSheet
          vendor={editing}
          open={editing !== null}
          onOpenChange={(isOpen) => !isOpen && setEditing(null)}
          onSaved={(saved) => {
            // After an edit, show the vendor.
            setOpenId(saved.id);
            setEditing(null);
          }}
        />
      )}
      {canWrite && (
        <VendorDraftsSheet
          open={draftsOpen}
          onOpenChange={setDraftsOpen}
          onResume={(picked) => {
            setDraftsOpen(false);
            router.push(vendorNewHref(picked.id));
          }}
        />
      )}
      <VendorDetailSheet
        vendorId={openId}
        onOpenChange={(isOpen) => !isOpen && setOpenId(null)}
        onEdit={(vendor) => {
          setOpenId(null);
          setEditing(vendor);
        }}
      />
    </>
  );
}
