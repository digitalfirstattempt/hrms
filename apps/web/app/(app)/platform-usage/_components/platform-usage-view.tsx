"use client";

import { ROLE_LABEL, canManageAgencyRegistrations, findNavItem } from "@fa/shared";
import { ArrowLeft, Landmark, Lock } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { UsageAnalyticsPanel } from "@/components/patterns/usage-analytics-panel";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CUSTOMER_AGENCIES_NOTE } from "@/lib/platform-agencies";
import { formatStorage } from "@/lib/file-size";
import { useListParams, type SetParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { usePlatformAgencyUsage, usePlatformUsage } from "./queries";

/**
 * Agency usage (T-829, F-096, D-761) for the Owner of the platform agency: a table of every agency's seats, storage, AI and
 * API calls and a per-agency drill-down (`?agency=`). Search and page live in the URL. The API checks who may read it.
 */
export function PlatformUsageView() {
  const me = useCurrentUser();
  const item = findNavItem("platform-usage", me.role);
  if (!item) return null;
  if (!canManageAgencyRegistrations(me)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Only the platform owner can.`} />;
  }
  return <Body title={item.title} description={item.purpose} />;
}

const count = (n: number) => n.toLocaleString("en-IN");
const of = (used: string, limit: number | null, format: (n: number) => string) => `${used} / ${limit === null ? "no limit" : format(limit)}`;

function Body({ title, description }: { title: string; description: string }) {
  const { get, page, setParams } = useListParams();
  const agencyId = get("agency");
  return (
    <>
      <PageHeader title={title} description={description} />
      {agencyId ? <Drill agencyId={agencyId} setParams={setParams} /> : <List q={get("q")} page={page} setParams={setParams} />}
    </>
  );
}

function Drill({ agencyId, setParams }: { agencyId: string; setParams: SetParams }) {
  const { data, error, refetch } = usePlatformAgencyUsage(agencyId);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div>
        <Button variant="ghost" size="sm" onClick={() => setParams({ agency: null })}>
          <ArrowLeft className="size-4" /> All agencies
        </Button>
      </div>
      {error ? (
        <LoadError error={error} onRetry={refetch} />
      ) : !data ? (
        <Skeleton className="h-64" />
      ) : (
        <>
          <h2 className="text-xl font-semibold tracking-tight">
            {data.agencyName} <span className="font-mono text-sm font-normal text-muted-foreground">{data.agencyCode}</span>
          </h2>
          <UsageAnalyticsPanel data={data} />
        </>
      )}
    </div>
  );
}

function List({ q, page, setParams }: { q: string; page: number; setParams: SetParams }) {
  const { data, error, refetch } = usePlatformUsage({ page, q: q || undefined });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <SearchBox value={q} onSearch={(value) => setParams({ q: value || null, page: null })} placeholder="Search agencies" label="Search agencies" />
      <p className="text-sm text-muted-foreground">{CUSTOMER_AGENCIES_NOTE}</p>
      {error ? (
        <LoadError error={error} onRetry={refetch} />
      ) : !data ? (
        <Skeleton className="h-40" />
      ) : data.total === 0 ? (
        <EmptyState icon={Landmark} compact title="No agencies found" />
      ) : (
        <>
          <div className="rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Agency</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Plan</TableHead>
                  <TableHead className="text-right text-overline uppercase">Seats</TableHead>
                  <TableHead className="hidden text-right text-overline uppercase md:table-cell">Active 30 days</TableHead>
                  <TableHead className="hidden text-right text-overline uppercase md:table-cell">Storage</TableHead>
                  <TableHead className="hidden text-right text-overline uppercase lg:table-cell">AI this month</TableHead>
                  <TableHead className="hidden text-right text-overline uppercase lg:table-cell">API this month</TableHead>
                  <TableHead className="text-right">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => (
                  <TableRow key={row.agencyId}>
                    <TableCell className="min-w-32 whitespace-normal">
                      <span className="block font-medium">{row.agencyName}</span>
                      <span className="block font-mono text-xs text-muted-foreground">{row.agencyCode}</span>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">{row.planName || "No plan"}</TableCell>
                    <TableCell className="tabular text-right">{of(count(row.usage.seats), row.limits.seats, count)}</TableCell>
                    <TableCell className="tabular hidden text-right md:table-cell">{count(row.activeInWindow)}</TableCell>
                    <TableCell className="tabular hidden text-right md:table-cell">{of(formatStorage(row.usage.storageBytes), row.limits.storageBytes, formatStorage)}</TableCell>
                    <TableCell className="tabular hidden text-right lg:table-cell">{of(count(row.usage.aiCalls), row.limits.aiCalls, count)}</TableCell>
                    <TableCell className="tabular hidden text-right lg:table-cell">{of(count(row.usage.apiCalls), row.limits.apiCalls, count)}</TableCell>
                    <TableCell className="text-right">
                      <Button variant="outline" size="sm" onClick={() => setParams({ agency: row.agencyId })}>
                        Details
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
        </>
      )}
    </div>
  );
}
