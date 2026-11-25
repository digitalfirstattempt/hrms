"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, STAGES, SUBMISSION_ORIGIN_LABEL, canAccess, findNavItem } from "@fa/shared";
import { Handshake, Lock } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { SearchBox } from "@/components/patterns/search-box";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useStageName } from "@/lib/pipeline-config";
import { useCurrentUser } from "@/lib/session";
import { SubmissionTable } from "../../_components/submission-table";
import { ViewSwitch } from "../../_components/view-switch";
import { usePartnerApplications } from "./queries";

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
          <SubmissionTable data={data} isFetching={isFetching} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
        )}
      </div>
    </>
  );
}
