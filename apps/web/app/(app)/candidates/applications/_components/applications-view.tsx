"use client";

import {
  APPLICATION_CALL_STATUSES,
  APPLICATION_CALL_STATUS_LABEL,
  APPLICATION_CALL_STATUS_NONE,
  APPLICATION_SOURCES,
  DEFAULT_PAGE_SIZE,
  JOB_APPLICATION_EXPERIENCE_MAX_YEARS,
  JOB_APPLICATION_REMARK_MAX,
  ROLE_LABEL,
  applicationSourceLabel,
  canAccess,
  findNavItem,
  isOwner,
} from "@fa/shared";
import { Inbox, Lock } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { ErrorNote } from "@/components/patterns/error-note";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchInput } from "@/components/patterns/search-box";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCandidateFields, type CandidateField } from "@/lib/candidate-fields";
import { candidateCode, requirementCode } from "@/lib/codes";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { useListParams } from "@/lib/list-params";
import { CallCell, CallHistoryList, LogCallForm, callFilterFromParam } from "../../_components/call-status";
import { listCustomColumns } from "../../_components/custom-columns";
import { CustomColumnCells, CustomColumnHeads, CustomColumnLines, CustomValueDetails } from "../../_components/custom-value-columns";
import { useClampPage } from "@/lib/pagination";
import { useCan } from "@/lib/permissions";
import { saveBlob } from "@/lib/save-blob";
import { useCurrentUser } from "@/lib/session";
import { errorMessage } from "@/lib/api/errors";
import {
  useApplicationJobOptions,
  useApplicationCallLog,
  useApplicationSourceCounts,
  useConvertApplication,
  useDownloadApplicationResume,
  useJobApplications,
  useLastWrittenApplication,
  usePickApplication,
  useSetApplicationCallStatus,
  useSetApplicationRemark,
  useViewJobApplication,
  type JobApplication,
  type LimitedJobApplication,
  type ListedJobApplication,
} from "../../_components/queries";
import { PutForwardDialog } from "./put-forward-dialog";

const ALL = "all";

export { callFilterFromParam };

/**
 * Applications inside Candidates (T-1645, FLOW-021, FLOW-022, D-1190): the forms sent through public job links, in the
 * caller's scope, with where each came from, when staff first opened it, and a skill search. "Make candidate" turns one into a
 * candidate owned by the person who clicks (T-1712); the API runs the duplicate check. `?everyone=1` also lists the rest of the
 * agency's applications as limited rows, so two people do not call the same person (T-2517).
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
  // The Owner's own list already is everyone's, so there is no switch (T-2517).
  const canSwitch = !isOwner(useCurrentUser().role);
  const everyone = canSwitch && get("everyone") === "1";
  const q = get("q");
  const skill = get("skill");
  const source = get("source");
  const unviewed = get("view") === "unviewed";
  const requirementId = get("job");
  const createdFrom = get("from");
  const createdTo = get("to");
  const expFrom = get("expFrom");
  const expTo = get("expTo");
  const callStatus = callFilterFromParam(get("call"));
  const jobs = useApplicationJobOptions();
  // Which row is open, where it stood and in which list, so it stays on screen when its own write takes it out of the filter (T-2507).
  const [opened, setOpened] = useState<OpenApplication | null>(null);
  const lastWritten = useLastWrittenApplication();
  const view = useViewJobApplication();
  const fields = useCandidateFields().data?.items ?? [];

  const params = {
    q: q || undefined,
    skill: skill || undefined,
    unviewed: unviewed || undefined,
    requirementId: requirementId || undefined,
    createdFrom: createdFrom || undefined,
    createdTo: createdTo || undefined,
    experienceMin: expFrom ? Number(expFrom) : undefined,
    experienceMax: expTo ? Number(expTo) : undefined,
    callStatus,
  };
  const { data, isPending, error, isFetching } = useJobApplications({ ...params, source: source || undefined, everyone: everyone || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  const list = JSON.stringify({ ...params, source, everyone, page });
  const openId = opened?.list === list ? opened.id : null;
  const rows = withOpenApplication(data?.items ?? [], openId === null ? null : opened, lastWritten);
  // Where people came from, under every other filter on screen (FLOW-019, T-2508); the chips set the Source filter.
  // Always the caller's own applications, also with everyone's on screen: a source filter leaves the limited rows out (T-2517).
  const sources = useApplicationSourceCounts(params);
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const onSearch = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setParams({ q: String(form.get("q") ?? "").trim(), skill: String(form.get("skill") ?? "").trim(), source: String(form.get("source") ?? "").trim().toLowerCase(), from: String(form.get("from") ?? ""), to: String(form.get("to") ?? ""), expFrom: wholeYears(form.get("expFrom")), expTo: wholeYears(form.get("expTo")), page: null });
  };
  const filtered = Boolean(q || skill || source || unviewed || requirementId || createdFrom || createdTo || expFrom || expTo || callStatus);

  const toggle = (row: JobApplication) => {
    if (openId === row.id) {
      setOpened(null);
      return;
    }
    setOpened({ id: row.id, index: rows.findIndex((shown) => shown.id === row.id), list });
    if (!row.viewedAt) view.mutate(row.id);
  };

  return (
    <>
      <PageHeader
        title="Applications"
        description="Forms sent through public job links. Search by skill, see where each person came from, and open one to mark it seen."
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {canSwitch && (
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="flex w-fit rounded-lg border" role="group" aria-label="Whose applications">
              <Button variant={everyone ? "ghost" : "secondary"} aria-pressed={!everyone} onClick={() => setParams({ everyone: null, page: null })}>
                My applications
              </Button>
              <Button variant={everyone ? "secondary" : "ghost"} aria-pressed={everyone} onClick={() => setParams({ everyone: "1", page: null })}>
                Everyone&apos;s applications
              </Button>
            </div>
            {everyone && <p className="text-sm text-muted-foreground">Search colleagues&apos; applications by name or job, or filter by job and call status. Any other filter shows only yours.</p>}
          </div>
        )}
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
          <Input key={`expFrom-${expFrom}`} type="number" name="expFrom" defaultValue={expFrom} min={0} max={JOB_APPLICATION_EXPERIENCE_MAX_YEARS} step={1} placeholder="Years from" aria-label="Experience from years" className="sm:w-28" />
          <Input key={`expTo-${expTo}`} type="number" name="expTo" defaultValue={expTo} min={0} max={JOB_APPLICATION_EXPERIENCE_MAX_YEARS} step={1} placeholder="Years to" aria-label="Experience to years" className="sm:w-28" />
          <Select value={unviewed ? "unviewed" : ALL} onValueChange={(v) => setParams({ view: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-44" aria-label="Filter by seen">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All applications</SelectItem>
              <SelectItem value="unviewed">Not opened yet</SelectItem>
            </SelectContent>
          </Select>
          <Select value={callStatus ?? ALL} onValueChange={(v) => setParams({ call: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-44" aria-label="Filter by call status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Any call status</SelectItem>
              {APPLICATION_CALL_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {APPLICATION_CALL_STATUS_LABEL[s]}
                </SelectItem>
              ))}
              <SelectItem value={APPLICATION_CALL_STATUS_NONE}>Not called yet</SelectItem>
            </SelectContent>
          </Select>
          <button type="submit" className="sr-only">
            Search
          </button>
        </form>
        {sources.data && sources.data.items.length > 0 && (
          <div role="group" aria-label="Applications by source" className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">{everyone ? `${sources.data.total} in your applications` : `${sources.data.total} in all`}</span>
            {sources.data.items.map((s) => (
              <Button key={s.source} type="button" size="sm" variant={source === s.source ? "default" : "outline"} aria-pressed={source === s.source} onClick={() => setParams({ source: source === s.source ? null : s.source, page: null })}>
                {applicationSourceLabel(s.source)} · <span className="tabular">{s.count}</span>
              </Button>
            ))}
          </div>
        )}
        {error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <div className="grid gap-2 rounded-xl border bg-card p-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Inbox}
            title={filtered ? "No applications match" : "No applications yet"}
            hint={filtered ? (everyone ? "Colleagues' applications match on name, job and call status only. Try another search, or clear the filters." : "Try another search, or clear the filters.") : "Turn on a public link from a requirement's page. What people send shows up here."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Applicant</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Job</TableHead>
                  <TableHead className="hidden text-overline uppercase lg:table-cell">Profile</TableHead>
                  <CustomColumnHeads columns={listCustomColumns(fields)} />
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Source</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Call status</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Aligned for</TableHead>
                  <TableHead className="w-0 text-overline text-right uppercase">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) =>
                  row.limited ? (
                    <LimitedRow key={row.id} row={row} fields={fields} />
                  ) : (
                    <ApplicationRow key={row.id} row={row} fields={fields} open={openId === row.id} onToggle={() => toggle(row)} />
                  ),
                )}
              </TableBody>
            </Table>
            {data.total > 0 && (
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
            </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}

/** The open row: its application, its place in the list and the list (its request) it was opened in. */
type OpenApplication = { id: string; index: number; list: string };

/**
 * The page's rows with the open application kept in its place (T-2507): opening one marks it viewed and a call sets its
 * call status, so with "Not opened yet" or a call filter on, the next read no longer has it.
 */
export function withOpenApplication(items: readonly ListedJobApplication[], opened: OpenApplication | null, lastWritten: JobApplication | undefined): ListedJobApplication[] {
  if (opened === null || lastWritten?.id !== opened.id || items.some((row) => row.id === opened.id)) return [...items];
  return items.toSpliced(opened.index, 0, lastWritten);
}

/** Whole years from a form field, or null when empty (the API checks the range). */
function wholeYears(value: FormDataEntryValue | null): string {
  const text = String(value ?? "").trim();
  return /^\d+$/.test(text) ? text : "";
}

function SourceText({ row }: { row: JobApplication }) {
  return (
    <span className="block">
      <span className="block">{applicationSourceLabel(row.source)}</span>
      {(row.utmMedium || row.utmCampaign) && <span className="block text-xs text-muted-foreground">{[row.utmMedium, row.utmCampaign].filter(Boolean).join(" · ")}</span>}
    </span>
  );
}

/** Where the applicant is aligned (T-2473): the client, and the job when it is not the one applied for. A dash before any alignment (T-2510). */
function AlignedText({ row }: { row: ListedJobApplication }) {
  if (!row.alignedFor) return <span className="text-muted-foreground">—</span>;
  const other = row.alignedFor.requirement.id !== row.requirement.id;
  return (
    <span className="block">
      <span className="block">{row.alignedFor.client.name}</span>
      {other && (
        <span className="block text-xs text-muted-foreground">
          {requirementCode(row.alignedFor.requirement.code)} · {row.alignedFor.requirement.title}
        </span>
      )}
    </span>
  );
}

/** What the applicant typed about themselves (T-2481): place, qualification and industry, then company and CTC. */
function profileLines(row: JobApplication): string[] {
  const about = [row.location, row.qualification, row.industry].filter(Boolean).join(" · ");
  const work = [row.currentCompany, row.currentCtcPaise === null ? null : `CTC ${formatPaise(row.currentCtcPaise)}`].filter(Boolean).join(" · ");
  return [about, work].filter((line) => line !== "");
}

function ProfileText({ row }: { row: JobApplication }) {
  const lines = profileLines(row);
  if (lines.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="block">
      {lines.map((line) => (
        <span key={line} className="block break-words">
          {line}
        </span>
      ))}
    </span>
  );
}

/** A colleague's application (T-2517): who is working the applicant and where. The API sends nothing else, and it cannot be opened. */
function LimitedRow({ row, fields }: { row: LimitedJobApplication; fields: readonly CandidateField[] }) {
  const jobText = `${requirementCode(row.requirement.code)} · ${row.requirement.title}`;
  const call = <CallCell row={{ ...row, callStatusAt: null, callStatusBy: null }} />;
  const dash = <span className="text-muted-foreground">—</span>;
  return (
    <TableRow>
      <TableCell className="whitespace-normal sm:whitespace-nowrap">
        <span className="block font-medium">
          {row.name}
          <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs font-normal text-muted-foreground">Limited</span>
        </span>
        <span className="block text-xs text-muted-foreground">Outside your jobs</span>
        <span className="mt-2 block text-xs sm:hidden">{jobText}</span>
        <div className="mt-2 space-y-1 text-xs md:hidden">
          {call}
          <span className="block">
            Aligned for <AlignedText row={row} />
          </span>
        </div>
      </TableCell>
      <TableCell className="hidden whitespace-normal sm:table-cell">{jobText}</TableCell>
      <TableCell className="hidden lg:table-cell">{dash}</TableCell>
      <CustomColumnCells columns={listCustomColumns(fields)} values={{}} />
      <TableCell className="hidden sm:table-cell">{dash}</TableCell>
      <TableCell className="hidden whitespace-normal md:table-cell">{call}</TableCell>
      <TableCell className="hidden whitespace-normal md:table-cell">
        <AlignedText row={row} />
      </TableCell>
      <TableCell />
    </TableRow>
  );
}

function ApplicationRow({ row, fields, open, onToggle }: { row: JobApplication; fields: readonly CandidateField[]; open: boolean; onToggle: () => void }) {
  // The Candidates list's own rule for which custom fields are columns (T-2511).
  const columns = listCustomColumns(fields);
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
          {row.experienceYears !== null && <span className="block text-xs text-muted-foreground">{row.experienceYears === 0 ? "Fresher" : `${row.experienceYears} ${row.experienceYears === 1 ? "year" : "years"} experience`}</span>}
          {profileLines(row).length > 0 && (
            <span className="block text-xs text-muted-foreground lg:hidden">
              <ProfileText row={row} />
            </span>
          )}
          <CustomColumnLines columns={columns} values={row.customFields} />
          {row.remark && <span className="mt-1 block text-xs break-words">Remark: {row.remark}</span>}
          {row.candidate && (
            <span className="mt-1 block text-xs">
              Candidate <span className="font-mono">{candidateCode(row.candidate.code)}</span>
            </span>
          )}
          <div className="mt-2 space-y-1 text-xs sm:hidden">
            <span className="block">{jobText}</span>
            <SourceText row={row} />
          </div>
          <div className="mt-2 space-y-1 text-xs md:hidden">
            <CallCell row={row} />
            <span className="block">
              Aligned for <AlignedText row={row} />
            </span>
          </div>
        </TableCell>
        <TableCell className="hidden whitespace-normal sm:table-cell">{jobText}</TableCell>
        <TableCell className="hidden whitespace-normal lg:table-cell">
          <ProfileText row={row} />
        </TableCell>
        <CustomColumnCells columns={columns} values={row.customFields} />
        <TableCell className="hidden whitespace-normal sm:table-cell">
          <SourceText row={row} />
        </TableCell>
        <TableCell className="hidden whitespace-normal md:table-cell">
          <CallCell row={row} />
        </TableCell>
        <TableCell className="hidden whitespace-normal md:table-cell">
          <AlignedText row={row} />
        </TableCell>
        <TableCell className="text-right whitespace-nowrap">
          <Button variant="outline" size="sm" onClick={onToggle} aria-expanded={open} aria-label={`${open ? "Hide" : "Open"} application of ${row.name}`}>
            {open ? "Hide" : "Open"}
          </Button>
        </TableCell>
      </TableRow>
      {open && (
        <TableRow>
          <TableCell colSpan={7 + columns.length} className="whitespace-normal">
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Skills</dt>
              <dd className="break-words">{row.skills ?? "—"}</dd>
              <dt className="text-muted-foreground">Note</dt>
              <dd className="break-words whitespace-pre-line">{row.note ?? "—"}</dd>
              <dt className="text-muted-foreground">Experience</dt>
              <dd>{row.experienceYears === null ? "—" : row.experienceYears === 0 ? "Fresher" : `${row.experienceYears} years`}</dd>
              <dt className="text-muted-foreground">Location</dt>
              <dd className="break-words">{row.location ?? "—"}</dd>
              <dt className="text-muted-foreground">Qualification</dt>
              <dd className="break-words">{row.qualification ?? "—"}</dd>
              <dt className="text-muted-foreground">Industry</dt>
              <dd className="break-words">{row.industry ?? "—"}</dd>
              <dt className="text-muted-foreground">Current company</dt>
              <dd className="break-words">{row.currentCompany ?? "—"}</dd>
              <dt className="text-muted-foreground">Current CTC</dt>
              <dd className="tabular">{row.currentCtcPaise === null ? "—" : `${formatPaise(row.currentCtcPaise)} a year`}</dd>
              <CustomValueDetails fields={fields} values={row.customFields} />
              <dt className="text-muted-foreground">First opened</dt>
              <dd>{row.viewedAt ? `${formatDateTimeWithYear(row.viewedAt)}${row.viewedBy ? ` by ${row.viewedBy.name}` : ""}` : "Just now"}</dd>
              <dt className="text-muted-foreground">Resume</dt>
              <dd className="min-w-0">
                <ResumeLink row={row} />
              </dd>
            </dl>
            <PickSection row={row} />
            <CallStatusForm row={row} />
            <CallHistory id={row.id} />
            <ConvertSection row={row} />
            <RemarkForm row={row} />
          </TableCell>
        </TableRow>
      )}
    </>
  );
}

function ResumeLink({ row }: { row: JobApplication }) {
  const download = useDownloadApplicationResume();
  if (!row.resume) return <>{row.candidate ? "Moved to the candidate" : "—"}</>;
  const { fileName } = row.resume;
  return (
    <span className="grid gap-1">
      <Button
        type="button"
        variant="link"
        size="sm"
        className="h-auto justify-start p-0 break-all whitespace-normal"
        disabled={download.isPending}
        onClick={() => download.mutate(row.id, { onSuccess: (blob) => saveBlob(blob, fileName) })}
      >
        {download.isPending ? "Downloading…" : fileName}
      </Button>
      {download.error && (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(download.error)}
        </ErrorNote>
      )}
    </span>
  );
}

/**
 * Make candidate (T-1712): one click, owned by the caller; the candidate's code once done. "Make candidate and add to
 * job" (T-2095) also puts them forward on this job after the caller confirms an Interested contact.
 */
function ConvertSection({ row }: { row: JobApplication }) {
  const canCreate = useCan("candidates", "create");
  const convert = useConvertApplication();
  const [putting, setPutting] = useState(false);
  if (row.candidate) {
    return (
      <p className="mt-3 text-sm">
        Made a candidate{row.convertedBy ? ` by ${row.convertedBy.name}` : ""}
        {row.convertedAt ? ` on ${formatDateTimeWithYear(row.convertedAt)}` : ""}:{" "}
        <Link href={`/candidates?candidate=${row.candidate.id}`} className="font-mono text-primary underline-offset-2 hover:underline">
          {candidateCode(row.candidate.code)}
        </Link>
      </p>
    );
  }
  if (!canCreate) return null;
  return (
    <div className="mt-3 grid max-w-xl gap-2">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          disabled={convert.isPending}
          onClick={() => convert.mutate(row.id, { onSuccess: (done) => toast.success(`Application saved to candidate ${done.candidate ? candidateCode(done.candidate.code) : ""}.`) })}
        >
          {convert.isPending ? "Making candidate…" : "Make candidate"}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={convert.isPending} onClick={() => setPutting(true)}>
          Make candidate and add to job
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">A new candidate is yours and gets the resume. If the phone or email is already a candidate you can work on (edit), the application joins that candidate and its owner stays; any other match is refused.</p>
      <PutForwardDialog row={row} open={putting} onOpenChange={setPutting} />
      {convert.error && (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(convert.error)}
        </ErrorNote>
      )}
    </div>
  );
}


/** The staff remark on one application (T-1737, FLOW-021): keeps who wrote it and when; empty clears it. */
function RemarkForm({ row }: { row: JobApplication }) {
  const set = useSetApplicationRemark();
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const remark = String(new FormData(event.currentTarget).get("remark") ?? "").trim();
    set.mutate({ id: row.id, remark: remark === "" ? null : remark }, { onSuccess: () => toast.success(remark === "" ? "Remark cleared." : "Remark saved.") });
  };
  return (
    <form onSubmit={onSubmit} className="mt-3 grid max-w-xl gap-2" aria-label={`Remark for ${row.name}`}>
      <label htmlFor={`remark-${row.id}`} className="text-sm font-medium">
        Remark
      </label>
      <Textarea id={`remark-${row.id}`} name="remark" key={row.remark ?? ""} defaultValue={row.remark ?? ""} rows={2} maxLength={JOB_APPLICATION_REMARK_MAX} placeholder="For example: call after 5pm" />
      {row.remark && row.remarkedAt && (
        <p className="text-xs text-muted-foreground">
          Last saved {formatDateTimeWithYear(row.remarkedAt)}
          {row.remarkedBy ? ` by ${row.remarkedBy.name}` : ""}.
        </p>
      )}
      {set.error && (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(set.error)}
        </ErrorNote>
      )}
      <div>
        <Button type="submit" size="sm" disabled={set.isPending}>
          {set.isPending ? "Saving…" : "Save remark"}
        </Button>
      </div>
    </form>
  );
}

/** Picked by (T-2473): who claimed the application; "Pick" claims it for you while nobody has. */
function PickSection({ row }: { row: JobApplication }) {
  const pick = usePickApplication();
  return (
    <div className="mt-3 grid max-w-xl gap-1 text-sm">
      {row.pickedBy ? (
        <p>
          Picked by {row.pickedBy.name}
          {row.pickedAt ? ` on ${formatDateTimeWithYear(row.pickedAt)}` : ""}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">Nobody has picked this yet.</span>
          <Button type="button" size="sm" variant="outline" disabled={pick.isPending} onClick={() => pick.mutate(row.id, { onSuccess: () => toast.success("Picked. It shows your name now.") })}>
            {pick.isPending ? "Picking…" : "Pick"}
          </Button>
        </div>
      )}
      {pick.error && (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(pick.error)}
        </ErrorNote>
      )}
    </div>
  );
}

/** Log call (T-2472): the shared form with the job application write; the first call also picks the application. */
export function CallStatusForm({ row }: { row: JobApplication }) {
  const set = useSetApplicationCallStatus();
  return <LogCallForm id={row.id} name={row.name} current={row.callStatus} set={set} />;
}

/** The calls logged on an application, newest first (T-2472). */
export function CallHistory({ id }: { id: string }) {
  const [page, setPage] = useState(1);
  const log = useApplicationCallLog(id, page);
  return <CallHistoryList log={log} page={page} onPage={setPage} />;
}
