"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, STAGES, SUBMISSION_ORIGIN_LABEL, canAccess, findNavItem } from "@fa/shared";
import { Handshake, Lock } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { candidateCode, requirementCode } from "@/lib/codes";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useStageName } from "@/lib/pipeline-config";
import { useCurrentUser } from "@/lib/session";
import { ViewSwitch } from "../../_components/view-switch";
import { stageAndStatus, submittedOn, vendorLabel } from "./format";
import { usePartnerApplications, type PartnerApplication } from "./queries";

const ALL = "all";

/**
 * Partner applications inside Candidates (T-2359, D-22359): the candidates vendors put forward (`origin=VENDOR`), with the
 * vendor, the requirement and client, the day it came in and its stage. Search and the stage filter live in the URL; rows
 * follow the caller's scope (API), where a Manager also reads their own vendors' rows.
 */
export function PartnerApplicationsView() {
  const me = useCurrentUser();
  const item = findNavItem("candidates", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <PartnerApplicationsBody />;
}

/** The module body, rendered only for roles that may open it, so a refused role never calls the API. */
function PartnerApplicationsBody() {
  const { get, page, setParams } = useListParams();
  const stageName = useStageName();
  const q = get("q");
  const stage = STAGES.find((s) => s === get("stage"));

  const { data, isPending, error, isFetching } = usePartnerApplications({ stage, q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const filtered = Boolean(q || stage);

  return (
    <>
      <PageHeader
        title={SUBMISSION_ORIGIN_LABEL.VENDOR}
        description="Candidates your vendors put forward for a requirement, newest change first."
        actions={<ViewSwitch current="partner-applications" />}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <Select value={stage ?? ALL} onValueChange={(v) => setParams({ stage: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-44" aria-label="Filter by stage">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All stages</SelectItem>
              {STAGES.map((s) => (
                <SelectItem key={s} value={s}>
                  {stageName(s)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="min-w-48 flex-1">
            <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search candidate, requirement or client" label="Search partner applications" />
          </div>
        </div>
        {error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <div className="grid gap-2 rounded-xl border bg-card p-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState
            icon={Handshake}
            title={filtered ? "No matches" : "No partner applications yet"}
            hint={filtered ? "Nothing matches. Clear the search or the stage filter." : "Candidates your vendors put forward from the vendor portal show up here."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Candidate</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Vendor</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Requirement</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Submitted</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Stage</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="whitespace-normal sm:whitespace-nowrap">
                      <Link href={`/candidates/pipeline?candidate=${row.candidate.id}`} className="block font-medium hover:underline">
                        {row.candidate.name}
                      </Link>
                      <span className="block font-mono text-xs text-muted-foreground">{candidateCode(row.candidate.code)}</span>
                      <div className="mt-2 space-y-1 text-xs text-muted-foreground sm:hidden">
                        <span className="block">{vendorLabel(row.candidate.vendor)}</span>
                        <RequirementCell row={row} />
                        <span className="block">
                          {submittedOn(row.createdAt)} · {stageAndStatus(stageName(row.stage), row.status)}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="hidden whitespace-normal sm:table-cell">{vendorLabel(row.candidate.vendor)}</TableCell>
                    <TableCell className="hidden whitespace-normal md:table-cell">
                      <RequirementCell row={row} />
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap sm:table-cell">{submittedOn(row.createdAt)}</TableCell>
                    <TableCell className="hidden whitespace-nowrap sm:table-cell">{stageAndStatus(stageName(row.stage), row.status)}</TableCell>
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
    </>
  );
}

function RequirementCell({ row }: { row: PartnerApplication }) {
  const { requirement } = row;
  return (
    <>
      <span className="block">
        {requirement.title} (<span className="font-mono">{requirementCode(requirement.code)}</span>)
      </span>
      <span className="block text-xs text-muted-foreground">{requirement.client.name}</span>
    </>
  );
}
