"use client";

import { APPLICATION_SOURCES, CONTACT_CHANNELS, CONTACT_CHANNEL_LABEL, DEFAULT_PAGE_SIZE, type ContactChannel, JOB_APPLICATION_EXPERIENCE_MAX_YEARS, JOB_APPLICATION_REMARK_MAX, ROLE_LABEL, applicationSourceLabel, canAccess, findNavItem } from "@fa/shared";
import { Inbox, Lock } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { Field } from "@/components/patterns/field";
import { Form } from "@/components/patterns/form";
import { PrescreenAnswers, firstUnanswered, usePrescreenQuestions } from "@/components/patterns/prescreen-answers";
import { ErrorNote } from "@/components/patterns/error-note";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchInput } from "@/components/patterns/search-box";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { candidateCode, requirementCode } from "@/lib/codes";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCan } from "@/lib/permissions";
import { saveBlob } from "@/lib/save-blob";
import { useCurrentUser } from "@/lib/session";
import { ViewSwitch } from "../../_components/view-switch";
import { errorMessage } from "@/lib/api/errors";
import {
  useApplicationJobOptions,
  useApplicationSourceCounts,
  useConvertAndSubmitApplication,
  useConvertApplication,
  useDownloadApplicationResume,
  useJobApplications,
  useSetApplicationRemark,
  useViewJobApplication,
  type JobApplication,
} from "../../_components/queries";

const ALL = "all";

/**
 * Applications inside Candidates (T-1645, FLOW-021, FLOW-022, D-1190): the forms sent through public job links, in the
 * caller's scope, with where each came from, when staff first opened it, and a skill search. "Make candidate" turns one into a
 * candidate owned by the person who clicks (T-1712); the API runs the duplicate check.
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
  const expFrom = get("expFrom");
  const expTo = get("expTo");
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
    experienceMin: expFrom ? Number(expFrom) : undefined,
    experienceMax: expTo ? Number(expTo) : undefined,
    page,
    pageSize: DEFAULT_PAGE_SIZE,
  });
  // Where people came from, for the job and days on screen (FLOW-019); the chips set the Source filter.
  const sources = useApplicationSourceCounts({ requirementId: requirementId || undefined, createdFrom: createdFrom || undefined, createdTo: createdTo || undefined });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const onSearch = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setParams({ q: String(form.get("q") ?? "").trim(), skill: String(form.get("skill") ?? "").trim(), source: String(form.get("source") ?? "").trim().toLowerCase(), from: String(form.get("from") ?? ""), to: String(form.get("to") ?? ""), expFrom: wholeYears(form.get("expFrom")), expTo: wholeYears(form.get("expTo")), page: null });
  };
  const filtered = Boolean(q || skill || source || unviewed || requirementId || createdFrom || createdTo || expFrom || expTo);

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
          <button type="submit" className="sr-only">
            Search
          </button>
        </form>
        {sources.data && sources.data.items.length > 0 && (
          <div role="group" aria-label="Applications by source" className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">{sources.data.total} in all</span>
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
          {row.experienceYears !== null && <span className="block text-xs text-muted-foreground">{row.experienceYears === 0 ? "Fresher" : `${row.experienceYears} ${row.experienceYears === 1 ? "year" : "years"} experience`}</span>}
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
              <dt className="text-muted-foreground">Experience</dt>
              <dd>{row.experienceYears === null ? "—" : row.experienceYears === 0 ? "Fresher" : `${row.experienceYears} years`}</dd>
              <dt className="text-muted-foreground">First opened</dt>
              <dd>{row.viewedAt ? `${formatDateTimeWithYear(row.viewedAt)}${row.viewedBy ? ` by ${row.viewedBy.name}` : ""}` : "Just now"}</dd>
              <dt className="text-muted-foreground">Resume</dt>
              <dd className="min-w-0">
                <ResumeLink row={row} />
              </dd>
            </dl>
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
          onClick={() => convert.mutate(row.id, { onSuccess: (done) => toast.success(`Candidate ${done.candidate ? candidateCode(done.candidate.code) : ""} added. You own it.`) })}
        >
          {convert.isPending ? "Making candidate…" : "Make candidate"}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={convert.isPending} onClick={() => setPutting(true)}>
          Make candidate and add to job
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">You become the owner. The resume moves to the candidate. A phone or email that is already a candidate is refused.</p>
      <PutForwardDialog row={row} open={putting} onOpenChange={setPutting} />
      {convert.error && (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(convert.error)}
        </ErrorNote>
      )}
    </div>
  );
}

/**
 * T-2095: make the candidate and put them forward on the application's job in one step. The caller confirms the
 * applicant said they are interested and how they spoke; that is logged as the Interested contact the pipeline needs.
 */
function PutForwardDialog({ row, open, onOpenChange }: { row: JobApplication; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Make candidate and add to job</DialogTitle>
          <DialogDescription>
            {row.name} becomes your candidate and starts at Interested on {requirementCode(row.requirement.code)} · {row.requirement.title}.
          </DialogDescription>
        </DialogHeader>
        {open && <PutForwardForm row={row} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function PutForwardForm({ row, onDone }: { row: JobApplication; onDone: () => void }) {
  const send = useConvertAndSubmitApplication();
  const [channel, setChannel] = useState<ContactChannel | "">("");
  const [confirmed, setConfirmed] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [tried, setTried] = useState(false);
  const questions = usePrescreenQuestions(row.requirement.id);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTried(true);
    if (!channel || !confirmed) return;
    if (!questions.data || firstUnanswered(questions.data.items, answers)) return;
    const ids = new Set(questions.data.items.map((q) => q.id));
    send.mutate(
      {
        id: row.id,
        body: {
          interestedConfirmed: true,
          channel,
          answers: Object.entries(answers)
            .filter(([questionId, answer]) => ids.has(questionId) && answer.trim())
            .map(([questionId, answer]) => ({ questionId, answer })),
        },
      },
      {
        onSuccess: (done) => {
          toast.success(`Candidate ${done.candidate ? candidateCode(done.candidate.code) : ""} added to ${row.requirement.title}. You own it.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form onSubmit={onSubmit} error={send.error} className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Field id="put-forward-channel" name="channel" label="How you reached them" required error={tried && !channel ? "Choose how you reached the applicant." : null}>
        <Select value={channel} onValueChange={(v) => setChannel(v as ContactChannel)}>
          <SelectTrigger id="put-forward-channel" className="w-full">
            <SelectValue placeholder="Choose" />
          </SelectTrigger>
          <SelectContent>
            {CONTACT_CHANNELS.map((c) => (
              <SelectItem key={c} value={c}>
                {CONTACT_CHANNEL_LABEL[c]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <div className="grid gap-1">
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5 size-4 accent-primary" />
          <span>{row.name} told me they are interested in this job.</span>
        </label>
        <p className="text-xs text-muted-foreground">This is logged as an Interested contact by you, which a job needs before anyone is added.</p>
        {tried && !confirmed && (
          <ErrorNote variant="plain" size="xs">
            Confirm that the applicant told you they are interested in this job.
          </ErrorNote>
        )}
      </div>
      <PrescreenAnswers requirementId={row.requirement.id} answers={answers} onChange={setAnswers} showErrors={tried} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={send.isPending || !questions.data}>
          {send.isPending ? "Adding…" : "Make candidate and add"}
        </Button>
      </DialogFooter>
    </Form>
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
