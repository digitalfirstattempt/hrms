"use client";

import {
  DEFAULT_PAGE_SIZE,
  ROLE_LABEL,
  SLA_CLOCKS,
  SLA_CLOCK_LABEL,
  SLA_CLOCK_WAITING_FOR,
  SLA_STATES,
  SLA_STATE_LABEL,
  canAccess,
  findNavItem,
  type SlaClock,
} from "@fa/shared";
import { Lock, MessageSquareText, Timer, UserCheck, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { StatusBadge } from "@/components/patterns/status-badge";
import { ViewSwitch } from "@/components/patterns/view-switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { candidateCode, requirementCode } from "@/lib/codes";
import { dayOnlyInterview, formatDateTime } from "@/lib/datetime";
import { listParamsUrl, useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { useSla, type SlaRow } from "./queries";

const ALL = "all";
const CLOCK_ICON: Record<SlaClock, LucideIcon> = { FEEDBACK: MessageSquareText, SHORTLIST: Users, JOINING: UserCheck };

/** Hours as "5h" under two days, "3d" after: the same rule as the API's notices. */
function span(hours: number) {
  return hours < 48 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

/**
 * The SLA tracker (T-889, F-156): running clocks for interview feedback, shortlist and joining against
 * the Owner's targets (D-198). The API works out every state, deadline and count (D-200); this page
 * prints them. One clock at a time, in `?clock`; `?state` and `?q` filter it.
 */
export function SlaView() {
  const me = useCurrentUser();
  const item = findNavItem("sla", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}.`} />;
  }
  return <SlaList description={item.purpose} />;
}

/** The body, rendered only for roles that may open it, so a refused role never calls the API. */
function SlaList({ description }: { description: string }) {
  const { searchParams, page, setParams } = useListParams();
  const clock = SLA_CLOCKS.find((c) => c === searchParams.get("clock")) ?? "FEEDBACK";
  const state = SLA_STATES.find((s) => s === searchParams.get("state"));
  const q = searchParams.get("q") ?? "";

  const { data, isPending, error, isFetching } = useSla({ clock, state, q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const counts = data?.counts.find((c) => c.clock === clock);
  const filtered = Boolean(q || state);
  const views = SLA_CLOCKS.map((key) => {
    const count = data?.counts.find((c) => c.clock === key);
    return {
      key,
      label: count && count.breached > 0 ? `${SLA_CLOCK_LABEL[key]} (${count.breached} breached)` : SLA_CLOCK_LABEL[key],
      href: listParamsUrl("/sla", searchParams, { clock: key === "FEEDBACK" ? null : key, page: null }),
      icon: CLOCK_ICON[key],
    };
  });

  return (
    <>
      <PageHeader title="SLA tracker" description={description} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <ViewSwitch label="SLA clocks" views={views} current={clock} />
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search candidate, job or client" label="Search SLA clocks" />
          <Select value={state ?? ALL} onValueChange={(v) => setParams({ state: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-44" aria-label="Filter by state">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All running</SelectItem>
              {SLA_STATES.map((s) => (
                <SelectItem key={s} value={s}>
                  {SLA_STATE_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {counts && (
          <p className="text-sm text-muted-foreground">
            Target {span(counts.targetHours)}. {counts.running} running, {counts.breached} breached, waiting for {SLA_CLOCK_WAITING_FOR[clock]}.
          </p>
        )}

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
            icon={Timer}
            title={filtered ? "No clocks match these filters" : `No ${SLA_CLOCK_LABEL[clock].toLowerCase()} clocks running`}
            hint={filtered ? "Try another state or search." : `Nothing is waiting for ${SLA_CLOCK_WAITING_FOR[clock]}.`}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Candidate</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Job</TableHead>
                  <TableHead className="hidden text-overline uppercase lg:table-cell">Recruiter</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Started</TableHead>
                  <TableHead className="text-overline uppercase">Clock</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => (
                  <SlaRowView key={row.interviewId ?? row.submissionId} row={row} />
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

function SlaRowView({ row }: { row: SlaRow }) {
  const breached = row.state === "BREACHED";
  const round = row.round === null ? "" : `, round ${row.round}`;
  return (
    <TableRow>
      <TableCell className="min-w-40 max-w-64">
        <Link href={`/candidates/pipeline?candidate=${row.candidate.id}`} className="block font-medium whitespace-normal hover:underline">
          {row.candidate.name}
        </Link>
        <span className="block font-mono text-xs text-muted-foreground">{candidateCode(row.candidate.code)}</span>
        <span className="block text-xs whitespace-normal text-muted-foreground md:hidden">
          {row.requirement.title} · {row.client.name}
          {round}
        </span>
      </TableCell>
      <TableCell className="hidden min-w-40 max-w-64 md:table-cell">
        <span className="block font-medium whitespace-normal">{row.requirement.title}</span>
        <span className="block text-xs whitespace-normal text-muted-foreground">
          <span className="font-mono">{requirementCode(row.requirement.code)}</span> · {row.client.name}
          {round}
        </span>
      </TableCell>
      <TableCell className="hidden whitespace-nowrap lg:table-cell">{row.owner.name}</TableCell>
      <TableCell className="hidden whitespace-nowrap tabular sm:table-cell">{dayOnlyInterview(row) ?? formatDateTime(row.startedAt)}</TableCell>
      <TableCell className="min-w-32">
        <StatusBadge tone={breached ? "danger" : "success"}>{breached ? `${span(row.overdueHours)} over` : "On track"}</StatusBadge>
        <span className="mt-1 block text-xs whitespace-normal text-muted-foreground">
          {span(row.elapsedHours)} elapsed · due {formatDateTime(row.dueAt)}
        </span>
      </TableCell>
    </TableRow>
  );
}
