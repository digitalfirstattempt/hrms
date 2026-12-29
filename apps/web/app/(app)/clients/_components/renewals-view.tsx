"use client";

import { Button } from "@/components/ui/button";
import {
  AGREEMENT_RENEWAL_STATUS_LABEL,
  AGREEMENT_RENEWAL_VIEWS,
  DEFAULT_PAGE_SIZE,
  RATE_ESCALATION_STATUSES,
  RENEWAL_READ_ROLES,
  ROLE_LABEL,
  canAccess,
  findNavItem,
} from "@fa/shared";
import { CalendarClock, Lock } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { clientCode } from "@/lib/codes";
import { formatBusinessDate } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { useCan } from "@/lib/permissions";
import { AgreementRenewalActions } from "./agreement-renewal-actions";
import { RateEscalationActions } from "./rate-escalation-actions";
import { escalationSummary } from "./rate-escalation-text";
import { RenewalStatusBadge } from "./renewal-status-badge";
import { useAgreementRenewals, useRateEscalationWorklist } from "./renewal-queries";

/**
 * Phone layout of both worklist tables (T-1123): under `md` each row is a bordered card with its cells stacked and the
 * actions last, so nothing scrolls sideways; from `md` up it is the plain table. One DOM, so the actions exist once.
 */
const CARD_TABLE = "max-md:block";
const CARD_HEAD = "max-md:hidden";
const CARD_BODY = "max-md:flex max-md:flex-col max-md:gap-3 max-md:p-3 max-md:[&_tr:last-child]:border";
const CARD_ROW = "max-md:flex max-md:flex-col max-md:gap-1.5 max-md:rounded-lg max-md:border max-md:p-3";
const CARD_CELL = "max-md:block max-md:min-w-0 max-md:max-w-none max-md:p-0";

const VIEW_LABEL = { OPEN: "To decide", ...AGREEMENT_RENEWAL_STATUS_LABEL } as const;
const EXPIRY_TONE: Record<string, Tone> = { EXPIRED: "danger", EXPIRING: "warning", OK: "neutral", NONE: "neutral" };

/** "Expires in 5 days" / "Expired 3 days ago", from the API's `daysLeft`. */
function expiryText(days: number | null): string {
  if (days === null) return "No expiry date";
  if (days < 0) return days === -1 ? "Expired yesterday" : `Expired ${-days} days ago`;
  if (days === 0) return "Expires today";
  return days === 1 ? "Expires tomorrow" : `Expires in ${days} days`;
}

/**
 * Renewals and rate escalation (T-908, F-175, D-363 to D-365): the worklist of agreements ending
 * within the Owner's alert window (or ended) with Renew, and the rate escalation schedules with
 * Propose. Owner, Manager, Team Lead and Accounts open it; only Owner and Manager act. The API
 * enforces roles and scope; tab, filters and page live in the URL.
 */
export function RenewalsView() {
  const me = useCurrentUser();
  const item = findNavItem("clients", me.role);
  if (!item || !canAccess(me.role, item) || !RENEWAL_READ_ROLES.some((r) => r === me.role)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't see renewals. Ask your manager if you need it.`} />;
  }
  return <RenewalsBody />;
}

const TABS = [
  { value: "agreements", label: "Agreements" },
  { value: "escalations", label: "Rate escalations" },
] as const;

function RenewalsBody() {
  const { searchParams, setParams } = useListParams();
  const seesAgreements = useCan("client_agreements", "view");
  const seesEscalations = useCan("client_rate_escalations", "view");
  const tabs = TABS.filter((t) => (t.value === "agreements" ? seesAgreements : seesEscalations));
  // A tab the person may not open falls back to the one they may; the sidebar child needs either (`anyPermission`).
  const tab = (tabs.find((t) => t.value === searchParams.get("tab")) ?? tabs[0])?.value;
  if (!tab) return <EmptyState icon={Lock} title="No access" hint="You can't see renewals. Ask your manager if you need them." />;
  return (
    <>
      <PageHeader
        title="Renewals and rate escalation"
        description="Agreements and client contracts that end soon, and the rate rises planned for each client. A proposed rise is a fee revision that waits for approval."
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div role="tablist" aria-label="Renewals" className="inline-flex w-fit gap-1 rounded-lg bg-muted p-[3px] text-sm">
          {tabs.map(({ value: key, label }) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setParams({ tab: key === "agreements" ? null : key, page: null, q: null, view: null, status: null, due: null })}
              className={`h-7 rounded-md px-3 font-medium transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none ${tab === key ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === "agreements" ? <Agreements /> : <Escalations />}
      </div>
    </>
  );
}

function ClientCell({ client }: { client: { id: string; code: number; name: string } }) {
  return (
    <TableCell className={`min-w-32 max-w-60 whitespace-normal ${CARD_CELL}`}>
      <Link href={`/clients?open=${client.id}`} className="block font-medium hover:underline">
        {client.name}
      </Link>
      <span className="block font-mono text-xs text-muted-foreground">{clientCode(client.code)}</span>
    </TableCell>
  );
}

function Agreements() {
  const canWrite = useCan("client_agreements", "edit");
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const view = AGREEMENT_RENEWAL_VIEWS.find((v) => v === searchParams.get("view")) ?? "OPEN";
  const { data, isPending, error, isFetching } = useAgreementRenewals({ q: q || undefined, view, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  return (
    <>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search client or agreement" label="Search agreements" />
        <Select value={view} onValueChange={(v) => setParams({ view: v === "OPEN" ? null : v, page: null })}>
          <SelectTrigger className="w-full sm:w-48" aria-label="Filter by renewal">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {AGREEMENT_RENEWAL_VIEWS.map((v) => (
              <SelectItem key={v} value={v}>
                {VIEW_LABEL[v]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <ListSkeleton />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title={view === "OPEN" ? "Nothing to renew" : "Nothing here"}
          hint={view === "OPEN" ? `No agreement or client contract ends within ${data.withinDays} days or is waiting after its end date.${q ? " Try another search." : ""}` : q ? "No agreement with this status matches your search. Try another search." : "No agreement has this status."}
        />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching} className={CARD_TABLE}>
            <TableHeader className={CARD_HEAD}>
              <TableRow>
                <TableHead className="text-overline uppercase">Client</TableHead>
                <TableHead className="text-overline uppercase">Agreement</TableHead>
                <TableHead className="text-overline uppercase">Ends</TableHead>
                {canWrite && <TableHead className="text-overline uppercase">Action</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody className={CARD_BODY}>
              {data.items.map(({ client, agreement, endsOn, daysLeft }) => (
                <TableRow key={agreement?.id ?? client.id} className={CARD_ROW}>
                  <ClientCell client={client} />
                  <TableCell className={`min-w-32 max-w-72 whitespace-normal ${CARD_CELL}`}>
                    <span className="block font-medium">{agreement?.title ?? "Contract end date on the client"}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-1.5">
                      <StatusBadge tone={EXPIRY_TONE[agreement?.expiry.state ?? "EXPIRING"]}>{expiryText(daysLeft)}</StatusBadge>
                      {agreement && <RenewalStatusBadge status={agreement.renewalStatus} />}
                    </span>
                  </TableCell>
                  <TableCell className={`${CARD_CELL} max-md:text-sm max-md:text-muted-foreground`}>
                    <span className="md:hidden">Ends </span>
                    {formatBusinessDate(endsOn)}
                  </TableCell>
                  {canWrite && (
                    <TableCell className={`whitespace-normal ${CARD_CELL} max-md:mt-1.5`}>
                      {agreement ? (
                        <AgreementRenewalActions clientId={client.id} agreement={agreement} />
                      ) : (
                        <Button asChild variant="outline" size="sm">
                          <Link href={`/clients?open=${client.id}`}>Open client</Link>
                        </Button>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
          </div>
        </div>
      )}
    </>
  );
}

function Escalations() {
  const canWrite = useCan("client_rate_escalations", "edit");
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const status = RATE_ESCALATION_STATUSES.find((s) => s === searchParams.get("status")) ?? "ACTIVE";
  const due = searchParams.get("due") === "1";
  const { data, isPending, error, isFetching } = useRateEscalationWorklist({ q: q || undefined, status, due: due || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  return (
    <>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search client" label="Search rate escalations" />
        <Select value={status === "ACTIVE" && due ? "DUE" : status} onValueChange={(v) => setParams({ status: v === "ACTIVE" || v === "DUE" ? null : v, due: v === "DUE" ? "1" : null, page: null })}>
          <SelectTrigger className="w-full sm:w-52" aria-label="Filter schedules">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ACTIVE">Active</SelectItem>
            <SelectItem value="DUE">Ready to propose</SelectItem>
            <SelectItem value="ENDED">Ended</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <ListSkeleton />
      ) : data.items.length === 0 ? (
        <EmptyState icon={CalendarClock} title="No rate escalations" hint={`Open a client and use Schedule under Rate escalation to plan one.${q || due || status === "ENDED" ? " Try another filter or search." : ""}`} />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching} className={CARD_TABLE}>
            <TableHeader className={CARD_HEAD}>
              <TableRow>
                <TableHead className="text-overline uppercase">Client</TableHead>
                <TableHead className="text-overline uppercase">Escalation</TableHead>
                <TableHead className="text-overline uppercase">Reason</TableHead>
                {canWrite && <TableHead className="text-overline uppercase">Action</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody className={CARD_BODY}>
              {data.items.map((e) => (
                <TableRow key={e.id} className={CARD_ROW}>
                  <ClientCell client={e.client} />
                  <TableCell className={`min-w-32 max-w-72 whitespace-normal ${CARD_CELL}`}>
                    <span className="block font-medium">{escalationSummary(e)}</span>
                    {e.dueState && (
                      <StatusBadge tone={e.dueState === "OVERDUE" ? "danger" : e.dueState === "DUE" ? "warning" : "neutral"}>
                        {e.dueState === "SCHEDULED" ? `From ${formatBusinessDate(e.proposeFrom)}` : e.dueState === "DUE" ? "Ready to propose" : "Overdue"}
                      </StatusBadge>
                    )}
                  </TableCell>
                  <TableCell className={`max-w-60 whitespace-normal ${CARD_CELL} max-md:text-sm max-md:text-muted-foreground`}>{e.reason}</TableCell>
                  {canWrite && (
                    <TableCell className={`whitespace-normal ${CARD_CELL} max-md:mt-1.5`}>
                      <RateEscalationActions clientId={e.client.id} escalation={e} />
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
          </div>
        </div>
      )}
    </>
  );
}

function ListSkeleton() {
  return (
    <div className="grid gap-2 rounded-xl border bg-card p-4">
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} className="h-10" />
      ))}
    </div>
  );
}
