"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { Handshake, Lock } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { vendorCode } from "@/lib/codes";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";

import { useMappedVendors } from "./queries";

/**
 * Mapped vendors (T-1902, D-1735): the partner agencies a Manager or the Owner mapped to the signed-in recruiter, with the
 * submissions, interviews, selections and joinings of the candidates they sent while mapped. Read-only; every number is
 * the API's.
 */
export function MappedVendorsView() {
  const me = useCurrentUser();
  const item = findNavItem("mapped-vendors", me.role);
  if (!item || !canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} does not have mapped vendors.`} />;
  }
  return <MappedVendors title={item.title} purpose={item.purpose} />;
}

function MappedVendors({ title, purpose }: { title: string; purpose: string }) {
  const { page, setParams } = useListParams();
  const { data, isPending, error, isFetching, refetch } = useMappedVendors(page, DEFAULT_PAGE_SIZE);
  const onPage = (p: number) => setParams({ page: p > 1 ? String(p) : null });
  useClampPage(data, onPage);

  return (
    <>
      <PageHeader title={title} description={purpose} />
      {error ? (
        <LoadError error={error} onRetry={() => refetch()} />
      ) : isPending ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState icon={Handshake} title="No vendors mapped to you" hint="A Manager or the Owner maps a vendor to you from the vendor's page." />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">Vendor</TableHead>
                <TableHead className="text-overline text-right uppercase">Candidates</TableHead>
                <TableHead className="text-overline text-right uppercase">Applications</TableHead>
                <TableHead className="text-overline text-right uppercase">Interviews</TableHead>
                <TableHead className="text-overline text-right uppercase">Selected or joined now</TableHead>
                <TableHead className="text-overline text-right uppercase">Joined now</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((vendor) => (
                <TableRow key={vendor.id}>
                  <TableCell>
                    <span className="block font-medium">{vendor.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      <span className="font-mono">{vendorCode(vendor.code)}</span> · {vendor.city}
                    </span>
                  </TableCell>
                  <TableCell className="tabular text-right">{vendor.candidates}</TableCell>
                  <TableCell className="tabular text-right">{vendor.submissions}</TableCell>
                  <TableCell className="tabular text-right">{vendor.interviews}</TableCell>
                  <TableCell className="tabular text-right">{vendor.selections}</TableCell>
                  <TableCell className="tabular text-right">{vendor.joinings}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={onPage} />
          </div>
        </div>
      )}
    </>
  );
}
