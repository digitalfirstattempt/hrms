"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { ClipboardList, Lock } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { FilterSelect } from "@/components/patterns/filter-select";
import { LoadError } from "@/components/patterns/load-error";
import { pagedPicker, useSettledSearch } from "@/components/patterns/option-picker";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requirementCode } from "@/lib/codes";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useStageName } from "@/lib/pipeline-config";
import { useCurrentUser } from "@/lib/session";
import { ClientFilter } from "./client-filter";
import { trackerColumns } from "./client-tracker-columns";
import { useClientTracker, useTrackerClientOptions, useTrackerRequirementOptions } from "./queries";

const TRACKER_SLUG = "requirements/client-tracker";

/**
 * Requirements → Client tracker (T-2465, T-2492, Book1 REQUIREMENTS): every candidate aligned in the caller's scope with
 * their stage, outcome and latest interview; choosing a client adds its job filter and one column per client field.
 * Client, job, search and page live in the URL; the API applies the caller's scope (a Recruiter sees their own).
 */
export function ClientTrackerView() {
  const me = useCurrentUser();
  const item = findNavItem(TRACKER_SLUG, me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <Tracker title={item.title} purpose={item.purpose} />;
}

/** The page body, rendered only for roles that may open it, so a refused role never calls the API. */
function Tracker({ title, purpose }: { title: string; purpose: string }) {
  const me = useCurrentUser();
  // Recruiters can't read clients (`GET /clients` is 403), so they pick from the clients of their open requirements.
  const clientsItem = findNavItem("clients");
  const readsClients = clientsItem !== undefined && canAccess(me.role, clientsItem);

  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const clientId = searchParams.get("client") ?? undefined;
  const requirementId = clientId ? (searchParams.get("requirement") ?? undefined) : undefined;

  // No client = every client in the caller's scope (T-2492).
  const { data, isPending, error, isFetching } = useClientTracker({ clientId, requirementId, q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const stageName = useStageName();

  const onClient = (value: string | undefined) => setParams({ client: value ?? null, requirement: null, page: null });
  const columns = data ? trackerColumns(data.fields, data.items, { clientChosen: clientId !== undefined, stageName }) : [];
  const filtered = Boolean(q || clientId);

  return (
    <>
      <PageHeader title={title} description={purpose} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
          <div className="w-full sm:w-56">
            {readsClients ? <ClientFilter value={clientId} onChange={onClient} /> : <OwnClientFilter value={clientId} onChange={onClient} />}
          </div>
          {clientId && (
            <div className="w-full sm:w-56">
              <RequirementFilter clientId={clientId} value={requirementId} onChange={(v) => setParams({ requirement: v ?? null, page: null })} />
            </div>
          )}
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search candidate or job" label="Search the client tracker" />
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
            icon={ClipboardList}
            title={filtered ? "No candidates match these filters" : "No candidates aligned yet"}
            hint={filtered ? "Try another client, job or search." : "Candidates show here once they are put forward for a client's jobs."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <div className="overflow-x-auto">
              <Table aria-busy={isFetching}>
                <TableHeader>
                  <TableRow>
                    {columns.map((c) => (
                      <TableHead key={c.key} className="text-overline whitespace-nowrap uppercase">
                        {c.label}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.items.map((row) => (
                    <TableRow key={row.id}>
                      {columns.map((c) => {
                        const text = c.cell(row);
                        return (
                          <TableCell key={c.key} className={c.key === "createdAt" || c.key === "interview" ? "tabular whitespace-nowrap" : undefined}>
                            {text ?? <span className="text-muted-foreground">—</span>}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
            </div>
          </div>
        )}
      </div>
    </>
  );
}

/** The client filter of a Recruiter: the clients of their open requirements (`GET /requirements/client-options`). */
function OwnClientFilter({ value, onChange }: { value: string | undefined; onChange: (value: string | undefined) => void }) {
  const search = useSettledSearch();
  const { items, props: paging } = pagedPicker(useTrackerClientOptions(search.q, true));
  return (
    <FilterSelect
      value={value}
      onChange={onChange}
      allLabel="All clients"
      label="Filter by client"
      noun="client"
      className="w-full"
      options={items?.map((c) => ({ id: c.id, label: c.name }))}
      hasMore={paging.hasMore}
      onLoadMore={paging.onLoadMore}
      isLoadingMore={paging.isLoadingMore}
      typed={search.typed}
      onType={search.setTyped}
    />
  );
}

/** One of the chosen client's jobs the caller works on, any status. */
function RequirementFilter({ clientId, value, onChange }: { clientId: string; value: string | undefined; onChange: (value: string | undefined) => void }) {
  const search = useSettledSearch();
  const { items, props: paging } = pagedPicker(useTrackerRequirementOptions(clientId, search.q));
  return (
    <FilterSelect
      value={value}
      onChange={onChange}
      allLabel="All positions"
      label="Filter by position"
      noun="position"
      className="w-full"
      options={items?.map((r) => ({ id: r.id, label: `${r.title} (${requirementCode(r.code)})` }))}
      hasMore={paging.hasMore}
      onLoadMore={paging.onLoadMore}
      isLoadingMore={paging.isLoadingMore}
      typed={search.typed}
      onType={search.setTyped}
    />
  );
}
