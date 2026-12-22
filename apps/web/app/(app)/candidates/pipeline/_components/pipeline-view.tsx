"use client";

import {
  ROLE_LABEL,
  STAGES,
  SUBMISSION_ORIGIN_LABEL,
  SUBMISSION_ORIGINS,
  SUBMISSION_STATUSES,
  SUBMISSION_STATUS_LABEL,
  SUBMISSION_STATUS_STAGE,
  canAccess,
  findNavItem,
  type BoardColumn,
  type SubmissionOrigin,
} from "@fa/shared";
import { Lock, Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { SearchBox } from "@/components/patterns/search-box";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LoadError } from "@/components/patterns/load-error";
import { Skeleton } from "@/components/ui/skeleton";
import { useListParams } from "@/lib/list-params";
import { useCustomStages, usePipelineConfig } from "@/lib/pipeline-config";
import { useCurrentUser } from "@/lib/session";
import { useCandidate } from "../../_components/queries";
import { ViewSwitch } from "../../_components/view-switch";
import { AddSubmissionSheet } from "./add-submission-sheet";
import { inColumn, visibleColumns } from "./board-columns";
import { MoveDialog, type MoveRequest } from "./move-dialog";
import { usePartnerCandidateName, type Submission } from "./queries";
import { StageColumn } from "./stage-column";
import { SubmissionSheet } from "./submission-sheet";
import { isUuid } from "@/lib/uuid";

/** The status select value for "every status". */
const ANY = "any";

/** "Showing only this candidate", with a way back to the whole board. */
function CandidateFilter({ candidateId, partner, onClear }: { candidateId: string; partner: boolean; onClear: () => void }) {
  const { data, isError } = useCandidate(candidateId);
  const partnerName = usePartnerCandidateName(candidateId, partner && isError);
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted-foreground">Showing only</span>
      <span className="font-medium">{data?.name ?? partnerName.data ?? "this candidate"}</span>
      <Button type="button" variant="outline" size="sm" onClick={onClear}>
        <X /> Show everyone
      </Button>
    </div>
  );
}

/** The source filter narrows the board's own cards; the Partner applications page lists more (D-22486), so it has another name (T-2508). */
const ORIGIN_FILTER_LABEL: Record<SubmissionOrigin, string> = { VENDOR: "Sent by vendors", STAFF: SUBMISSION_ORIGIN_LABEL.STAFF };

/**
 * The pipeline board inside Candidates (T-304): one column per stage in `STAGES` order, each followed by the agency's
 * custom stages inside it (`boardColumns`, T-2456a, D-22456; a switched-off stage keeps its base column only while candidates sit in it, T-2456c), each a
 * server-paginated list. Move a candidate from a card's menu or by dragging it to another column;
 * the API logs every move. The search and the candidate filter (`?candidate=<id>`, linked from a
 * candidate's detail, T-038), the status filter (`?status=`, T-1904: only the columns of that status's stage) and the source
 * filter (`?origin=VENDOR|STAFF`, T-2339; the full vendor list is the Partner applications tab, T-2359) live in the URL. Rows follow the caller's scope (API).
 */
export function PipelineView() {
  const me = useCurrentUser();
  const item = findNavItem("candidates", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <PipelineBoard />;
}

/** The module body, rendered only for roles that may open it, so a refused role never calls the API. */
function PipelineBoard() {
  const { searchParams, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const candidateParam = searchParams.get("candidate");
  const candidateId = candidateParam && isUuid(candidateParam) ? candidateParam : undefined;
  const status = SUBMISSION_STATUSES.find((s) => s === searchParams.get("status"));
  const origin = SUBMISSION_ORIGINS.find((o) => o === searchParams.get("origin"));
  const rules = usePipelineConfig().data?.items;
  const customStages = useCustomStages();
  const columns = visibleColumns(rules, customStages.data?.items, status ? SUBMISSION_STATUS_STAGE[status] : undefined);

  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [moving, setMoving] = useState<MoveRequest | null>(null);
  const dragged = useRef<Submission | null>(null);

  const clearCandidate = () => setParams({ candidate: null });

  /** A drop on another column asks to move there: a custom column names its id, a base column null (T-2456a). */
  const dropOn = (column: BoardColumn) => {
    const submission = dragged.current;
    dragged.current = null;
    if (submission && !inColumn(submission, column.stage, column.customStageId)) {
      setMoving({ submission, to: column.stage, customStageId: column.customStageId });
    }
  };

  return (
    <>
      <PageHeader
        title="Pipeline"
        description="Every candidate put forward for a requirement, by stage from interested to joined or dropped."
        actions={
          <>
            <ViewSwitch current="board" />
            <Button onClick={() => setAdding(true)}>
              <Plus /> Add to pipeline
            </Button>
          </>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="min-w-0 flex-1">
            <SearchBox value={q} onSearch={(value) => setParams({ q: value })} placeholder="Search candidate, requirement or client" label="Search the pipeline" />
          </div>
          <Select value={status ?? ANY} onValueChange={(v) => setParams({ status: v === ANY ? null : v })}>
            <SelectTrigger className="w-full sm:w-52" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>Any status</SelectItem>
              {SUBMISSION_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {SUBMISSION_STATUS_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={origin ?? ANY} onValueChange={(v) => setParams({ origin: v === ANY ? null : v })}>
            <SelectTrigger className="w-full sm:w-52" aria-label="Filter by source">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>Any source</SelectItem>
              {SUBMISSION_ORIGINS.map((o) => (
                <SelectItem key={o} value={o}>
                  {ORIGIN_FILTER_LABEL[o]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {candidateId && <CandidateFilter candidateId={candidateId} partner={origin === "VENDOR"} onClear={clearCandidate} />}
        {customStages.error ? (
          <LoadError error={customStages.error} onRetry={() => void customStages.refetch()} />
        ) : customStages.isPending ? (
          // The base columns filter out custom-stage cards, so wait for the custom stages before asking for any column.
          <div className="flex gap-3 overflow-hidden" aria-busy="true">
            <Skeleton className="h-64 w-72 shrink-0 rounded-xl" />
            <Skeleton className="h-64 w-72 shrink-0 rounded-xl" />
            <Skeleton className="h-64 w-72 shrink-0 rounded-xl" />
          </div>
        ) : (
        <div className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 md:-mx-6 md:px-6" aria-label="Pipeline board">
          {columns.map((column) => (
            <StageColumn
              key={`${column.stage}-${column.customStageId ?? "base"}`}
              column={column}
              columns={columns}
              q={q || undefined}
              candidateId={candidateId}
              status={status}
              origin={origin}
              onOpen={(s) => setOpenId(s.id)}
              onMove={(submission, to, customStageId) => setMoving({ submission, to, customStageId })}
              onDragStart={(s) => {
                dragged.current = s;
              }}
              onDropHere={() => dropOn(column)}
            />
          ))}
        </div>
        )}
      </div>
      <AddSubmissionSheet
        open={adding}
        onOpenChange={setAdding}
        onSaved={(saved) => {
          setAdding(false);
          setOpenId(saved.id);
        }}
      />
      <SubmissionSheet
        submissionId={openId}
        onOpenChange={(isOpen) => !isOpen && setOpenId(null)}
        onMove={(submission) => {
          // A stage with statuses or custom stages opens on itself, so a status or column can change without leaving the stage (T-1904, T-2456a).
          const own =
            SUBMISSION_STATUSES.some((s) => SUBMISSION_STATUS_STAGE[s] === submission.stage) ||
            (customStages.data?.items ?? []).some((c) => c.kind === submission.stage);
          const to = own ? submission.stage : STAGES.find((s) => s !== submission.stage);
          if (to) setMoving({ submission, to });
        }}
      />
      <MoveDialog request={moving} onOpenChange={(isOpen) => !isOpen && setMoving(null)} />
    </>
  );
}
