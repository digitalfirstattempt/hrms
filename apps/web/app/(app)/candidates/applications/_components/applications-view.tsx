"use client";

import { APPLICATION_SOURCES, DEFAULT_PAGE_SIZE, ROLE_LABEL, applicationSourceLabel, canAccess, findNavItem } from "@fa/shared";
import { Inbox, Lock } from "lucide-react";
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
import { requirementCode } from "@/lib/codes";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { ViewSwitch } from "../../_components/view-switch";
import { useApplicationJobOptions, useJobApplications, useViewJobApplication, type JobApplication } from "../../_components/queries";

const ALL = "all";

/**
 * Applications inside Candidates (T-1645, FLOW-021, FLOW-022, D-1190): the forms sent through public job links, in the
 * caller's scope, with where each came from, when staff first opened it, and a skill search. Nothing here makes a candidate.
 */
export function ApplicationsView() {
  const me = useCurrentUser();
  const item = findNavItem("candidates", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <ApplicationsBody />;
}

function ApplicationsBody() {
  const { get, page, setParams } = useListParams();
  const q = get("q");
  const skill = get("skill");
  const source = get("source");
  const unviewed = get("view") === "unviewed";
  const requirementId = get("job");
  const createdFrom = get("from");
  const createdTo = get("to");
  const jobs = useApplicationJobOptions();
  const [openId, setOpenId] = useState<string | null>(null);
  const view = useViewJobApplication();

  const { data, isPending, error, isFetching } = useJobApplications({
    q: q || undefined,
    skill: skill || undefined,
    source: source || undefined,
    unviewed: unviewed || undefined,
    requirementId: requirementId || undefined,
    createdFrom: createdFrom || undefined,
    createdTo: createdTo || undefined,
    page,
    pageSize: DEFAULT_PAGE_SIZE,
  });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const onSearch = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setParams({ q: String(form.get("q") ?? "").trim(), skill: String(form.get("skill") ?? "").trim(), source: String(form.get("source") ?? "").trim().toLowerCase(), from: String(form.get("from") ?? ""), to: String(form.get("to") ?? ""), page: null });
  };
  const filtered = Boolean(q || skill || source || unviewed || requirementId || createdFrom || createdTo);

  const toggle = (row: JobApplication) => {
    if (openId === row.id) {
      setOpenId(null);
      return;
    }
    setOpenId(row.id);
    if (!row.viewedAt) view.mutate(row.id);
  };

  return (
    <>
      <PageHeader
        title="Applications"
        description="Forms sent through public job links. Search by skill, see where each person came from, and open one to mark it seen."
        actions={<ViewSwitch current="applications" />}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <form role="search" onSubmit={onSearch} className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
          <SearchInput value={q} placeholder="Search name, phone or job" label="Search applications" />
          <Input key={`skill-${skill}`} name="skill" defaultValue={skill} placeholder="Skills, e.g. excel tally" aria-label="Search by skill" className="sm:w-52" maxLength={100} />
          <Input key={`source-${source}`} name="source" defaultValue={source} placeholder="Source, e.g. whatsapp" aria-label="Filter by source" list="application-sources" className="sm:w-44" maxLength={40} />
          <datalist id="application-sources">
            {APPLICATION_SOURCES.map((tag) => (
              <option key={tag} value={tag} label={applicationSourceLabel(tag)} />
            ))}
          </datalist>
          <Select value={requirementId || ALL} onValueChange={(v) => setParams({ job: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-52" aria-label="Filter by job">
              <SelectValue placeholder="All jobs" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All jobs</SelectItem>
              {jobs.data?.items.map((job) => (
                <SelectItem key={job.id} value={job.id}>
                  {requirementCode(job.code)} · {job.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input key={`from-${createdFrom}`} type="date" name="from" defaultValue={createdFrom} aria-label="Sent from date" className="sm:w-40" />
          <Input key={`to-${createdTo}`} type="date" name="to" defaultValue={createdTo} aria-label="Sent to date" className="sm:w-40" />
          <Select value={unviewed ? "unviewed" : ALL} onValueChange={(v) => setParams({ view: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-44" aria-label="Filter by seen">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All applications</SelectItem>
              <SelectItem value="unviewed">Not opened yet</SelectItem>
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
            icon={Inbox}
            title={filtered ? "No applications match" : "No applications yet"}
            hint={filtered ? "Try another search, or clear the filters." : "Turn on a public link from a requirement's page. What people send shows up here."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Applicant</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Job</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Source</TableHead>
                  <TableHead className="w-0 text-overline text-right uppercase">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => (
                  <ApplicationRow key={row.id} row={row} open={openId === row.id} onToggle={() => toggle(row)} />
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

function SourceText({ row }: { row: JobApplication }) {
  return (
    <span className="block">
      <span className="block">{applicationSourceLabel(row.source)}</span>
      {(row.utmMedium || row.utmCampaign) && <span className="block text-xs text-muted-foreground">{[row.utmMedium, row.utmCampaign].filter(Boolean).join(" · ")}</span>}
    </span>
  );
}

function ApplicationRow({ row, open, onToggle }: { row: JobApplication; open: boolean; onToggle: () => void }) {
  const jobText = `${requirementCode(row.requirement.code)} · ${row.requirement.title}`;
  return (
    <>
      <TableRow>
        <TableCell className="whitespace-normal sm:whitespace-nowrap">
          <span className="block font-medium">
            {row.name}
            {row.viewedAt ? (
              <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs font-normal text-muted-foreground">Viewed</span>
            ) : (
              <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-normal text-primary">New</span>
            )}
          </span>
          <span className="block text-xs text-muted-foreground">
            {row.phone}
            {row.email ? ` · ${row.email}` : ""}
          </span>
          <span className="block text-xs text-muted-foreground">Sent {formatDateTimeWithYear(row.createdAt)}</span>
          <div className="mt-2 space-y-1 text-xs sm:hidden">
            <span className="block">{jobText}</span>
            <SourceText row={row} />
          </div>
        </TableCell>
        <TableCell className="hidden whitespace-normal sm:table-cell">{jobText}</TableCell>
        <TableCell className="hidden whitespace-normal sm:table-cell">
          <SourceText row={row} />
        </TableCell>
        <TableCell className="text-right whitespace-nowrap">
          <Button variant="outline" size="sm" onClick={onToggle} aria-expanded={open} aria-label={`${open ? "Hide" : "Open"} application of ${row.name}`}>
            {open ? "Hide" : "Open"}
          </Button>
        </TableCell>
      </TableRow>
      {open && (
        <TableRow>
          <TableCell colSpan={4} className="whitespace-normal">
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Skills</dt>
              <dd className="break-words">{row.skills ?? "—"}</dd>
              <dt className="text-muted-foreground">Note</dt>
              <dd className="break-words whitespace-pre-line">{row.note ?? "—"}</dd>
              <dt className="text-muted-foreground">First opened</dt>
              <dd>{row.viewedAt ? `${formatDateTimeWithYear(row.viewedAt)}${row.viewedBy ? ` by ${row.viewedBy.name}` : ""}` : "Just now"}</dd>
            </dl>
          </TableCell>
        </TableRow>
      )}
    </>
  );
}
