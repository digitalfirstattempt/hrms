"use client";

import {
  AGENCY_REGISTRATION_STATUSES,
  AGENCY_REGISTRATION_STATUS_LABEL,
  DEFAULT_PAGE_SIZE,
  ROLE_LABEL,
  agencyRegistrationCode,
  canManageAgencyRegistrations,
  findNavItem,
} from "@fa/shared";
import { Landmark, Lock } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { AgencyRegistrationSheet } from "./agency-registration-sheet";
import { useAgencyRegistrations } from "./queries";
import { AgencyRegistrationStatusBadge } from "./status-badge";

const ALL = "all";

/**
 * Agency requests (T-821, F-088, D-670), for the Owner of the platform agency: who signed up, whether their email is
 * confirmed, and approve or reject. Status, search, page and the open request live in the URL. The API enforces who
 * may read and decide; this only hides things.
 */
export function AgencyRegistrationsView() {
  const me = useCurrentUser();
  const item = findNavItem("agency-registrations", me.role);
  if (!item) return null;
  if (!canManageAgencyRegistrations(me)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't review agency requests. Only the platform owner can.`} />;
  }
  return <Body title={item.title} description={item.purpose} />;
}

function Body({ title, description }: { title: string; description: string }) {
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const status = AGENCY_REGISTRATION_STATUSES.find((s) => s === searchParams.get("status"));
  const openId = searchParams.get("open");
  const { data, isPending, error, isFetching } = useAgencyRegistrations({ q: q || undefined, status, page, pageSize: DEFAULT_PAGE_SIZE }, true);
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const filtered = Boolean(q || status);

  return (
    <>
      <PageHeader title={title} description={description} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search agency, owner or email" label="Search requests" />
          <Select value={status ?? ALL} onValueChange={(v) => setParams({ status: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-56" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All statuses</SelectItem>
              {AGENCY_REGISTRATION_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {AGENCY_REGISTRATION_STATUS_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {data && data.waitingCount > 0 && <span className="text-sm text-muted-foreground sm:ml-auto">{data.waitingCount} waiting for approval</span>}
        </div>

        {error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <div className="grid gap-2 rounded-xl border bg-card p-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState
            icon={Landmark}
            title={filtered ? "No requests match these filters" : "No agency has registered yet"}
            hint={filtered ? "Try another filter or search." : "Agencies sign up on the public registration page. Their requests show up here."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Agency</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Owner</TableHead>
                  <TableHead className="text-overline uppercase">Status</TableHead>
                  <TableHead className="hidden text-overline uppercase lg:table-cell">Requested</TableHead>
                  <TableHead className="w-24 text-overline uppercase">
                    <span className="sr-only">Open</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="min-w-32 max-w-72 whitespace-normal">
                      <span className="block font-medium">{r.agencyName}</span>
                      <span className="block font-mono text-xs text-muted-foreground">{agencyRegistrationCode(r.code)}</span>
                    </TableCell>
                    <TableCell className="hidden max-w-64 whitespace-normal md:table-cell">
                      <span className="block">{r.ownerName}</span>
                      <span className="block break-all text-xs text-muted-foreground">{r.email}</span>
                    </TableCell>
                    <TableCell>
                      <AgencyRegistrationStatusBadge status={r.status} />
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">{formatDateTime(r.createdAt)}</TableCell>
                    <TableCell>
                      <Button type="button" variant="outline" size="sm" onClick={() => setParams({ open: r.id })} aria-label={`Open ${r.agencyName}`}>
                        Open
                      </Button>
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
      <AgencyRegistrationSheet id={openId} onClose={() => setParams({ open: null })} />
    </>
  );
}
