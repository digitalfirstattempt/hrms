"use client";

import {
  APPLICATION_CALL_STATUSES,
  APPLICATION_CALL_STATUS_LABEL,
  APPLICATION_CALL_STATUS_NONE,
  DEFAULT_PAGE_SIZE,
  ROLE_LABEL,
  STAGES,
  SUBMISSION_ORIGIN_LABEL,
  canAccess,
  findNavItem,
} from "@fa/shared";
import { Handshake, Lock, Phone } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { EntityCell } from "@/components/patterns/entity-cell";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCandidateFields, type CandidateField } from "@/lib/candidate-fields";
import { candidateCode, requirementCode } from "@/lib/codes";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { formatExperience } from "@/lib/experience";
import { useListParams } from "@/lib/list-params";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useStageName } from "@/lib/pipeline-config";
import { useCurrentUser } from "@/lib/session";
import { CallCell, CallHistoryList, LogCallForm, callFilterFromParam } from "../../_components/call-status";
import { listCustomColumns } from "../../_components/custom-columns";
import { CustomColumnCells, CustomColumnHeads, CustomColumnLines, CustomValueDetails } from "../../_components/custom-value-columns";
import { stageAndStatus, submittedOn, vendorLabel } from "../../_components/submission-format";
import { usePartnerApplications, usePartnerCallLog, useSetPartnerCallStatus, type PartnerApplication } from "./queries";

const ALL = "all";

/**
 * Partner applications inside Candidates (T-2359, D-22359): the candidates vendors put forward (`origin=VENDOR`), with the
 * vendor, the requirement and client, the day it came in and its stage. Search and the stage filter live in the URL; rows
 * follow the caller's scope (API), where a Manager also reads their own vendors' rows. T-2474 (D-22474) adds the call
 * status (filter `?call=`, column, Log call and Call history in an opened row when the API's `canLogCall` allows),
 * Picked by and the aligned client.
 */
export function PartnerApplicationsView() {
  const me = useCurrentUser();
  const item = findNavItem("candidates", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <PartnerApplicationsBody />;
}

/** The module body, rendered only for roles that may open it, so a refused role never calls the API. */
function PartnerApplicationsBody() {
  const { get, page, setParams } = useListParams();
  const stageName = useStageName();
  const q = get("q");
  const stage = STAGES.find((s) => s === get("stage"));
  const callStatus = callFilterFromParam(get("call"));
  const [openId, setOpenId] = useState<string | null>(null);
  const fields = useCandidateFields().data?.items ?? [];

  const { data, isPending, error, isFetching } = usePartnerApplications({ stage, callStatus, q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const filtered = Boolean(q || stage || callStatus);
  const onPage = (p: number) => setParams({ page: p > 1 ? String(p) : null });

  return (
    <>
      <PageHeader
        title={SUBMISSION_ORIGIN_LABEL.VENDOR}
        description="Candidates your vendors put forward for a requirement, newest change first."
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <Select value={stage ?? ALL} onValueChange={(v) => setParams({ stage: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-44" aria-label="Filter by stage">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All stages</SelectItem>
              {STAGES.map((s) => (
                <SelectItem key={s} value={s}>
                  {stageName(s)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={callStatus ?? ALL} onValueChange={(v) => setParams({ call: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-44" aria-label="Filter by call status">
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
          <div className="min-w-48 flex-1">
            <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search candidate, requirement or client" label="Search partner applications" />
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
            icon={Handshake}
            title={filtered ? "No matches" : "No partner applications yet"}
            hint={filtered ? "Nothing matches. Clear the search or the filters." : "Candidates your vendors put forward from the vendor portal show up here."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Candidate</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Vendor</TableHead>
                  <TableHead className="hidden text-overline uppercase lg:table-cell">Profile</TableHead>
                  <CustomColumnHeads columns={listCustomColumns(fields)} />
                  <TableHead className="hidden text-overline uppercase md:table-cell">Requirement</TableHead>
                  <TableHead className="hidden text-overline uppercase lg:table-cell">Aligned client</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Stage</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Call status</TableHead>
                  <TableHead className="hidden text-overline uppercase lg:table-cell">Picked by</TableHead>
                  <TableHead className="w-0 text-right text-overline uppercase">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => (
                  <PartnerRow key={row.id} row={row} fields={fields} open={openId === row.id} onToggle={() => setOpenId(openId === row.id ? null : row.id)} />
                ))}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={onPage} />
            </div>
          </div>
        )}
      </div>
    </>
  );
}

/** Who picked the row (the first person to log a call) and when, or "Not picked". */
function PickedText({ row }: { row: PartnerApplication }) {
  if (!row.pickedBy) return <span className="text-muted-foreground">Not picked</span>;
  return (
    <span className="block">
      <span className="block">{row.pickedBy.name}</span>
      {row.pickedAt && <span className="block text-xs text-muted-foreground">{formatDateTimeWithYear(row.pickedAt)}</span>}
    </span>
  );
}

/** The candidate's profile (T-2481, Book1 Partner application sheet): place, qualification, industry and experience, then company and CTC. */
function profileLines(row: PartnerApplication): string[] {
  const p = row.partnerCandidate;
  if (!p) return [];
  const about = [p.location, p.qualification, p.industry, formatExperience(p.experienceMonths)].filter(Boolean).join(" · ");
  const work = [p.currentCompany, p.currentCtcPaise === null ? null : `CTC ${formatPaise(p.currentCtcPaise)}`].filter(Boolean).join(" · ");
  return [about, work].filter((line) => line !== "");
}

function ProfileText({ row }: { row: PartnerApplication }) {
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

/** The candidate's number, tap to call (T-2502): the recruiter put on the job calls the candidate from this row. */
function PhoneLink({ phone }: { phone: string }) {
  return (
    <a href={`tel:${phone}`} className="tabular inline-flex items-center gap-1 hover:underline">
      <Phone className="size-3.5 text-muted-foreground" aria-hidden />
      {phone}
    </a>
  );
}

function PartnerRow({ row, fields, open, onToggle }: { row: PartnerApplication; fields: readonly CandidateField[]; open: boolean; onToggle: () => void }) {
  // The Candidates list's own rule for which custom fields are columns (T-2511).
  const columns = listCustomColumns(fields);
  const values = row.partnerCandidate?.customFields;
  const stageName = useStageName();
  const { requirement } = row;
  const stageText = `${submittedOn(row.createdAt)} · ${stageAndStatus(stageName(row.stage), row.status)}`;
  return (
    <>
      <TableRow>
        <TableCell className="whitespace-normal sm:whitespace-nowrap">
          <EntityCell name={row.candidate.name} href={`/candidates/pipeline?candidate=${row.candidate.id}&origin=VENDOR`} secondary={<span className="font-mono">{candidateCode(row.candidate.code)}</span>} />
          {row.partnerCandidate && (
            <div className="mt-1 text-xs">
              <PhoneLink phone={row.partnerCandidate.phone} />
            </div>
          )}
          <div className="mt-2 space-y-1 text-xs text-muted-foreground sm:hidden">
            <span className="block">{vendorLabel(row.candidate.vendor)}</span>
            <span className="block">{stageText}</span>
          </div>
          <div className="mt-2 space-y-1 text-xs md:hidden">
            <span className="block">
              {requirement.title} (<span className="font-mono">{requirementCode(requirement.code)}</span>)
            </span>
            <CallCell row={row} />
          </div>
          <div className="mt-1 text-xs lg:hidden">Aligned for {requirement.client.name}</div>
          {profileLines(row).length > 0 && (
            <div className="mt-1 text-xs text-muted-foreground lg:hidden">
              <ProfileText row={row} />
            </div>
          )}
          <CustomColumnLines columns={columns} values={values} />
        </TableCell>
        <TableCell className="hidden whitespace-normal sm:table-cell">{vendorLabel(row.candidate.vendor)}</TableCell>
        <TableCell className="hidden whitespace-normal lg:table-cell">
          <ProfileText row={row} />
        </TableCell>
        <CustomColumnCells columns={columns} values={values} />
        <TableCell className="hidden whitespace-normal md:table-cell">
          {requirement.title} (<span className="font-mono">{requirementCode(requirement.code)}</span>)
        </TableCell>
        <TableCell className="hidden whitespace-normal lg:table-cell">{requirement.client.name}</TableCell>
        <TableCell className="hidden whitespace-normal sm:table-cell">{stageText}</TableCell>
        <TableCell className="hidden whitespace-normal md:table-cell">
          <CallCell row={row} picked={false} />
        </TableCell>
        <TableCell className="hidden whitespace-normal lg:table-cell">
          <PickedText row={row} />
        </TableCell>
        <TableCell className="text-right whitespace-nowrap">
          <Button variant="outline" size="sm" onClick={onToggle} aria-expanded={open} aria-label={`${open ? "Hide" : "Open"} calls of ${row.candidate.name}`}>
            {open ? "Hide" : "Open"}
          </Button>
        </TableCell>
      </TableRow>
      {open && (
        <TableRow>
          <TableCell colSpan={9 + columns.length} className="whitespace-normal">
            <PartnerProfile row={row} fields={fields} />
            {row.canLogCall ? <PartnerCallForm row={row} /> : <p className="text-sm text-muted-foreground">Only the recruiter of this application, the team on its job or a manager can log a call.</p>}
            <PartnerCallHistory id={row.id} />
          </TableCell>
        </TableRow>
      )}
    </>
  );
}

/** The candidate's profile with labels, in the open row (T-2481). */
function PartnerProfile({ row, fields }: { row: PartnerApplication; fields: readonly CandidateField[] }) {
  const p = row.partnerCandidate;
  return (
    <dl className="mb-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
      <dt className="text-muted-foreground">Number</dt>
      <dd>{p ? <PhoneLink phone={p.phone} /> : "—"}</dd>
      <dt className="text-muted-foreground">Location</dt>
      <dd className="break-words">{p?.location ?? "—"}</dd>
      <dt className="text-muted-foreground">Qualification</dt>
      <dd className="break-words">{p?.qualification ?? "—"}</dd>
      <dt className="text-muted-foreground">Industry</dt>
      <dd className="break-words">{p?.industry ?? "—"}</dd>
      <dt className="text-muted-foreground">Experience</dt>
      <dd>{formatExperience(p?.experienceMonths ?? null) ?? "—"}</dd>
      <dt className="text-muted-foreground">Current company</dt>
      <dd className="break-words">{p?.currentCompany ?? "—"}</dd>
      <dt className="text-muted-foreground">Current CTC</dt>
      <dd className="tabular">{p?.currentCtcPaise == null ? "—" : `${formatPaise(p.currentCtcPaise)} a year`}</dd>
      <CustomValueDetails fields={fields} values={p?.customFields} />
    </dl>
  );
}

/** Log call on a partner application (T-2474): the shared form with the partner write. */
export function PartnerCallForm({ row }: { row: PartnerApplication }) {
  const set = useSetPartnerCallStatus();
  return <LogCallForm id={row.id} name={row.candidate.name} current={row.callStatus} set={set} />;
}

/** The calls logged on a partner application, newest first (T-2474). */
function PartnerCallHistory({ id }: { id: string }) {
  const [page, setPage] = useState(1);
  const log = usePartnerCallLog(id, page);
  return <CallHistoryList log={log} page={page} onPage={setPage} />;
}
