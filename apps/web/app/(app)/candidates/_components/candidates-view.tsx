"use client";

import { CANDIDATE_AGE_MAX, CANDIDATE_GENDERS, CANDIDATE_GENDER_LABEL, CANDIDATE_SOURCES, CANDIDATE_SOURCE_LABEL, CONTACT_OUTCOMES, CONTACT_OUTCOME_LABEL, DEFAULT_PAGE_SIZE, ROLE_LABEL, STAGES, SUBMISSION_STATUSES, SUBMISSION_STATUS_LABEL, SUBMISSION_STATUS_STAGE, canAccess, canReassignCandidate, canReengage, canWhatsAppCandidate, findNavItem, isRecruiter } from "@fa/shared";
import { ClipboardCheck, Lock, MessageCircle, Plus, Upload, UserRoundPen, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { FiltersPopover, clearFilterParams } from "@/components/patterns/filters-popover";
import { PageHeader } from "@/components/patterns/page-header";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Pager } from "@/components/patterns/pager";
import { LoadError } from "@/components/patterns/load-error";
import { SearchInput } from "@/components/patterns/search-box";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { candidateCode } from "@/lib/codes";
import { formatDateTime, formatDateTimeWithYear } from "@/lib/datetime";
import { formatExperience } from "@/lib/experience";
import { useStageName } from "@/lib/pipeline-config";
import { useListParams } from "@/lib/list-params";
import { useCreatePageFromUrl } from "@/lib/quick-action";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { isUuid } from "@/lib/uuid";
import { useCan } from "@/lib/permissions";
import { useCurrentUser } from "@/lib/session";
import { whatsappLink } from "@/lib/whatsapp";
import { CandidateBulkOutcome } from "./candidate-bulk-outcome";
import { CandidateBulkReassign } from "./candidate-bulk-reassign";
import { CandidateDetailSheet } from "./candidate-detail-sheet";
import { CandidateFormSheet } from "./candidate-form-sheet";
import { candidateNewHref } from "./candidate-wizard";
import { CandidateImportSheet } from "./candidate-import-sheet";
import { useCandidateFields } from "@/lib/candidate-fields";
import { listCustomColumns } from "./custom-columns";
import { CustomColumnCells, CustomColumnHeads } from "./custom-value-columns";
import { CustomFieldFilter, customFieldQuery } from "./custom-field-filter";
import { referenceOf } from "@/app/(app)/lineups/_components/lineups";
import { ClientFilter } from "@/app/(app)/requirements/_components/client-filter";
import { CANDIDATE_PANEL_KEYS, candidatePanelCount, searchFormChanges } from "./list-filters";
import { ContactOutcomeBadge } from "@/components/patterns/contact-outcome-badge";
import { LocationFilter } from "./location-filter";
import { LogCallAction } from "./log-call-action";
import { MarkInterestedAction } from "./mark-interested-action";
import { OwnerFilter } from "./owner-filter";
import { useCandidates, type Candidate } from "./queries";
import { VendorFilter } from "./vendor-filter";
import { stageAndStatus } from "./submission-format";
import { ViewSwitch } from "./view-switch";
import { SubmissionSheet } from "../pipeline/_components/submission-sheet";

const ALL = "all";

/** Notice periods the filter offers, in days; 0 means "can join at once". */
const NOTICE_CHOICES = [0, 15, 30, 60, 90] as const;

/** A whole age from the URL, or nothing for a blank or bad value (the API would refuse it). */
function ageParam(value: string | null): number | undefined {
  if (value === null || !/^\d{1,3}$/.test(value)) return undefined;
  const age = Number(value);
  return age <= CANDIDATE_AGE_MAX ? age : undefined;
}

const SEARCH_FORM = "candidate-search";

/** The In pipeline filter (T-2476, D-22475) in the URL as `?pipeline=in|out`, and the API's `inPipeline` for it. */
const PIPELINE_CHOICES = { in: "In pipeline", out: "Not in pipeline" } as const;
type PipelineChoice = keyof typeof PIPELINE_CHOICES;

/** `?pipeline` as the API's `inPipeline`: `in` is true, `out` false, anything else no filter. */
function inPipelineParam(value: string | null): boolean | undefined {
  return value === "in" ? true : value === "out" ? false : undefined;
}

const NONE = <span className="text-muted-foreground">—</span>;

/**
 * Candidates: list, add, edit, archive and resume. Search, location, notice, owner (not Recruiters),
 * stage, client and vendor (roles that may read clients or vendors, T-2048) and page live in the URL. The API limits rows by role and scope (D-025); this only hides things.
 */
export function CandidatesView() {
  const me = useCurrentUser();
  const item = findNavItem("candidates", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <CandidateList title={item.title} purpose={item.purpose} />;
}

/** Opens a WhatsApp chat with the candidate in a new tab (`wa.me`, no API; T-793, F-030). */
function WhatsAppLink({ candidate }: { candidate: Candidate }) {
  const link = whatsappLink(candidate.phone);
  if (!link) return null;
  return (
    <a
      href={link}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`WhatsApp ${candidate.name}`}
      title="Open WhatsApp"
      className="ml-1.5 inline-flex size-6 items-center justify-center rounded-md align-middle text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <MessageCircle className="size-4" />
    </a>
  );
}

/** The module body, rendered only for roles that may open it, so a refused role never calls the API. */
function CandidateList({ title, purpose }: { title: string; purpose: string }) {
  const me = useCurrentUser();
  // A Recruiter only ever sees their own candidates, so there is nobody to filter by.
  const canFilterOwner = !isRecruiter(me.role);
  const canWhatsApp = canWhatsAppCandidate(me.role);
  // Bulk reassign (T-2446b): only the Owner and Managers; the API checks each row again.
  const canReassign = canReassignCandidate(me.role);
  // Log outcome on many (T-2458): every role that logs contacts; the API checks each row's scope again.
  const canLogOutcome = canReengage(me.role);
  const canSelect = canReassign || canLogOutcome;
  // The agency's own stage names (T-836a) for the Client / position column (T-2467).
  const stageName = useStageName();
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const location = searchParams.get("location") ?? "";
  const qualification = searchParams.get("qualification") ?? "";
  const industry = searchParams.get("industry") ?? "";
  const noticeParam = searchParams.get("notice");
  const notice = NOTICE_CHOICES.find((n) => String(n) === noticeParam);
  const ownerId = canFilterOwner ? (searchParams.get("owner") ?? undefined) : undefined;
  const canFilterClient = useCan("clients", "view");
  const canFilterVendor = useCan("vendors", "view");
  const canCreate = useCan("candidates", "create");
  const stage = STAGES.find((s) => s === searchParams.get("stage"));
  // A status of another stage than the one picked would match nobody, so it is dropped (T-1904).
  const status = SUBMISSION_STATUSES.find((s) => s === searchParams.get("status") && (!stage || SUBMISSION_STATUS_STAGE[s] === stage));
  const statusChoices = SUBMISSION_STATUSES.filter((s) => !stage || SUBMISSION_STATUS_STAGE[s] === stage);
  const clientId = canFilterClient ? (searchParams.get("client") ?? undefined) : undefined;
  const vendorId = canFilterVendor ? (searchParams.get("vendor") ?? undefined) : undefined;
  const source = CANDIDATE_SOURCES.find((s) => s === searchParams.get("source"));
  // The newest contact's outcome (T-2458): an unknown value in the URL is no filter.
  const lastOutcome = CONTACT_OUTCOMES.find((o) => o === searchParams.get("outcome"));
  const gender = CANDIDATE_GENDERS.find((g) => g === searchParams.get("gender"));
  // In pipeline (T-2476): a live submission the caller can see that is not Dropped or Joined.
  const inPipeline = inPipelineParam(searchParams.get("pipeline"));
  const minAge = ageParam(searchParams.get("ageFrom"));
  const maxAge = ageParam(searchParams.get("ageTo"));
  // An upside-down range from the URL drops the highest age instead of asking the API for a 400.
  const dateParam = (name: string) => {
    const value = searchParams.get(name);
    return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
  };
  const createdFrom = dateParam("createdFrom");
  const createdTo = dateParam("createdTo");
  // An upside-down date range from the URL drops the end date instead of asking the API for a 400 (T-2335).
  const createdRange = createdFrom && createdTo && createdFrom > createdTo ? { createdFrom } : { createdFrom, createdTo };
  const ageRange = minAge !== undefined && maxAge !== undefined && minAge > maxAge ? { minAge } : { minAge, maxAge };

  // The candidate in the edit sheet; adding is the wizard page `/candidates/new` (T-2378, D-22378).
  const [editing, setEditing] = useState<Candidate | null>(null);
  const [importing, setImporting] = useState(false);
  const [reassigning, setReassigning] = useState<readonly Candidate[] | null>(null);
  const [loggingOutcome, setLoggingOutcome] = useState<readonly Candidate[] | null>(null);
  /** The ticked candidates (T-2446b), kept across pages and filters; cleared by "Clear" or once reassigned. */
  const [selected, setSelected] = useState<Record<string, Candidate>>({});
  const selectedCandidates = Object.values(selected);
  const toggle = (candidate: Candidate) =>
    setSelected((current) => {
      const next = { ...current };
      if (next[candidate.id]) delete next[candidate.id];
      else next[candidate.id] = candidate;
      return next;
    });
  /** Ticks every candidate given, or unticks them all when they already are. */
  const togglePage = (candidates: readonly Candidate[]) =>
    setSelected((current) => {
      const next = { ...current };
      const all = candidates.every((c) => next[c.id]);
      for (const c of candidates) {
        if (all) delete next[c.id];
        else next[c.id] = c;
      }
      return next;
    });
  const unselect = (candidates: readonly Candidate[]) =>
    setSelected((current) => {
      const next = { ...current };
      for (const c of candidates) delete next[c.id];
      return next;
    });

  useCreatePageFromUrl(canCreate, candidateNewHref);
  // `?candidate=<id>` (linked from a follow-up, T-410, or picked in ⌘K, T-769) opens that candidate's detail, also when the page is already open.
  const candidateParam = searchParams.get("candidate");
  const [openId, setOpenId] = useState<string | null>(candidateParam && isUuid(candidateParam) ? candidateParam : null);
  // The submission opened from the Client / position cell (T-2510).
  const [submissionId, setSubmissionId] = useState<string | null>(null);
  const [seenParam, setSeenParam] = useState(candidateParam);
  if (seenParam !== candidateParam) {
    setSeenParam(candidateParam);
    if (candidateParam && isUuid(candidateParam)) setOpenId(candidateParam);
  }

  const fields = useCandidateFields();
  const custom = customFieldQuery(fields.data?.items, searchParams);
  const customColumns = listCustomColumns(fields.data?.items);
  const { data, isPending, error, isFetching } = useCandidates({
    q: q || undefined,
    location: location || undefined,
    education: qualification || undefined,
    sector: industry || undefined,
    maxNoticePeriodDays: notice,
    ownerId,
    stage,
    status,
    clientId,
    vendorId,
    source,
    gender,
    lastOutcome,
    inPipeline,
    ...ageRange,
    ...createdRange,
    ...custom,
    page,
    pageSize: DEFAULT_PAGE_SIZE,
  });

  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  // The location, age and added-date boxes live in the Filters panel but belong to this form (`form=`), so they are only
  // in it while the panel is open; `searchFormChanges` leaves a closed box's key alone (T-2373).
  const formRef = useRef<HTMLFormElement>(null);
  const onSearch = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const changes = searchFormChanges(new FormData(event.currentTarget), searchParams);
    if (changes) setParams(changes);
  };
  const panelCount = candidatePanelCount({ location, qualification, industry, notice, ownerId, status, clientId, vendorId, source, gender, minAge, maxAge, createdFrom, createdTo, customField: custom.customField, sortField: custom.sortField });

  const filtered = Boolean(q || location || qualification || industry || notice !== undefined || ownerId || stage || lastOutcome || inPipeline !== undefined || status || clientId || vendorId || source || gender || minAge !== undefined || maxAge !== undefined || createdFrom || createdTo || custom.customField);
  const addButton = canCreate && (
    <Link href={candidateNewHref} className={buttonVariants()}>
      <Plus /> Add candidate
    </Link>
  );
  const actions = (
    <>
      <ViewSwitch current="list" />
      {canCreate && (
        <Button variant="outline" onClick={() => setImporting(true)}>
          <Upload /> Import
        </Button>
      )}
      {addButton}
    </>
  );

  return (
    <>
      <PageHeader title={title} description={purpose} actions={actions} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <form ref={formRef} id={SEARCH_FORM} role="search" onSubmit={onSearch} className="flex flex-col gap-2 sm:flex-1 sm:flex-row sm:items-end">
            <SearchInput value={q} placeholder="Search name, phone, email, company or code" label="Search candidates" />
            <button type="submit" className="sr-only">
              Search
            </button>
          </form>
          <Select value={stage ?? ALL} onValueChange={(v) => setParams({ stage: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-48" aria-label="Filter by stage">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Any stage</SelectItem>
              {STAGES.map((s) => (
                <SelectItem key={s} value={s}>
                  {stageName(s)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={inPipeline === undefined ? ALL : inPipeline ? "in" : "out"} onValueChange={(v) => setParams({ pipeline: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-44" aria-label="Filter by pipeline">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>In pipeline or not</SelectItem>
              {(Object.keys(PIPELINE_CHOICES) as PipelineChoice[]).map((c) => (
                <SelectItem key={c} value={c}>
                  {PIPELINE_CHOICES[c]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={lastOutcome ?? ALL} onValueChange={(v) => setParams({ outcome: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-48" aria-label="Filter by last outcome">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Any last outcome</SelectItem>
              {CONTACT_OUTCOMES.map((o) => (
                <SelectItem key={o} value={o}>
                  {CONTACT_OUTCOME_LABEL[o]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FiltersPopover
            active={panelCount}
            onClearAll={() => setParams(clearFilterParams(CANDIDATE_PANEL_KEYS))}
            // Typed boxes save when the panel closes, before they unmount.
            onOpenChange={(isOpen) => !isOpen && formRef.current?.requestSubmit()}
          >
            <LocationFilter form={SEARCH_FORM} value={location} />
            <LocationFilter form={SEARCH_FORM} value={qualification} name="qualification" label="Qualification" />
            <LocationFilter form={SEARCH_FORM} value={industry} name="industry" label="Industry" />
            <Select value={notice === undefined ? ALL : String(notice)} onValueChange={(v) => setParams({ notice: v === ALL ? null : v, page: null })}>
              <SelectTrigger className="w-full" aria-label="Filter by notice period">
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
            {canFilterOwner && <OwnerFilter value={ownerId} onChange={(v) => setParams({ owner: v ?? null, page: null })} />}
            {statusChoices.length > 0 && (
              <Select value={status ?? ALL} onValueChange={(v) => setParams({ status: v === ALL ? null : v, page: null })}>
                <SelectTrigger className="w-full" aria-label="Filter by status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Any status</SelectItem>
                  {statusChoices.map((s) => (
                    <SelectItem key={s} value={s}>
                      {SUBMISSION_STATUS_LABEL[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {canFilterClient && <ClientFilter value={clientId} onChange={(v) => setParams({ client: v ?? null, page: null })} />}
            {canFilterVendor && <VendorFilter value={vendorId} onChange={(v) => setParams({ vendor: v ?? null, page: null })} />}
            <Select value={source ?? ALL} onValueChange={(v) => setParams({ source: v === ALL ? null : v, page: null })}>
              <SelectTrigger className="w-full" aria-label="Filter by source">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Any source</SelectItem>
                {CANDIDATE_SOURCES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {CANDIDATE_SOURCE_LABEL[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={gender ?? ALL} onValueChange={(v) => setParams({ gender: v === ALL ? null : v, page: null })}>
              <SelectTrigger className="w-full" aria-label="Filter by gender">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Any gender</SelectItem>
                {CANDIDATE_GENDERS.map((g) => (
                  <SelectItem key={g} value={g}>
                    {CANDIDATE_GENDER_LABEL[g]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex items-center gap-2">
              <Input
                key={`from-${minAge}`}
                form={SEARCH_FORM}
                name="ageFrom"
                type="number"
                inputMode="numeric"
                min={0}
                max={CANDIDATE_AGE_MAX}
                defaultValue={minAge ?? ""}
                placeholder="Age from"
                aria-label="Lowest age"
                className="tabular w-full"
                onBlur={(e) => e.currentTarget.form?.requestSubmit()}
              />
              <span className="text-muted-foreground">to</span>
              <Input
                key={`to-${maxAge}`}
                form={SEARCH_FORM}
                name="ageTo"
                type="number"
                inputMode="numeric"
                min={0}
                max={CANDIDATE_AGE_MAX}
                defaultValue={maxAge ?? ""}
                placeholder="Age to"
                aria-label="Highest age"
                className="tabular w-full"
                onBlur={(e) => e.currentTarget.form?.requestSubmit()}
              />
            </div>
            <div className="flex items-center gap-2">
              <Input
                key={`created-from-${createdFrom}`}
                form={SEARCH_FORM}
                name="createdFrom"
                type="date"
                max={createdTo}
                defaultValue={createdFrom ?? ""}
                aria-label="Added from"
                className="w-full"
                onChange={(e) => e.currentTarget.form?.requestSubmit()}
              />
              <span className="text-muted-foreground">to</span>
              <Input
                key={`created-to-${createdTo}`}
                form={SEARCH_FORM}
                name="createdTo"
                type="date"
                min={createdFrom}
                defaultValue={createdTo ?? ""}
                aria-label="Added to"
                className="w-full"
                onChange={(e) => e.currentTarget.form?.requestSubmit()}
              />
            </div>
            <div className="sm:col-span-2">
              <CustomFieldFilter params={searchParams} setParams={setParams} />
            </div>
          </FiltersPopover>
          {canSelect && selectedCandidates.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
              <span className="text-sm font-medium text-primary" aria-live="polite">
                {selectedCandidates.length} selected
              </span>
              <Button type="button" variant="ghost" size="sm" onClick={() => setSelected({})}>
                Clear
              </Button>
              {canLogOutcome && (
                <Button type="button" size="sm" variant={canReassign ? "outline" : "default"} className="ml-auto sm:ml-0" onClick={() => setLoggingOutcome(selectedCandidates)}>
                  <ClipboardCheck /> Log outcome
                </Button>
              )}
              {canReassign && (
                <Button type="button" size="sm" onClick={() => setReassigning(selectedCandidates)}>
                  <UserRoundPen /> Reassign
                </Button>
              )}
            </div>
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
            icon={Users}
            title={filtered ? "No candidates match these filters" : "No candidates yet"}
            hint={filtered ? "Try another search or clear a filter." : "Add your first interested candidate to start building your database."}
            action={filtered ? undefined : addButton}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  {canSelect && (
                    <TableHead className="w-0">
                      <SelectAll candidates={selectable(data.items)} selected={selected} onToggle={() => togglePage(selectable(data.items))} />
                    </TableHead>
                  )}
                  <TableHead className="text-overline uppercase">Candidate</TableHead>
                  <TableHead className="text-overline uppercase">Phone</TableHead>
                  <TableHead className="text-overline uppercase">Company</TableHead>
                  <TableHead className="text-overline uppercase">Experience</TableHead>
                  <TableHead className="text-overline text-right uppercase">CTC</TableHead>
                  <TableHead className="text-overline uppercase">Notice</TableHead>
                  <TableHead className="text-overline uppercase">Location</TableHead>
                  <TableHead className="text-overline hidden uppercase lg:table-cell">Qualification</TableHead>
                  <TableHead className="text-overline hidden uppercase lg:table-cell">Industry</TableHead>
                  <CustomColumnHeads columns={customColumns} />
                  <TableHead className="text-overline uppercase">Client / position</TableHead>
                  <TableHead className="text-overline uppercase">Last outcome</TableHead>
                  <TableHead className="text-overline uppercase">Reference</TableHead>
                  <TableHead className="text-overline uppercase">Added</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((candidate) => (
                  <TableRow key={candidate.id} data-state={selected[candidate.id] ? "selected" : undefined}>
                    {canSelect && (
                      <TableCell>
                        {candidate.canEdit !== false && (
                          <input
                            type="checkbox"
                            className="block size-4 accent-primary"
                            checked={Boolean(selected[candidate.id])}
                            onChange={() => toggle(candidate)}
                            aria-label={`Select ${candidate.name}`}
                          />
                        )}
                      </TableCell>
                    )}
                    <TableCell>
                      <button
                        type="button"
                        onClick={() => setOpenId(candidate.id)}
                        className="rounded-sm text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <span className="block font-medium hover:underline">{candidate.name}</span>
                        {candidate.inPipeline && (
                          <span className="mt-0.5 block">
                            <StatusBadge tone="info">In pipeline</StatusBadge>
                          </span>
                        )}
                        <span className="block text-xs text-muted-foreground">
                          <span className="font-mono">{candidateCode(candidate.code)}</span>
                          {candidate.vendor && ` · via ${candidate.vendor.name}${candidate.vendorSeat ? ` (${candidate.vendorSeat.name})` : ""}`}
                        </span>
                      </button>
                    </TableCell>
                    <TableCell className="tabular whitespace-nowrap">
                      {candidate.phone}
                      {canWhatsApp && candidate.archivedAt === null && <WhatsAppLink candidate={candidate} />}
                      <MarkInterestedAction candidate={candidate} />
                      <LogCallAction candidate={candidate} />
                    </TableCell>
                    <TableCell>{candidate.currentCompany ?? NONE}</TableCell>
                    <TableCell className="whitespace-nowrap">{formatExperience(candidate.experienceMonths) ?? NONE}</TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      {candidate.currentCtcPaise === null ? NONE : <span className="tabular">{formatPaise(candidate.currentCtcPaise)}</span>}
                      {candidate.expectedCtcPaise !== null && (
                        <span className="tabular block text-xs text-muted-foreground">Expects {formatPaise(candidate.expectedCtcPaise)}</span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {candidate.noticePeriodDays === null ? NONE : candidate.noticePeriodDays === 0 ? "Immediate" : `${candidate.noticePeriodDays} days`}
                    </TableCell>
                    <TableCell>{candidate.currentLocation ?? NONE}</TableCell>
                    <TableCell className="hidden lg:table-cell">{candidate.education ?? NONE}</TableCell>
                    <TableCell className="hidden lg:table-cell">{candidate.sector ?? NONE}</TableCell>
                    <CustomColumnCells columns={customColumns} values={candidate.customFields} />
                    <TableCell>
                      {candidate.latestSubmission ? (
                        <button
                          type="button"
                          onClick={() => setSubmissionId(candidate.latestSubmission?.id ?? null)}
                          aria-label={`Open client details of ${candidate.name} for ${candidate.latestSubmission.clientName}`}
                          className="rounded-sm text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                        >
                          <span className="block hover:underline">{candidate.latestSubmission.clientName}</span>
                          <span className="block text-xs text-muted-foreground">
                            {candidate.latestSubmission.requirementTitle} · {stageAndStatus(stageName(candidate.latestSubmission.stage), candidate.latestSubmission.status)}
                            {candidate.latestSubmission.count > 1 && ` · +${candidate.latestSubmission.count - 1}`}
                          </span>
                        </button>
                      ) : (
                        NONE
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {candidate.lastContact ? (
                        <>
                          <ContactOutcomeBadge outcome={candidate.lastContact.outcome} />
                          {candidate.lastContact.note && (
                            <span className="block max-w-48 truncate text-xs text-muted-foreground" title={candidate.lastContact.note}>
                              {candidate.lastContact.note}
                            </span>
                          )}
                          <span className="block text-xs text-muted-foreground">{formatDateTimeWithYear(candidate.lastContact.createdAt)}</span>
                        </>
                      ) : (
                        <span className="text-muted-foreground">Not contacted</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {candidate.vendor && <span className="block">{referenceOf(candidate)}</span>}
                      <span className={candidate.vendor ? "block text-xs text-muted-foreground" : "block"}>
                        {candidate.vendor && "Recruiter: "}
                        {candidate.owner.id === me.id ? `${candidate.owner.name} (you)` : candidate.owner.name}
                      </span>
                      {candidate.source && <span className="block text-xs text-muted-foreground">{CANDIDATE_SOURCE_LABEL[candidate.source]}</span>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">{formatDateTime(candidate.createdAt)}</TableCell>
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
      <CandidateImportSheet open={importing} onOpenChange={setImporting} />
      {canReassign && <CandidateBulkReassign candidates={reassigning} onOpenChange={(isOpen) => !isOpen && setReassigning(null)} onReassigned={unselect} />}
      {canLogOutcome && <CandidateBulkOutcome candidates={loggingOutcome} onOpenChange={(isOpen) => !isOpen && setLoggingOutcome(null)} onLogged={unselect} />}
      <CandidateFormSheet
        candidate={editing}
        open={editing !== null}
        onOpenChange={(isOpen) => !isOpen && setEditing(null)}
        onSaved={(saved) => {
          // After an edit, go back to the candidate it came from.
          setOpenId(saved.id);
          setEditing(null);
        }}
      />
      <SubmissionSheet submissionId={submissionId} onOpenChange={(isOpen) => !isOpen && setSubmissionId(null)} />
      <CandidateDetailSheet
        candidateId={openId}
        onOpenChange={(isOpen) => {
          if (isOpen) return;
          setOpenId(null);
          if (candidateParam) setParams({ candidate: null });
        }}
        onEdit={(candidate) => {
          setOpenId(null);
          setEditing(candidate);
        }}
      />
    </>
  );
}

/** The rows the bulk actions take: a row the caller only reads (`canEdit` false, T-2529) would be refused by the API. */
function selectable(candidates: readonly Candidate[]): readonly Candidate[] {
  return candidates.filter((c) => c.canEdit !== false);
}

/** The header checkbox: ticks or unticks every candidate on this page; shows a dash when only some are ticked. */
function SelectAll({ candidates, selected, onToggle }: { candidates: readonly Candidate[]; selected: Record<string, Candidate>; onToggle: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const ticked = candidates.filter((c) => selected[c.id]).length;
  const some = ticked > 0 && ticked < candidates.length;
  // `indeterminate` is a DOM property only; React has no attribute for it.
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = some;
  }, [some]);
  return (
    <input
      ref={ref}
      type="checkbox"
      className="block size-4 accent-primary"
      checked={ticked > 0 && ticked === candidates.length}
      disabled={candidates.length === 0}
      onChange={onToggle}
      aria-label="Select all candidates on this page"
    />
  );
}
