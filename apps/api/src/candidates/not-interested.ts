import { BadRequestException } from '@nestjs/common';
import {
  CONTACT_OUTCOME_LABEL,
  REENGAGE_COOLDOWN_DAYS,
  REPROCESS_DROP_STATUSES,
  type ContactOutcome,
  type ReprocessDropStatus,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { indiaDay } from '../common/date-only.js';
import { submissionScope } from '../common/data-scope.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SAME_JOB_BLOCK_DAYS } from '../submissions/submissions.service.js';
import type { CandidateDropResponse } from './dto/candidate.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/*
 * The Not interested view of Candidates (T-2358, D-22358). A candidate is in it when their newest call outcome is
 * Not interested, or when a submission the caller can see was dropped as Not interested, Rejected or No show
 * (`REPROCESS_DROP_STATUSES`, T-2357). A candidate back in a pipeline since that drop is left out (T-2358a, D-22358a):
 * one with a live submission (not dropped, not archived, Joined included) changed after their newest drop or call.
 */

/** At most this many candidates whose newest call was Not interested are matched at once (one agency); more is a 400. */
export const NOT_INTERESTED_CALL_MAX = 10_000;

export const TOO_MANY_NOT_INTERESTED = `Too many candidates match the Not interested view (more than ${NOT_INTERESTED_CALL_MAX}). Search for a name, then try again.`;

const DAY_MS = 24 * 60 * 60 * 1000;

/** A dropped submission that puts its candidate in the view: in the caller's scope, not archived, on a live job. */
export function droppedSubmissionWhere(
  caller: Caller,
): Prisma.SubmissionWhereInput {
  return {
    AND: [
      submissionScope(caller),
      { archivedAt: null, requirement: { archivedAt: null } },
      { stage: 'DROPPED', status: { in: [...REPROCESS_DROP_STATUSES] } },
    ],
  };
}

/**
 * The candidate filter of the view. `callIds` are the candidates whose newest call was Not interested
 * (`notInterestedCalls`); `hiddenIds` are those back in a pipeline since (`backInPipelineIds`). The caller's candidate
 * scope is applied by the list itself.
 */
export function notInterestedWhere(
  caller: Caller,
  callIds: string[],
  hiddenIds: string[],
): Prisma.CandidateWhereInput {
  const terms: Prisma.CandidateWhereInput[] = [
    { submissions: { some: droppedSubmissionWhere(caller) } },
  ];
  if (callIds.length > 0) terms.unshift({ id: { in: callIds } });
  if (hiddenIds.length === 0) return { OR: terms };
  return { AND: [{ OR: terms }, { id: { notIn: hiddenIds } }] };
}

/** A candidate's newest call, when it was Not interested. */
export type NotInterestedCall = { candidateId: string; createdAt: Date };

/**
 * The agency's unarchived candidates whose newest call outcome is Not interested, with that call's time. Prisma can't pick the newest
 * contact per candidate in a filter, so this is one SQL query (agency-bound); 400 past `NOT_INTERESTED_CALL_MAX`.
 */
export async function notInterestedCalls(
  prisma: Pick<PrismaService, '$queryRaw'>,
  agencyId: string,
): Promise<NotInterestedCall[]> {
  return latestOutcomeCalls(
    prisma,
    agencyId,
    'NOT_INTERESTED',
    TOO_MANY_NOT_INTERESTED,
  );
}

/** The sentence when more than `NOT_INTERESTED_CALL_MAX` candidates have this newest outcome (T-2458). */
export function tooManyLastOutcome(outcome: ContactOutcome): string {
  return `Too many candidates have ${CONTACT_OUTCOME_LABEL[outcome]} as their last outcome (more than ${NOT_INTERESTED_CALL_MAX}). Search for a name or add a filter, then try again.`;
}

/**
 * The agency's unarchived candidates whose newest contact has this outcome, with that contact's time (T-2458, D-22458;
 * the Not interested view and the list's last outcome filter). One agency-bound SQL query, at most
 * `NOT_INTERESTED_CALL_MAX` rows; more is a 400 with `tooMany`. The caller's candidate scope is applied by the list.
 */
export async function latestOutcomeCalls(
  prisma: Pick<PrismaService, '$queryRaw'>,
  agencyId: string,
  outcome: ContactOutcome,
  tooMany: string = tooManyLastOutcome(outcome),
): Promise<NotInterestedCall[]> {
  const rows = await prisma.$queryRaw<NotInterestedCall[]>`
    SELECT t."candidateId", t."createdAt" FROM (
      SELECT DISTINCT ON (cc."candidateId") cc."candidateId", cc."outcome", cc."createdAt"
      FROM "candidate_contacts" cc
      JOIN "candidates" c ON c."id" = cc."candidateId"
      WHERE c."agencyId" = ${agencyId} AND c."archivedAt" IS NULL
      ORDER BY cc."candidateId", cc."createdAt" DESC, cc."id" DESC
    ) t
    WHERE t."outcome"::text = ${outcome}
    LIMIT ${NOT_INTERESTED_CALL_MAX + 1}`;
  if (rows.length > NOT_INTERESTED_CALL_MAX) {
    throw new BadRequestException(tooMany);
  }
  return rows;
}

/** A submission still in a pipeline (any stage but Dropped, Joined included) and not archived. */
export const ACTIVE_SUBMISSION: Prisma.SubmissionWhereInput = {
  archivedAt: null,
  stage: { not: 'DROPPED' },
};

/**
 * True when a candidate's active submission changed (`activeAt`: created or moved, its `updatedAt`) after their newest
 * qualifying drop or Not interested call. With neither it is true: nothing keeps them in the view.
 */
export function backInPipeline(
  activeAt: Date,
  callAt: Date | undefined,
  dropAt: Date | null | undefined,
): boolean {
  const since = Math.max(
    callAt?.getTime() ?? -Infinity,
    dropAt?.getTime() ?? -Infinity,
  );
  return activeAt.getTime() > since;
}

/**
 * Ids of the view's candidates back in a pipeline since their drop (T-2358a, D-22358a): an `ACTIVE_SUBMISSION` in the
 * caller's `submissionScope` whose newest `updatedAt` is later than both the Not interested call and the newest
 * qualifying dropped submission (its `updatedAt`, so both sides use the same clock). Prisma can't compare rows in a
 * filter, so this is two grouped reads, bounded by `NOT_INTERESTED_CALL_MAX` (more is a 400).
 */
export async function backInPipelineIds(
  prisma: Pick<PrismaService, 'submission'>,
  caller: Caller,
  calls: NotInterestedCall[],
): Promise<string[]> {
  const active = await prisma.submission.groupBy({
    by: ['candidateId'],
    where: {
      AND: [
        submissionScope(caller),
        ACTIVE_SUBMISSION,
        {
          candidate: notInterestedWhere(
            caller,
            calls.map((c) => c.candidateId),
            [],
          ),
        },
      ],
    },
    _max: { updatedAt: true },
    orderBy: { candidateId: 'asc' },
    take: NOT_INTERESTED_CALL_MAX + 1,
  });
  if (active.length > NOT_INTERESTED_CALL_MAX) {
    throw new BadRequestException(TOO_MANY_NOT_INTERESTED);
  }
  if (active.length === 0) return [];
  const ids = active.map((a) => a.candidateId);
  const drops = await prisma.submission.groupBy({
    by: ['candidateId'],
    where: {
      AND: [{ candidateId: { in: ids } }, droppedSubmissionWhere(caller)],
    },
    _max: { updatedAt: true },
    orderBy: { candidateId: 'asc' },
    take: ids.length,
  });
  const callAt = new Map(calls.map((c) => [c.candidateId, c.createdAt]));
  const dropAt = new Map(drops.map((d) => [d.candidateId, d._max.updatedAt]));
  return active
    .filter(
      (a) =>
        a._max.updatedAt !== null &&
        backInPipeline(
          a._max.updatedAt,
          callAt.get(a.candidateId),
          dropAt.get(a.candidateId),
        ),
    )
    .map((a) => a.candidateId);
}

/**
 * The first India day a dropped candidate can be processed again: the drop's instant plus `days`, as `YYYY-MM-DD` in
 * India. The API's block ends at that instant, within that day. A dropped submission waits `SAME_JOB_BLOCK_DAYS` for
 * the same job (D-1727, the default); a Not interested call waits `REENGAGE_COOLDOWN_DAYS`, the contact cool-down
 * that refuses the next contact with a 409 (D-185, T-2409), so the date shown and the rule agree.
 */
export function reprocessFrom(
  droppedAt: Date,
  days: number = SAME_JOB_BLOCK_DAYS,
): string {
  return indiaDay(new Date(droppedAt.getTime() + days * DAY_MS));
}

/** `status` when it is one of `REPROCESS_DROP_STATUSES`, else null. */
function dropStatus(status: string | null): ReprocessDropStatus | null {
  return REPROCESS_DROP_STATUSES.find((s) => s === status) ?? null;
}

/** The newest call of a candidate, as read for the view. */
export type CallRow = {
  candidateId: string;
  outcome: string;
  note: string | null;
  createdAt: Date;
};

/** A dropped submission of a candidate, as read for the view. */
export type DropRow = {
  candidateId: string;
  status: string | null;
  updatedAt: Date;
  rejectionReason: { label: string } | null;
  requirement: {
    id: string;
    code: number;
    title: string;
    client: { name: string };
  };
  stageChanges: { createdAt: Date }[];
};

/**
 * The newest drop of one candidate: the newest dropped submission (by the stage-log row that dropped it, else its
 * `updatedAt`, like `sameJobBlock`) or the newest call if that was Not interested, whichever is later. Null when neither.
 *
 * When the newest call was Not interested, re-processing needs a new Interested contact (the add gate,
 * `assertInterestedContact`) and `contactBlock` refuses one until the call plus `REENGAGE_COOLDOWN_DAYS` (T-2405). So
 * `contactBlockedUntil` is that day, and `reprocessFrom` is never earlier, even when a newer dropped submission is the
 * source. Otherwise `contactBlockedUntil` is null.
 */
export function newestDrop(
  call: CallRow | undefined,
  drops: DropRow[],
): CandidateDropResponse | null {
  const contactBlockedUntil =
    call?.outcome === 'NOT_INTERESTED'
      ? reprocessFrom(call.createdAt, REENGAGE_COOLDOWN_DAYS)
      : null;
  let best: CandidateDropResponse | null = null;
  let bestAt = -Infinity;
  for (const d of drops) {
    const status = dropStatus(d.status);
    if (!status) continue;
    const at = (d.stageChanges[0]?.createdAt ?? d.updatedAt).getTime();
    if (at <= bestAt) continue;
    bestAt = at;
    const sameJob = reprocessFrom(new Date(at));
    best = {
      source: 'SUBMISSION',
      status,
      detail: d.rejectionReason?.label ?? null,
      droppedAt: new Date(at).toISOString(),
      reprocessFrom:
        contactBlockedUntil && contactBlockedUntil > sameJob
          ? contactBlockedUntil
          : sameJob,
      contactBlockedUntil,
      job: {
        id: d.requirement.id,
        code: d.requirement.code,
        title: d.requirement.title,
        clientName: d.requirement.client.name,
      },
    };
  }
  if (call && contactBlockedUntil && call.createdAt.getTime() > bestAt) {
    best = {
      source: 'CALL',
      status: 'NOT_INTERESTED',
      detail: call.note,
      droppedAt: call.createdAt.toISOString(),
      reprocessFrom: contactBlockedUntil,
      contactBlockedUntil,
      job: null,
    };
  }
  return best;
}

/** At most this many dropped submissions are read per candidate on a page (newest change first). */
const DROPS_PER_CANDIDATE = 20;

/** The newest drop of each candidate on one page (bounded by the page size), keyed by candidate id. */
export async function dropsFor(
  prisma: Pick<PrismaService, 'candidateContact' | 'submission'>,
  caller: Caller,
  candidateIds: string[],
): Promise<Map<string, CandidateDropResponse>> {
  const out = new Map<string, CandidateDropResponse>();
  if (candidateIds.length === 0) return out;
  const [calls, drops] = await Promise.all([
    prisma.candidateContact.findMany({
      where: { candidateId: { in: candidateIds } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      distinct: ['candidateId'],
      select: { candidateId: true, outcome: true, note: true, createdAt: true },
    }),
    prisma.submission.findMany({
      where: {
        AND: [
          { candidateId: { in: candidateIds } },
          droppedSubmissionWhere(caller),
        ],
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take: candidateIds.length * DROPS_PER_CANDIDATE,
      select: {
        candidateId: true,
        status: true,
        updatedAt: true,
        rejectionReason: { select: { label: true } },
        requirement: {
          select: {
            id: true,
            code: true,
            title: true,
            client: { select: { name: true } },
          },
        },
        stageChanges: {
          where: { toStage: 'DROPPED' },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { createdAt: true },
        },
      },
    }),
  ]);
  const callBy = new Map(calls.map((c) => [c.candidateId, c]));
  for (const id of candidateIds) {
    const drop = newestDrop(
      callBy.get(id),
      drops.filter((d) => d.candidateId === id),
    );
    if (drop) out.set(id, drop);
  }
  return out;
}
