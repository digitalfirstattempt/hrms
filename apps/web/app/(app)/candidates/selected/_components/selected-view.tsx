"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { BadgeCheck, Lock } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { pageCrumbs } from "@/components/patterns/page-crumbs";
import { PageHeader } from "@/components/patterns/page-header";
import { SearchBox } from "@/components/patterns/search-box";
import { Skeleton } from "@/components/ui/skeleton";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { SubmissionTable } from "../../_components/submission-table";
import { ViewSwitch } from "../../_components/view-switch";
import { useSelectedSubmissions } from "./queries";

/**
 * Selected inside Candidates (T-2360, D-22360): every submission at stage Selected, newest change first. Joined is its own
 * stage and lives under Joining & onboarding, so it never shows here. Search lives in the URL; rows follow the caller's
 * scope (API).
 */
export function SelectedView() {
  const me = useCurrentUser();
  const item = findNavItem("candidates", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <SelectedBody />;
}

/** The module body, rendered only for roles that may open it, so a refused role never calls the API. */
function SelectedBody() {
  const me = useCurrentUser();
  const { get, page, setParams } = useListParams();
  const q = get("q");

  const { data, isPending, error, isFetching } = useSelectedSubmissions({ q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  return (
    <>
      <PageHeader
        breadcrumb={pageCrumbs("/candidates/selected", { role: me.role })}
        title="Selected"
        description="Candidates the client selected who have not joined yet, newest change first."
        actions={<ViewSwitch current="selected" />}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search candidate, requirement or client" label="Search selected candidates" />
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
            icon={BadgeCheck}
            title={q ? "No matches" : "No selected candidates"}
            hint={q ? "Nothing matches. Clear the search." : "Candidates moved to Selected on the board show up here until they join or drop."}
          />
        ) : (
          <SubmissionTable data={data} isFetching={isFetching} rowActions onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
        )}
      </div>
    </>
  );
}
