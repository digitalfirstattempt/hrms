"use client";

import { useState } from "react";
import {
  DEFAULT_PAGE_SIZE,
  ROLE_LABEL,
  SUPPORT_REQUEST_CATEGORIES,
  SUPPORT_REQUEST_CATEGORY_LABEL,
  SUPPORT_REQUEST_STATUSES,
  SUPPORT_REQUEST_STATUS_LABEL,
  canAccess,
  findNavItem,
} from "@fa/shared";
import { Inbox, LifeBuoy, Lock, Plus } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { SupportRequestStatusBadge } from "@/components/patterns/support-request-status-badge";
import { ViewSwitch } from "@/components/patterns/view-switch";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supportRequestCode } from "@/lib/codes";
import { formatDateTime } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { RaiseSheet } from "./raise-sheet";
import { RequestSheet } from "./request-sheet";
import { usePlatformSupportRequests, useSupportAccess, useSupportRequests, type SupportRequest } from "./queries";

const ALL = "all";

/**
 * SaaS support desk (T-828, F-095, D-700): an agency's requests to the platform, with a sheet to follow or
 * withdraw one; a platform operator also gets an inbox of every agency's requests to take, assign and end.
 * The API narrows the lists and enforces every step; status, category, search and page live in the URL.
 */
export function SupportView() {
  const me = useCurrentUser();
  const item = findNavItem("support", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <SupportDesk />;
}

function SupportDesk() {
  const [openId, setOpenId] = useState<string | null>(null);
  const [raising, setRaising] = useState(false);
  const access = useSupportAccess();
  const { searchParams, page, setParams } = useListParams();
  const platform = Boolean(access.data?.platform) && searchParams.get("view") === "platform";
  const q = searchParams.get("q") ?? "";
  const status = SUPPORT_REQUEST_STATUSES.find((s) => s === searchParams.get("status"));
  const category = SUPPORT_REQUEST_CATEGORIES.find((c) => c === searchParams.get("category"));
  const mine = searchParams.get("mine") === "1";
  const params = { q: q || undefined, status, category, page, pageSize: DEFAULT_PAGE_SIZE };
  const agencyList = useSupportRequests(params);
  const platformList = usePlatformSupportRequests({ ...params, mine: mine || undefined }, platform);
  const { data, isPending, error, isFetching } = platform ? platformList : agencyList;
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const filtered = Boolean(q || status || category || mine);
  // The sheet reads the request from the page that is showing, so a step refreshes it in place.
  const open = data?.items.find((request) => request.id === openId) ?? null;

  const views = [
    { key: "agency", label: "Our requests", href: "/support", icon: LifeBuoy },
    { key: "platform", label: "Platform inbox", href: "/support?view=platform", icon: Inbox },
  ] as const;

  return (
    <>
      <PageHeader
        title="Support"
        description={platform ? "Requests from every agency: take them, give them to someone and record how they ended." : "Ask the platform for help and follow each request to its answer."}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {access.data?.platform && <ViewSwitch label="Support views" views={views} current={platform ? "platform" : "agency"} />}
            {!platform && (
              <Button type="button" onClick={() => setRaising(true)}>
                <Plus aria-hidden /> New request
              </Button>
            )}
          </div>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder={platform ? "Search subject or agency" : "Search subject"} label="Search requests" />
          <Select value={status ?? ALL} onValueChange={(v) => setParams({ status: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-40" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All statuses</SelectItem>
              {SUPPORT_REQUEST_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {SUPPORT_REQUEST_STATUS_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={category ?? ALL} onValueChange={(v) => setParams({ category: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-48" aria-label="Filter by category">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All categories</SelectItem>
              {SUPPORT_REQUEST_CATEGORIES.map((c) => (
                <SelectItem key={c} value={c}>
                  {SUPPORT_REQUEST_CATEGORY_LABEL[c]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {platform && (
            <Button type="button" variant={mine ? "default" : "outline"} aria-pressed={mine} onClick={() => setParams({ mine: mine ? null : "1", page: null })}>
              Assigned to me
            </Button>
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
            icon={LifeBuoy}
            title={filtered ? "No requests match these filters" : "No requests yet"}
            hint={filtered ? "Try another filter or search." : platform ? "When an agency asks for help, it shows up here." : "Use New request when you need the platform's help."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Request</TableHead>
                  {platform && <TableHead className="hidden text-overline uppercase md:table-cell">Agency</TableHead>}
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Category</TableHead>
                  <TableHead className="text-overline uppercase">Status</TableHead>
                  <TableHead className="hidden text-overline uppercase lg:table-cell">Raised</TableHead>
                  <TableHead className="w-24 text-overline uppercase">
                    <span className="sr-only">Open</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((request) => (
                  <RequestRow key={request.id} request={request} platform={platform} onOpen={() => setOpenId(request.id)} />
                ))}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
            </div>
          </div>
        )}
      </div>
      <RequestSheet request={open} platform={platform} onOpenChange={(next) => !next && setOpenId(null)} />
      <RaiseSheet open={raising} onOpenChange={setRaising} onRaised={(request) => setOpenId(request.id)} />
    </>
  );
}

function RequestRow({ request, platform, onOpen }: { request: SupportRequest; platform: boolean; onOpen: () => void }) {
  return (
    <TableRow>
      <TableCell className="min-w-44 max-w-72">
        <span className="block font-mono text-xs text-muted-foreground">{supportRequestCode(request.code)}</span>
        <span className="block font-medium whitespace-normal">{request.subject}</span>
        {platform && <span className="block text-xs text-muted-foreground md:hidden">{request.agency.name}</span>}
      </TableCell>
      {platform && <TableCell className="hidden md:table-cell">{request.agency.name}</TableCell>}
      <TableCell className="hidden whitespace-normal sm:table-cell">{SUPPORT_REQUEST_CATEGORY_LABEL[request.category]}</TableCell>
      <TableCell>
        <SupportRequestStatusBadge status={request.status} />
      </TableCell>
      <TableCell className="hidden whitespace-nowrap lg:table-cell">{formatDateTime(request.createdAt)}</TableCell>
      <TableCell>
        <Button type="button" variant="outline" size="sm" onClick={onOpen} aria-label={`Open request ${supportRequestCode(request.code)}`}>
          Open
        </Button>
      </TableCell>
    </TableRow>
  );
}
