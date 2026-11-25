"use client";

import {
  ROLE_LABEL,
  STAGES,
  SUBMISSION_ORIGINS,
  SUBMISSION_ORIGIN_LABEL,
  SUBMISSION_STATUSES,
  SUBMISSION_STATUS_LABEL,
  SUBMISSION_STATUS_STAGE,
  canAccess,
  findNavItem,
  type Stage,
} from "@fa/shared";
import { Lock, Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { SearchBox } from "@/components/patterns/search-box";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useListParams } from "@/lib/list-params";
import { useCurrentUser } from "@/lib/session";
import { useCandidate } from "../../_components/queries";
import { ViewSwitch } from "../../_components/view-switch";
import { AddSubmissionSheet } from "./add-submission-sheet";
import { MoveDialog, type MoveRequest } from "./move-dialog";
import type { Submission } from "./queries";
import { StageColumn } from "./stage-column";
import { SubmissionSheet } from "./submission-sheet";

/** The status select value for "every status". */
const ANY = "any";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "Showing only this candidate", with a way back to the whole board. */
function CandidateFilter({ candidateId, onClear }: { candidateId: string; onClear: () => void }) {
  const { data } = useCandidate(candidateId);
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted-foreground">Showing only</span>
      <span className="font-medium">{data?.name ?? "this candidate"}</span>
      <Button type="button" variant="outline" size="sm" onClick={onClear}>
        <X /> Show everyone
      </Button>
    </div>
  );
}

/**
 * The pipeline board inside Candidates (T-304): one column per stage in `STAGES` order, each a
 * server-paginated list. Move a candidate from a card's menu or by dragging it to another column;
 * the API logs every move. The search and the candidate filter (`?candidate=<id>`, linked from a
 * candidate's detail, T-038), the status filter (`?status=`, T-1904: only the column of that status's stage) and the source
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
  const candidateId = candidateParam && UUID.test(candidateParam) ? candidateParam : undefined;
  const status = SUBMISSION_STATUSES.find((s) => s === searchParams.get("status"));
  const origin = SUBMISSION_ORIGINS.find((o) => o === searchParams.get("origin"));
  const columns = status ? [SUBMISSION_STATUS_STAGE[status]] : STAGES;

  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [moving, setMoving] = useState<MoveRequest | null>(null);
  const dragged = useRef<Submission | null>(null);

  const clearCandidate = () => setParams({ candidate: null });

  const dropOn = (to: Stage) => {
    const submission = dragged.current;
    dragged.current = null;
    if (submission && submission.stage !== to) setMoving({ submission, to });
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
                  {SUBMISSION_ORIGIN_LABEL[o]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {candidateId && <CandidateFilter candidateId={candidateId} onClear={clearCandidate} />}
        <div className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 md:-mx-6 md:px-6" aria-label="Pipeline board">
          {columns.map((stage) => (
            <StageColumn
              key={stage}
              stage={stage}
              q={q || undefined}
              candidateId={candidateId}
              status={status}
              origin={origin}
              onOpen={(s) => setOpenId(s.id)}
              onMove={(submission, to) => setMoving({ submission, to })}
              onDragStart={(s) => {
                dragged.current = s;
              }}
              onDropHere={() => dropOn(stage)}
            />
          ))}
        </div>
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
          // A stage with statuses opens on itself, so a status can change without leaving the stage (T-1904).
          const own = SUBMISSION_STATUSES.some((s) => SUBMISSION_STATUS_STAGE[s] === submission.stage);
          const to = own ? submission.stage : STAGES.find((s) => s !== submission.stage);
          if (to) setMoving({ submission, to });
        }}
      />
      <MoveDialog request={moving} onOpenChange={(isOpen) => !isOpen && setMoving(null)} />
    </>
  );
}
