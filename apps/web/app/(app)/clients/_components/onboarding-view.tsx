"use client";

import {
  CLIENT_ONBOARDING_STATUSES,
  CLIENT_ONBOARDING_STATUS_LABEL,
  DEFAULT_PAGE_SIZE,
  ROLE_LABEL,
  canAccess,
  canManageClientOnboarding,
  clientOnboardingCode,
  findNavItem,
} from "@fa/shared";
import { Link2, Lock, Plus } from "lucide-react";
import { useState } from "react";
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
import { ClientsViewSwitch } from "./clients-view-switch";
import { OnboardingInvites } from "./onboarding-invites";
import { OnboardingLinkDialog } from "./onboarding-link-dialog";
import { OnboardingStatusBadge } from "./onboarding-status-badge";
import { OnboardingSubmissionSheet } from "./onboarding-submission-sheet";
import { useOnboardingSubmissions } from "./onboarding-queries";

const ALL = "all";

/**
 * Client self-onboarding (T-830, F-097, D-324), Owner and Managers: the links issued to clients and
 * what came back through them, approved into a client or rejected. Tab, status, search, page and the
 * open submission live in the URL. The API enforces roles and scope; this only hides things.
 */
export function OnboardingView() {
  const me = useCurrentUser();
  const item = findNavItem("clients", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item) || !canManageClientOnboarding(me.role)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't manage client onboarding. Ask your manager if you need it.`} />;
  }
  return <OnboardingBody />;
}

function OnboardingBody() {
  const [creating, setCreating] = useState(false);
  const { searchParams, setParams } = useListParams();
  const tab = searchParams.get("tab") === "links" ? "links" : "submissions";

  return (
    <>
      <PageHeader
        title="Client onboarding"
        description="Send a client a link to give you their company details and documents. Review what comes back, then approve it into a client or reject it."
        actions={
          <div className="flex max-w-full flex-wrap items-center gap-2">
            <ClientsViewSwitch current="onboarding" />
            <Button type="button" size="sm" onClick={() => setCreating(true)}>
              <Plus /> New link
            </Button>
          </div>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div role="tablist" aria-label="Onboarding" className="inline-flex w-fit gap-1 rounded-lg bg-muted p-[3px] text-sm">
          {(
            [
              ["submissions", "Submissions"],
              ["links", "Links"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setParams({ tab: key === "submissions" ? null : key, page: null, q: null, status: null, state: null, open: null })}
              className={`h-7 rounded-md px-3 font-medium transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none ${tab === key ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === "submissions" ? <Submissions /> : <OnboardingInvites />}
      </div>
      <OnboardingLinkDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}

function Submissions() {
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const status = CLIENT_ONBOARDING_STATUSES.find((s) => s === searchParams.get("status"));
  const openId = searchParams.get("open");
  const { data, isPending, error, isFetching } = useOnboardingSubmissions({ q: q || undefined, status, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const filtered = Boolean(q || status);

  return (
    <>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search company, city or code" label="Search submissions" />
        <Select value={status ?? ALL} onValueChange={(v) => setParams({ status: v === ALL ? null : v, page: null })}>
          <SelectTrigger className="w-full sm:w-52" aria-label="Filter by status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All statuses</SelectItem>
            {CLIENT_ONBOARDING_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {CLIENT_ONBOARDING_STATUS_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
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
          icon={Link2}
          title={filtered ? "No submissions match these filters" : "Nothing submitted yet"}
          hint={filtered ? "Try another filter or search." : "Create a link with New link and send it to the client. What they send shows up here."}
        />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">Company</TableHead>
                <TableHead className="hidden text-overline uppercase md:table-cell">Contact</TableHead>
                <TableHead className="hidden text-overline uppercase sm:table-cell">Documents</TableHead>
                <TableHead className="text-overline uppercase">Status</TableHead>
                <TableHead className="hidden text-overline uppercase lg:table-cell">Submitted</TableHead>
                <TableHead className="w-24 text-overline uppercase">
                  <span className="sr-only">Open</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="min-w-32 max-w-72 whitespace-normal">
                    <span className="block font-medium">{s.companyName}</span>
                    <span className="block font-mono text-xs text-muted-foreground">{clientOnboardingCode(s.code)}</span>
                    {s.city && <span className="block text-xs text-muted-foreground">{s.city}</span>}
                  </TableCell>
                  <TableCell className="hidden md:table-cell">{s.primaryContactName ?? "—"}</TableCell>
                  <TableCell className="tabular hidden sm:table-cell">{s.documentCount}</TableCell>
                  <TableCell>
                    <OnboardingStatusBadge status={s.status} />
                  </TableCell>
                  <TableCell className="hidden lg:table-cell">{formatDateTime(s.submittedAt)}</TableCell>
                  <TableCell>
                    <Button type="button" variant="outline" size="sm" onClick={() => setParams({ open: s.id })} aria-label={`Open ${s.companyName}`}>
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
      <OnboardingSubmissionSheet id={openId} onClose={() => setParams({ open: null })} />
    </>
  );
}
