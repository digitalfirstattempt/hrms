"use client";

import {
  DEFAULT_PAGE_SIZE,
  ROLE_LABEL,
  STAGE_REQUEST_STATUSES,
  STAGE_REQUEST_STATUS_LABEL,
  canAccess,
  findNavItem,
  isRecruiter,
  type StageRequestStatus,
} from "@fa/shared";
import { ClipboardCheck, Lock } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { candidateCode, requirementCode } from "@/lib/codes";
import { formatBusinessDate, formatDateTime } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { STICKY_ACTION } from "@/lib/sticky-action";
import { cn } from "@/lib/utils";
import { moveTargetText } from "../../_components/submission-format";
import { ViewSwitch } from "../../_components/view-switch";
import { DecisionDialog, type Decision } from "./decision-dialog";
import { STAGE_REQUEST_TONE } from "./format";
import { useStageRequests, type StageRequest } from "./queries";
import { useStageName } from "@/lib/pipeline-config";
import { useCan } from "@/lib/permissions";

const ALL = "all";

/**
 * Stage-change requests inside Candidates (T-800, D-133): the asks of anyone who may not move a candidate to
 * Selected, Joined or Dropped themselves, with their status, who and when. The client's Manager approves or rejects
 * (T-2516, D-22516), and for Joined the client's onboarding owner (T-2363, D-22363); whoever asked cancels their own. Rows follow the caller's scope and the buttons follow `canDecide` / `canCancel` (API).
 */
export function RequestsView() {
  const me = useCurrentUser();
  const item = findNavItem("candidates", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <RequestsBody />;
}

/** The module body, rendered only for roles that may open it, so a refused role never calls the API. */
function RequestsBody() {
  const me = useCurrentUser();
  const { get, page, setParams } = useListParams();
  const decides = !isRecruiter(me.role);
  const mayDecide = useCan("stage_requests", "approve");
  const mayCancel = useCan("stage_requests", "create");
  const view = decides && get("view") !== "all" ? "decide" : "all";
  const q = get("q");
  const status = STAGE_REQUEST_STATUSES.find((s) => s === get("status"));
  const [deciding, setDeciding] = useState<Decision | null>(null);

  const { data, isPending, error, isFetching } = useStageRequests(
    view === "decide"
      ? { toDecide: true, q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE }
      : { status, q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE },
  );
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  return (
    <>
      <PageHeader
        title="Stage requests"
        description="Requests to move a candidate to Selected or Dropped, or back from Selected or Joined. The client's Manager approves them. A move to Joined goes to the client's onboarding owner, who confirms it."
        actions={<ViewSwitch current="requests" />}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-wrap items-center gap-3">
          {decides && (
            <Tabs value={view} onValueChange={(v) => setParams({ view: v === "decide" ? null : v, status: null, page: null })}>
              <TabsList>
                <TabsTrigger value="decide">To approve</TabsTrigger>
                <TabsTrigger value="all">All requests</TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          {view === "all" && (
            <Select value={status ?? ALL} onValueChange={(v) => setParams({ status: v === ALL ? null : v, page: null })}>
              <SelectTrigger className="w-40" aria-label="Filter by status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All statuses</SelectItem>
                {STAGE_REQUEST_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {STAGE_REQUEST_STATUS_LABEL[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <div className="min-w-48 flex-1">
            <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search candidate, requirement or client" label="Search requests" />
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
            icon={ClipboardCheck}
            title={view === "decide" ? "Nothing to approve" : "No requests yet"}
            hint={
              view === "decide"
                ? "Selected and Dropped requests for the clients you manage, and Joined or Not joined requests for clients whose joinings you decide, show up here."
                : decides
                  ? "Nothing matches. Requests from your team show up here."
                  : "Open a candidate and use Move stage to ask for Selected, Joined or Dropped."
            }
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Candidate</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Move and reason</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Asked by</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Status</TableHead>
                  <TableHead className={cn("w-0 text-overline text-right uppercase", STICKY_ACTION)}>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((request) => {
                  const { candidate, requirement } = request.submission;
                  return (
                    <TableRow key={request.id} className="group">
                      <TableCell className="whitespace-normal sm:whitespace-nowrap">
                        <span className="block font-medium">{candidate.name}</span>
                        <span className="block text-xs text-muted-foreground">
                          <span className="font-mono">{candidateCode(candidate.code)}</span> · {requirement.title} (
                          <span className="font-mono">{requirementCode(requirement.code)}</span>) · {requirement.client.name}
                        </span>
                        <div className="mt-2 space-y-1 text-xs sm:hidden">
                          <RequestMove request={request} />
                          <RequestAsked request={request} />
                          <RequestStatus request={request} />
                        </div>
                      </TableCell>
                      <TableCell className="hidden sm:table-cell">
                        <RequestMove request={request} />
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap sm:table-cell">
                        <RequestAsked request={request} />
                      </TableCell>
                      <TableCell className="hidden sm:table-cell">
                        <RequestStatus request={request} />
                      </TableCell>
                      <TableCell className={cn("text-right whitespace-nowrap", STICKY_ACTION)}>
                        {mayDecide && request.canDecide && (
                          <span className="inline-flex flex-col gap-2 sm:flex-row">
                            <Button variant="outline" size="sm" onClick={() => setDeciding({ request, action: "reject" })} aria-label={`Reject request for ${candidate.name}`}>
                              Reject
                            </Button>
                            <Button size="sm" onClick={() => setDeciding({ request, action: "approve" })} aria-label={`Approve request for ${candidate.name}`}>
                              Approve
                            </Button>
                          </span>
                        )}
                        {mayCancel && request.canCancel && (
                          <Button variant="outline" size="sm" onClick={() => setDeciding({ request, action: "cancel" })} aria-label={`Cancel request for ${candidate.name}`}>
                            Cancel
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
            </div>
          </div>
        )}
      </div>
      <DecisionDialog decision={deciding} onOpenChange={(open) => !open && setDeciding(null)} />
    </>
  );
}

function RequestMove({ request }: { request: StageRequest }) {
  const stageLabel = useStageName();
  return (
    <>
      <span className="block sm:whitespace-nowrap">
        {stageLabel(request.fromStage)} → {moveTargetText(request, stageLabel)}
      </span>
      {request.droppedOn && <span className="block text-xs text-muted-foreground">Drop day {formatBusinessDate(request.droppedOn)}</span>}
      {request.note && (
        <span className="block max-w-48 truncate text-xs text-muted-foreground" title={request.note}>
          “{request.note}”
        </span>
      )}
    </>
  );
}

function RequestAsked({ request }: { request: StageRequest }) {
  return (
    <>
      <span className="block">{request.requestedBy.name}</span>
      <span className="block text-xs text-muted-foreground">{formatDateTime(request.requestedAt)}</span>
    </>
  );
}

function RequestStatus({ request }: { request: StageRequest }) {
  return (
    <>
      <StatusBadge tone={STAGE_REQUEST_TONE[request.status as StageRequestStatus]}>{STAGE_REQUEST_STATUS_LABEL[request.status]}</StatusBadge>
      {request.status === "PENDING" && (
        <span className="mt-1 block text-xs text-muted-foreground sm:whitespace-nowrap">With {request.approver?.name ?? "the Owner"}</span>
      )}
      {request.decidedBy && request.decidedAt && (
        <span className="mt-1 block text-xs text-muted-foreground sm:whitespace-nowrap">
          {request.decidedBy.name} · {formatDateTime(request.decidedAt)}
        </span>
      )}
      {request.decisionNote && (
        <span
          className={cn("block text-xs text-muted-foreground", request.status === "OUT_OF_DATE" ? "max-w-48 whitespace-normal" : "max-w-40 truncate")}
          title={request.decisionNote}
        >
          “{request.decisionNote}”
        </span>
      )}
    </>
  );
}
