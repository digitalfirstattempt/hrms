"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, VENDOR_STATUS_LABEL, VENDOR_STATUSES, canAccess, canWriteVendors, findNavItem, isOwner } from "@fa/shared";
import { Handshake, Lock, Plus, Search } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { vendorCode } from "@/lib/codes";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { VendorDetailSheet } from "./vendor-detail-sheet";
import { VendorFormSheet } from "./vendor-form-sheet";
import { VendorStatusBadge } from "./vendor-status-badge";
import { VendorsViewSwitch } from "./view-switch";
import { useManagerOptions, useVendors, type Vendor } from "./queries";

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
  const meIsOwner = isOwner(me.role);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const q = searchParams.get("q") ?? "";
  const status = VENDOR_STATUSES.find((s) => s === searchParams.get("status"));
  const ownerId = meIsOwner ? (searchParams.get("manager") ?? undefined) : undefined;
  const page = Math.max(1, Number(searchParams.get("page")) || 1);

  // `"new"` = the add form; a vendor = its edit form.
  const [editing, setEditing] = useState<Vendor | "new" | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const managers = useManagerOptions(meIsOwner);
  const { data, isPending, error, isFetching } = useVendors({ q: q || undefined, status, ownerId, page, pageSize: DEFAULT_PAGE_SIZE });

  /** Updates the URL query; an empty value removes the key. Any filter change returns to page 1. */
  const setParams = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const onSearch = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setParams({ q: String(new FormData(event.currentTarget).get("q") ?? "").trim(), page: null });
  };

  const filtered = Boolean(q || status || ownerId);
  const addButton = canWrite && (
    <Button onClick={() => setEditing("new")}>
      <Plus /> Add vendor
    </Button>
  );

  return (
    <>
      <PageHeader
        title={title}
        description={purpose}
        actions={
          <>
            <VendorsViewSwitch current="list" />
            {addButton}
          </>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <form role="search" onSubmit={onSearch} className="relative sm:max-w-xs sm:flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input key={q} name="q" defaultValue={q} placeholder="Search agency, contact, city or code" aria-label="Search vendors" className="pl-8" />
          </form>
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
          {meIsOwner && (
            <Select value={ownerId ?? ALL} onValueChange={(v) => setParams({ manager: v === ALL ? null : v, page: null })}>
              <SelectTrigger className="w-full sm:w-48" aria-label="Filter by manager">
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
                ? "Try another status, manager or search."
                : canWrite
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
                  <TableHead className="text-overline uppercase">Manager</TableHead>
                  <TableHead className="text-overline text-right uppercase">Candidates</TableHead>
                  <TableHead className="text-overline uppercase">Payout terms</TableHead>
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
                    <TableCell>{vendor.owner.id === me.id ? `${vendor.owner.name} (you)` : vendor.owner.name}</TableCell>
                    <TableCell className="tabular text-right">{vendor.candidatesCount}</TableCell>
                    <TableCell className="max-w-56 truncate">{vendor.payoutTerms ?? NONE}</TableCell>
                    <TableCell>
                      <VendorStatusBadge status={vendor.status} />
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
          vendor={editing === "new" ? null : editing}
          open={editing !== null}
          onOpenChange={(isOpen) => !isOpen && setEditing(null)}
          onSaved={(saved) => {
            // After an add or an edit, show the vendor.
            setOpenId(saved.id);
            setEditing(null);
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
