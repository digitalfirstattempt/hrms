"use client";

import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { UserPlus } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { EntityCell } from "@/components/patterns/entity-cell";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCandidateFields, type CandidateField } from "@/lib/candidate-fields";
import { candidateCode } from "@/lib/codes";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { AddToRequirementAction } from "../../_components/add-to-requirement-action";
import { CallCell, CallHistoryList, LogCallForm, callFilterFromParam } from "../../_components/call-status";
import { listCustomColumns } from "../../_components/custom-columns";
import { CustomColumnCells, CustomColumnHeads, CustomColumnLines } from "../../_components/custom-value-columns";
import { submittedOn, vendorLabel } from "../../_components/submission-format";
import { CallStatusFilter, PartnerProfile, PhoneLink, PickedText, ProfileText, profileLines } from "./partner-row-parts";
import { usePartnerCandidateCallLog, usePartnerCandidates, useSetPartnerCandidateCallStatus, type PartnerCandidate } from "./queries";

const DASH = <span className="text-muted-foreground">—</span>;

/**
 * Vendor candidates sent without a job (T-2543, D-22543), the second view of Partner applications: the same columns with a
 * dash for the requirement and the client. An opened row logs a call and, for whoever may (`canAddToRequirement`), puts the
 * candidate on a job; the row then moves to the other view with its call status.
 */
export function NoJobView() {
  const { get, page, setParams } = useListParams();
  const q = get("q");
  const callStatus = callFilterFromParam(get("call"));
  const [openId, setOpenId] = useState<string | null>(null);
  const fields = useCandidateFields().data?.items ?? [];
  const { data, isPending, error, isFetching } = usePartnerCandidates({ callStatus, q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  const onPage = (p: number) => setParams({ page: p > 1 ? String(p) : null });
  useClampPage(data, onPage);
  const filtered = Boolean(q || callStatus);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <CallStatusFilter value={callStatus} onChange={(value) => setParams({ call: value, page: null })} />
        <div className="min-w-48 flex-1">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search name, number, email or company" label="Search candidates with no job" />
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
          icon={UserPlus}
          title={filtered ? "No matches" : "Nobody is waiting for a job"}
          hint={filtered ? "Nothing matches. Clear the search or the filter." : "Candidates a vendor sends without choosing a job show up here."}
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
                <TableHead className="hidden text-overline uppercase sm:table-cell">Sent</TableHead>
                <TableHead className="hidden text-overline uppercase md:table-cell">Call status</TableHead>
                <TableHead className="hidden text-overline uppercase lg:table-cell">Picked by</TableHead>
                <TableHead className="w-0 text-right text-overline uppercase">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((row) => (
                <NoJobRow key={row.id} row={row} fields={fields} open={openId === row.id} onToggle={() => setOpenId(openId === row.id ? null : row.id)} />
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

function NoJobRow({ row, fields, open, onToggle }: { row: PartnerCandidate; fields: readonly CandidateField[]; open: boolean; onToggle: () => void }) {
  const columns = listCustomColumns(fields);
  const profile = row.partnerCandidate;
  const values = profile.customFields;
  return (
    <>
      <TableRow>
        <TableCell className="w-full max-w-0 whitespace-normal sm:w-auto sm:max-w-none sm:whitespace-nowrap">
          <EntityCell
            name={row.name}
            // Someone who only calls the candidate may not open it in Candidates.
            href={row.canAddToRequirement ? `/candidates?candidate=${row.id}` : undefined}
            secondary={<span className="font-mono">{candidateCode(row.code)}</span>}
          />
          <div className="mt-1 text-xs">
            <PhoneLink phone={profile.phone} />
          </div>
          <div className="mt-2 space-y-1 text-xs text-muted-foreground sm:hidden">
            <span className="block">{vendorLabel(row.vendor)}</span>
            <span className="block">{submittedOn(row.createdAt)}</span>
          </div>
          <div className="mt-2 text-xs md:hidden">
            <CallCell row={row} />
          </div>
          {profileLines(profile).length > 0 && (
            <div className="mt-1 text-xs text-muted-foreground lg:hidden">
              <ProfileText profile={profile} />
            </div>
          )}
          <CustomColumnLines columns={columns} values={values} />
        </TableCell>
        <TableCell className="hidden whitespace-normal sm:table-cell">{vendorLabel(row.vendor)}</TableCell>
        <TableCell className="hidden whitespace-normal lg:table-cell">
          <ProfileText profile={profile} />
        </TableCell>
        <CustomColumnCells columns={columns} values={values} />
        <TableCell className="hidden md:table-cell">{DASH}</TableCell>
        <TableCell className="hidden lg:table-cell">{DASH}</TableCell>
        <TableCell className="hidden whitespace-normal sm:table-cell">{submittedOn(row.createdAt)}</TableCell>
        <TableCell className="hidden whitespace-normal md:table-cell">
          <CallCell row={row} picked={false} />
        </TableCell>
        <TableCell className="hidden whitespace-normal lg:table-cell">
          <PickedText row={row} />
        </TableCell>
        <TableCell className="text-right whitespace-nowrap">
          <Button variant="outline" size="sm" onClick={onToggle} aria-expanded={open} aria-label={`${open ? "Hide" : "Open"} calls of ${row.name}`}>
            {open ? "Hide" : "Open"}
          </Button>
        </TableCell>
      </TableRow>
      {open && (
        <TableRow>
          <TableCell colSpan={9 + columns.length} className="whitespace-normal">
            <PartnerProfile profile={profile} fields={fields} />
            {row.canAddToRequirement ? (
              <AddToRequirementAction candidate={{ id: row.id, name: row.name }} archived={false} />
            ) : (
              <p className="text-sm text-muted-foreground">Only the person who owns this candidate or the Owner can add it to a requirement.</p>
            )}
            {row.canLogCall ? <NoJobCallForm row={row} /> : <p className="mt-3 text-sm text-muted-foreground">Marked do not contact. Only the Owner can reverse it.</p>}
            <NoJobCallHistory id={row.id} />
          </TableCell>
        </TableRow>
      )}
    </>
  );
}

function NoJobCallForm({ row }: { row: PartnerCandidate }) {
  const set = useSetPartnerCandidateCallStatus();
  return <LogCallForm id={row.id} name={row.name} current={row.callStatus} set={set} />;
}

function NoJobCallHistory({ id }: { id: string }) {
  const [page, setPage] = useState(1);
  const log = usePartnerCandidateCallLog(id, page);
  return <CallHistoryList log={log} page={page} onPage={setPage} />;
}
