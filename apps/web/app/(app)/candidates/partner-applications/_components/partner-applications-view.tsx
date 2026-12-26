"use client";

import {
  DEFAULT_PAGE_SIZE,
  ROLE_LABEL,
  STAGES,
  SUBMISSION_ORIGIN_LABEL,
  canAccess,
  findNavItem,
} from "@fa/shared";
import { BriefcaseBusiness, Handshake, Lock, UserPlus } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { EntityCell } from "@/components/patterns/entity-cell";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { ViewSwitch } from "@/components/patterns/view-switch";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCandidateFields, type CandidateField } from "@/lib/candidate-fields";
import { candidateCode, requirementCode } from "@/lib/codes";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useStageName } from "@/lib/pipeline-config";
import { useCurrentUser } from "@/lib/session";
import { CallCell, CallHistoryList, LogCallForm, callFilterFromParam } from "../../_components/call-status";
import { listCustomColumns } from "../../_components/custom-columns";
import { CustomColumnCells, CustomColumnHeads, CustomColumnLines } from "../../_components/custom-value-columns";
import { stageAndStatus, submittedOn, vendorLabel } from "../../_components/submission-format";
import { NoJobView } from "./no-job-view";
import { CallStatusFilter, PartnerProfile, PhoneLink, PickedText, ProfileText, profileLines } from "./partner-row-parts";
import { usePartnerApplications, usePartnerCallLog, useSetPartnerCallStatus, type PartnerApplication } from "./queries";

const ALL = "all";
const PATH = "/candidates/partner-applications";
/** `?view=no-job`: the vendor candidates sent without a job (T-2543). */
const NO_JOB = "no-job";
const VIEWS = [
  { key: "job", label: "On a job", href: PATH, icon: BriefcaseBusiness },
  { key: NO_JOB, label: "No job yet", href: `${PATH}?view=${NO_JOB}`, icon: UserPlus },
] as const;

/**
 * Partner applications inside Candidates (T-2359, D-22359): the candidates vendors put forward (`origin=VENDOR`), with the
 * vendor, the requirement and client, the day it came in and its stage. Search and the stage filter live in the URL; rows
 * follow the caller's scope (API), where a Manager also reads their own vendors' rows. T-2474 (D-22474) adds the call
 * status (filter `?call=`, column, Log call and Call history in an opened row when the API's `canLogCall` allows),
 * Picked by and the aligned client. T-2543 (D-22543) adds the "No job yet" view for candidates a vendor sent without a job.
 */
export function PartnerApplicationsView() {
  const me = useCurrentUser();
  const item = findNavItem("candidates", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <PartnerApplicationsPage />;
}

/** The header with its two views, rendered only for roles that may open the page, so a refused role never calls the API. */
function PartnerApplicationsPage() {
  const noJob = useListParams().get("view") === NO_JOB;
  return (
    <>
      <PageHeader
        title={SUBMISSION_ORIGIN_LABEL.VENDOR}
        description={noJob ? "Candidates your vendors sent without a job, newest first. Call them, then add them to a requirement." : "Candidates your vendors put forward for a requirement, newest change first."}
        actions={<ViewSwitch label="Partner applications views" views={VIEWS} current={noJob ? NO_JOB : "job"} />}
      />
      {noJob ? <NoJobView /> : <PartnerApplicationsBody />}
    </>
  );
}

/** The candidates put forward for a job. */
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
        <CallStatusFilter value={callStatus} onChange={(value) => setParams({ call: value, page: null })} />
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
          {profileLines(row.partnerCandidate).length > 0 && (
            <div className="mt-1 text-xs text-muted-foreground lg:hidden">
              <ProfileText profile={row.partnerCandidate} />
            </div>
          )}
          <CustomColumnLines columns={columns} values={values} />
        </TableCell>
        <TableCell className="hidden whitespace-normal sm:table-cell">{vendorLabel(row.candidate.vendor)}</TableCell>
        <TableCell className="hidden whitespace-normal lg:table-cell">
          <ProfileText profile={row.partnerCandidate} />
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
            <PartnerProfile profile={row.partnerCandidate} fields={fields} />
            {row.canLogCall ? <PartnerCallForm row={row} /> : <p className="text-sm text-muted-foreground">Only the recruiter of this application, the team on its job or a manager can log a call.</p>}
            <PartnerCallHistory id={row.id} />
          </TableCell>
        </TableRow>
      )}
    </>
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
