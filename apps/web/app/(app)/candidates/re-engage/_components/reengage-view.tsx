"use client";

import {
  CONTACT_CHANNEL_LABEL,
  CONTACT_OUTCOME_LABEL,
  DEFAULT_PAGE_SIZE,
  REENGAGE_CONTACT_FILTERS,
  REENGAGE_CONTACT_FILTER_LABEL,
  REENGAGE_DEFAULT_IDLE_DAYS,
  ROLE_LABEL,
  canAccess,
  findNavItem,
  type ReengageContactFilter,
} from "@fa/shared";
import { Lock, UserSearch } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchInput } from "@/components/patterns/search-box";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { candidateCode } from "@/lib/codes";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { formatExperience } from "@/lib/experience";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { STICKY_ACTION } from "@/lib/sticky-action";
import { cn } from "@/lib/utils";
import { ViewSwitch } from "../../_components/view-switch";
import { useReengagement, type ReengagementItem } from "../../_components/queries";
import { ContactDialog } from "./contact-dialog";
import { useStageName } from "@/lib/pipeline-config";

const ALL = "all";

/** Idle choices in days: nothing happened to the candidate for at least this long. 0 is "any time". */
const IDLE_CHOICES = [0, 30, 60, 90, 180, 365] as const;
const NOTICE_CHOICES = [0, 15, 30, 60, 90] as const;
/** Experience bands in whole months; bounds are inclusive, so bands never overlap; `max` is open at the top. The URL carries the band's key. */
const EXPERIENCE_BANDS = [
  { key: "0-11", label: "Up to 1 year", min: undefined, max: 11 },
  { key: "12-35", label: "1 to 3 years", min: 12, max: 35 },
  { key: "36-59", label: "3 to 5 years", min: 36, max: 59 },
  { key: "60-", label: "5 years or more", min: 60, max: undefined },
] as const;

/**
 * Candidate re-engagement inside Candidates (T-843, F-110, D-183 to D-185): past candidates who are not in a live pipeline,
 * with where they were last, and a log of every attempt to contact them. Rows, figures and the `canContact` flag come
 * from the API (data scope per role); nothing is sent from here.
 */
export function ReengageView() {
  const me = useCurrentUser();
  const item = findNavItem("candidates", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <ReengageBody />;
}

/** The module body, rendered only for roles that may open it, so a refused role never calls the API. */
function ReengageBody() {
  const { get, page, setParams } = useListParams();
  const q = get("q");
  const location = get("location");
  const contact = REENGAGE_CONTACT_FILTERS.find((c) => c === get("contact")) ?? "ready";
  const idleParam = IDLE_CHOICES.find((d) => String(d) === get("idle"));
  const idleDays = idleParam ?? REENGAGE_DEFAULT_IDLE_DAYS;
  const notice = NOTICE_CHOICES.find((n) => String(n) === get("notice"));
  const band = EXPERIENCE_BANDS.find((b) => b.key === get("exp"));
  const [open, setOpen] = useState<ReengagementItem | null>(null);

  const { data, isPending, error, isFetching } = useReengagement({
    q: q || undefined,
    location: location || undefined,
    contact,
    idleDays,
    maxNoticePeriodDays: notice,
    minExperienceMonths: band?.min,
    maxExperienceMonths: band?.max,
    page,
    pageSize: DEFAULT_PAGE_SIZE,
  });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const onSearch = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setParams({ q: String(form.get("q") ?? "").trim(), location: String(form.get("location") ?? "").trim(), page: null });
  };
  const filtered = Boolean(q || location || notice !== undefined || band || contact !== "ready" || idleDays !== REENGAGE_DEFAULT_IDLE_DAYS);

  return (
    <>
      <PageHeader
        title="Re-engage candidates"
        description="Past candidates with nothing in the pipeline. Call or message them, then log how it went here, so nobody is contacted twice."
        actions={<ViewSwitch current="re-engage" />}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <form role="search" onSubmit={onSearch} className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
          <SearchInput value={q} placeholder="Search name, phone, company, code or past role" label="Search candidates" />
          <Input key={location} name="location" defaultValue={location} placeholder="Location" aria-label="Filter by location" className="sm:w-36" maxLength={80} />
          <Select value={contact} onValueChange={(v) => setParams({ contact: v === "ready" ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-48" aria-label="Filter by contact">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {REENGAGE_CONTACT_FILTERS.map((c: ReengageContactFilter) => (
                <SelectItem key={c} value={c}>
                  {REENGAGE_CONTACT_FILTER_LABEL[c]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={String(idleDays)} onValueChange={(v) => setParams({ idle: Number(v) === REENGAGE_DEFAULT_IDLE_DAYS ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-44" aria-label="Filter by time since last activity">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {IDLE_CHOICES.map((d) => (
                <SelectItem key={d} value={String(d)}>
                  {d === 0 ? "Any time since activity" : `Idle ${d}+ days`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={band?.key ?? ALL} onValueChange={(v) => setParams({ exp: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-44" aria-label="Filter by experience">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Any experience</SelectItem>
              {EXPERIENCE_BANDS.map((b) => (
                <SelectItem key={b.key} value={b.key}>
                  {b.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={notice === undefined ? ALL : String(notice)} onValueChange={(v) => setParams({ notice: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-44" aria-label="Filter by notice period">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Any notice period</SelectItem>
              {NOTICE_CHOICES.map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {n === 0 ? "Can join at once" : `Within ${n} days`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <button type="submit" className="sr-only">
            Search
          </button>
        </form>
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
            icon={UserSearch}
            title={filtered ? "No candidates match" : "Nobody to re-engage"}
            hint={filtered ? "Try another search, or widen the filters." : "Candidates with no live pipeline, nothing new for a month and no recent contact show up here."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Candidate</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Last role</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Last contact</TableHead>
                  <TableHead className={cn("w-0 text-overline text-right uppercase", STICKY_ACTION)}>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="whitespace-normal sm:whitespace-nowrap">
                      <span className="block font-medium">{row.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        <span className="font-mono">{candidateCode(row.code)}</span> · {row.phone}
                        {row.currentCompany ? ` · ${row.currentCompany}` : ""}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {[row.currentLocation, formatExperience(row.experienceMonths), row.noticePeriodDays === null ? null : `Notice ${row.noticePeriodDays} d`, `Owner ${row.owner.name}`]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                      <div className="mt-2 space-y-1 text-xs sm:hidden">
                        <LastRole row={row} />
                        <LastContact row={row} />
                      </div>
                    </TableCell>
                    <TableCell className="hidden whitespace-normal sm:table-cell">
                      <LastRole row={row} />
                    </TableCell>
                    <TableCell className="hidden whitespace-normal sm:table-cell">
                      <LastContact row={row} />
                    </TableCell>
                    <TableCell className={cn("text-right whitespace-nowrap", STICKY_ACTION)}>
                      <Button variant={row.canContact ? "default" : "outline"} size="sm" onClick={() => setOpen(row)} aria-label={`${row.canContact ? "Log contact for" : "View contact log of"} ${row.name}`}>
                        {row.canContact ? "Log contact" : "View log"}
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
      </div>
      <ContactDialog row={open} onOpenChange={(next) => !next && setOpen(null)} />
    </>
  );
}

function LastRole({ row }: { row: ReengagementItem }) {
  const stageLabel = useStageName();
  const last = row.lastSubmission;
  if (!last) return <span className="block text-muted-foreground">Never submitted</span>;
  return (
    <span className="block">
      <span className="block">{last.requirementTitle}</span>
      <span className="block text-xs text-muted-foreground">
        {last.clientName} · {stageLabel(last.stage)} {formatDateTimeWithYear(last.updatedAt)}
        {last.rejectionReason ? ` · ${last.rejectionReason}` : ""}
      </span>
    </span>
  );
}

function LastContact({ row }: { row: ReengagementItem }) {
  const last = row.lastContact;
  if (!last) return <span className="block text-muted-foreground">Never contacted</span>;
  return (
    <span className="block">
      <span className="block">
        {CONTACT_CHANNEL_LABEL[last.channel]} · {CONTACT_OUTCOME_LABEL[last.outcome]}
      </span>
      <span className="block text-xs text-muted-foreground">
        {last.contactedBy.name} · {formatDateTimeWithYear(last.createdAt)}
        {row.contactCount > 1 ? ` · ${row.contactCount} contacts` : ""}
      </span>
    </span>
  );
}
