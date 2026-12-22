"use client";

import {
  OWN_CANDIDATES_LABEL,
  POSITION_OUTCOME_LABEL,
  POSITION_OUTCOMES,
  ROLE_LABEL,
  STAGES,
  canAccess,
  canSeeRequirementBilling,
  canSeeRequirementFee,
  countsOwnCandidates,
  findNavItem,
  type PositionOutcome,
  type Stage,
} from "@fa/shared";
import { ArrowLeft, Lock, Users } from "lucide-react";
import Link from "next/link";
import { Fragment } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { InterviewStatusBadge } from "@/components/patterns/interview-status-badge";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { STAGE_DOT } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { candidateCode, requirementCode } from "@/lib/codes";
import { ageInDays, formatAge, formatBusinessDate, formatDateTime, formatInterviewWhen } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { countText } from "@/lib/count-text";
import { cn } from "@/lib/utils";
import { RequirementFeeLine } from "./requirement-facts";
import { useRequirement, useRequirementPipeline, type PipelineCandidate, type Requirement } from "./queries";
import { RequirementPriorityBadge } from "./requirement-priority-badge";
import { RequirementStatusBadge } from "./requirement-status-badge";
import { useStageName } from "@/lib/pipeline-config";

/**
 * One requirement and its candidates by pipeline stage (T-794, F-023). Read-only: a stage move, an
 * interview or a joining is changed where it is today (the board, Interviews, Joinings). The stage
 * filter, the outcome bucket a position count opened (`?outcome`, T-2493, D-22493) and the page live in the URL. The
 * API limits the candidates to the caller's scope.
 */
export function RequirementPipelineView({ id }: { id: string }) {
  const me = useCurrentUser();
  const item = findNavItem("requirements", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <RequirementPipeline id={id} />;
}

function RequirementPipeline({ id }: { id: string }) {
  const { data: req, error } = useRequirement(id);
  const back = (
    <Button variant="outline" size="sm" asChild>
      <Link href="/requirements">
        <ArrowLeft /> Requirements
      </Link>
    </Button>
  );
  if (error) {
    return (
      <>
        <PageHeader title="Requirement" actions={back} />
        <LoadError error={error} />
      </>
    );
  }
  if (!req) {
    return (
      <>
        <PageHeader title="Requirement" actions={back} />
        <div className="grid gap-3">
          <Skeleton className="h-24" />
          <Skeleton className="h-64" />
        </div>
      </>
    );
  }
  return (
    <>
      <PageHeader
        title={req.title}
        description={`${requirementCode(req.code)} · ${[req.client.name, req.location].filter(Boolean).join(" · ")}`}
        actions={back}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
        <Summary req={req} />
        <Candidates req={req} />
      </div>
    </>
  );
}

function Summary({ req }: { req: Requirement }) {
  const me = useCurrentUser();
  const archived = req.archivedAt !== null;
  const fields: [string, React.ReactNode][] = [
    ["Status", <RequirementStatusBadge key="status" status={req.status} />],
    ["Priority", <RequirementPriorityBadge key="priority" priority={req.priority} />],
    ["Openings", <span key="openings" className="tabular">{req.openings}</span>],
    [
      "Recruiters",
      req.assignments.length === 0
        ? "No one yet"
        : req.assignments.map((a) => (a.user.id === me.id ? `${a.user.name} (you)` : a.user.name)).join(", "),
    ],
  ];
  // The fee key is absent for roles that may not see it (D-022); never read a missing key as "client's fee".
  if (canSeeRequirementFee(me.role)) {
    fields.push(["Fee", <RequirementFeeLine key="fee" requirement={req} />]);
  }
  return (
    <section aria-label="Requirement summary" className="grid gap-3 rounded-xl border bg-card p-4">
      {archived && (
        <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
          {/* Who archived it is recorded from T-461 on; older archives name no one (D-068). */}
          Archived on {formatDateTime(req.archivedAt as string)}
          {req.archivedBy && ` by ${req.archivedBy.name}`}. Its candidates stay here for reference.
        </p>
      )}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm sm:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)]">
        {fields.map(([label, value]) => (
          <Fragment key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words">{value}</dd>
          </Fragment>
        ))}
      </dl>
    </section>
  );
}

function Candidates({ req }: { req: Requirement }) {
  const stageLabel = useStageName();
  const me = useCurrentUser();
  const seesBilling = canSeeRequirementBilling(me.role);
  const { searchParams, page, setParams } = useListParams();
  const stage = STAGES.find((s) => s === searchParams.get("stage"));
  const archived = req.archivedAt !== null;
  const outcome = archived ? undefined : POSITION_OUTCOMES.find((o) => o === searchParams.get("outcome"));
  const { data, error, isPending, isFetching } = useRequirementPipeline(req.id, stage, page, outcome);
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const everyone = data?.stages.reduce((sum, s) => sum + s.total, 0) ?? 0;
  const chip = (label: string, value: Stage | undefined, total: number) => {
    const active = stage === value;
    return (
      <button
        key={value ?? "all"}
        type="button"
        aria-pressed={active}
        disabled={total === 0 && !active}
        onClick={() => setParams({ stage: value ?? null, page: null })}
        className={cn(
          "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50",
          active ? "border-primary bg-primary-soft text-primary" : "bg-card hover:bg-muted",
        )}
      >
        {value && <span className={cn("size-1.5 rounded-full", STAGE_DOT[value])} />}
        {label} <span className="tabular text-muted-foreground">{total}</span>
      </button>
    );
  };

  // The position counts as a filter (T-2493): the same numbers as the list and the detail, each a bucket of candidates.
  const outcomeChip = (label: string, value: PositionOutcome | undefined, total: number | undefined) => {
    const active = outcome === value;
    return (
      <button
        key={value ?? "any"}
        type="button"
        aria-pressed={active}
        disabled={total === 0 && !active}
        onClick={() => setParams({ outcome: value ?? null, page: null })}
        className={cn(
          "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50",
          active ? "border-primary bg-primary-soft text-primary" : "bg-card hover:bg-muted",
        )}
      >
        {label}
        {total !== undefined && <span className="tabular text-muted-foreground">{total}</span>}
      </button>
    );
  };
  const outcomeLabel = outcome && POSITION_OUTCOME_LABEL[outcome].toLowerCase();

  return (
    <section aria-labelledby="pipeline-heading" className="grid gap-3">
      <h2 id="pipeline-heading" className="text-lg font-semibold tracking-tight">
        {countsOwnCandidates(me.role) ? OWN_CANDIDATES_LABEL : "Candidates"}
      </h2>
      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-14" />
          ))}
        </div>
      ) : (
        <>
          {/* An archived job counts no one by outcome; its candidates stay under their stage (T-2508). */}
          {req.counts && !archived && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by outcome">
              {outcomeChip("Any outcome", undefined, undefined)}
              {POSITION_OUTCOMES.map((o) => outcomeChip(POSITION_OUTCOME_LABEL[o], o, req.counts?.[o]))}
            </div>
          )}
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by stage">
            {chip("All", undefined, everyone)}
            {data.stages.map((s) => chip(stageLabel(s.stage), s.stage, s.total))}
          </div>
          {data.items.length === 0 ? (
            <EmptyState
              icon={Users}
              title={stage ? `No candidates at ${stageLabel(stage)}` : outcomeLabel ? `No ${outcomeLabel} candidates` : "No candidates yet"}
              hint={
                stage
                  ? "Choose another stage, or All."
                  : outcomeLabel
                    ? "Choose another outcome, or Any outcome."
                    : "Put a candidate forward for this requirement from the Candidates pipeline board. You see the candidates in your scope."
              }
              compact
            />
          ) : (
            <div className="rounded-xl border bg-card" aria-busy={isFetching}>
              <ul>
                {data.items.map((item, index) => (
                  <Fragment key={item.id}>
                    {/* The page is in stage order: a heading wherever the stage changes. */}
                    {data.items[index - 1]?.stage !== item.stage && <StageHeading stage={item.stage} total={data.stages.find((s) => s.stage === item.stage)?.total ?? 0} />}
                    <CandidateRow item={item} seesBilling={seesBilling} />
                  </Fragment>
                ))}
              </ul>
              <div className="border-t px-4 py-3">
                <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function StageHeading({ stage, total }: { stage: Stage; total: number }) {
  const stageLabel = useStageName();
  return (
    <li className="flex items-center gap-2 border-b bg-muted/50 px-4 py-2 first:rounded-t-xl" aria-label={`${stageLabel(stage)}, ${countText(total, "application")}`}>
      <span className={cn("size-2 rounded-full", STAGE_DOT[stage])} />
      <span className="text-overline uppercase">{stageLabel(stage)}</span>
      <span className="tabular text-xs text-muted-foreground">{total}</span>
    </li>
  );
}

function CandidateRow({ item, seesBilling }: { item: PipelineCandidate; seesBilling: boolean }) {
  const me = useCurrentUser();
  const facts: [string, React.ReactNode][] = [];
  if (item.interviews.length > 0) {
    facts.push([
      "Interviews",
      <ul key="interviews" className="grid gap-1">
        {item.interviews.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-1.5">
            <span className="tabular text-muted-foreground">Round {i.round}</span>
            <InterviewStatusBadge interview={i} />
            <span className="tabular text-muted-foreground">{formatInterviewWhen(i.scheduledAt, i.timeSet)}</span>
          </li>
        ))}
      </ul>,
    ]);
  }
  if (item.selectedAt) facts.push(["Selected", formatDateTime(item.selectedAt)]);
  if (item.joining) facts.push(["Joining", formatBusinessDate(item.joining.joiningDate)]);
  if (seesBilling && item.billing) {
    facts.push([
      "Invoice",
      <span key="invoice" className="tabular">
        {item.billing.number} · {formatPaise(item.billing.feePaise)}
      </span>,
    ]);
  }
  return (
    <li className="grid gap-2 border-b px-4 py-3 last:border-b-0 sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] sm:gap-4">
      <div className="min-w-0">
        <Link href={`/candidates/pipeline?candidate=${item.candidate.id}`} className="block rounded-sm font-medium break-words hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
          {item.candidate.name}
        </Link>
        <p className="text-xs text-muted-foreground">
          <span className="font-mono">{candidateCode(item.candidate.code)}</span>
          {item.candidate.currentCompany && ` · ${item.candidate.currentCompany}`}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
          <span>Owner: {item.owner.id === me.id ? `${item.owner.name} (you)` : item.owner.name}</span>
          <span>In stage: {formatAge(ageInDays(item.stageSince)).toLowerCase()}</span>
        </div>
      </div>
      {facts.length > 0 && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] content-start gap-x-4 gap-y-1 text-sm">
          {facts.map(([label, value]) => (
            <Fragment key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 break-words">{value}</dd>
            </Fragment>
          ))}
        </dl>
      )}
    </li>
  );
}
