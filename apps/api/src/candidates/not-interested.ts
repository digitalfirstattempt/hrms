import { BadRequestException } from '@nestjs/common';
import { REPROCESS_DROP_STATUSES, type ReprocessDropStatus } from '@fa/shared';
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
 * (`REPROCESS_DROP_STATUSES`, T-2357).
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
 * (`notInterestedCallIds`); the caller's candidate scope is applied by the list itself.
 */
export function notInterestedWhere(
  caller: Caller,
  callIds: string[],
): Prisma.CandidateWhereInput {
  const terms: Prisma.CandidateWhereInput[] = [
    { submissions: { some: droppedSubmissionWhere(caller) } },
  ];
  if (callIds.length > 0) terms.unshift({ id: { in: callIds } });
  return { OR: terms };
}

/**
 * Ids of the agency's unarchived candidates whose newest call outcome is Not interested. Prisma can't pick the newest
 * contact per candidate in a filter, so this is one SQL query (agency-bound); 400 past `NOT_INTERESTED_CALL_MAX`.
 */
export async function notInterestedCallIds(
  prisma: Pick<PrismaService, '$queryRaw'>,
  agencyId: string,
): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ candidateId: string }[]>`
    SELECT t."candidateId" FROM (
      SELECT DISTINCT ON (cc."candidateId") cc."candidateId", cc."outcome"
      FROM "candidate_contacts" cc
      JOIN "candidates" c ON c."id" = cc."candidateId"
      WHERE c."agencyId" = ${agencyId} AND c."archivedAt" IS NULL
      ORDER BY cc."candidateId", cc."createdAt" DESC, cc."id" DESC
    ) t
    WHERE t."outcome" = 'NOT_INTERESTED'
    LIMIT ${NOT_INTERESTED_CALL_MAX + 1}`;
  if (rows.length > NOT_INTERESTED_CALL_MAX) {
    throw new BadRequestException(TOO_MANY_NOT_INTERESTED);
  }
  return rows.map((r) => r.candidateId);
}

/**
 * The first India day a dropped candidate can be put forward on the same job again: the drop's instant plus
 * `SAME_JOB_BLOCK_DAYS` (D-1727), as `YYYY-MM-DD` in India. The API's block ends at that instant, within that day.
 */
export function reprocessFrom(droppedAt: Date): string {
  return indiaDay(new Date(droppedAt.getTime() + SAME_JOB_BLOCK_DAYS * DAY_MS));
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
 */
export function newestDrop(
  call: CallRow | undefined,
  drops: DropRow[],
): CandidateDropResponse | null {
  let best: CandidateDropResponse | null = null;
  let bestAt = -Infinity;
  for (const d of drops) {
    const status = dropStatus(d.status);
    if (!status) continue;
    const at = (d.stageChanges[0]?.createdAt ?? d.updatedAt).getTime();
    if (at <= bestAt) continue;
    bestAt = at;
    best = {
      source: 'SUBMISSION',
      status,
      detail: d.rejectionReason?.label ?? null,
      droppedAt: new Date(at).toISOString(),
      reprocessFrom: reprocessFrom(new Date(at)),
      job: {
        id: d.requirement.id,
        code: d.requirement.code,
        title: d.requirement.title,
        clientName: d.requirement.client.name,
      },
    };
  }
  if (
    call &&
    call.outcome === 'NOT_INTERESTED' &&
    call.createdAt.getTime() > bestAt
  ) {
    best = {
      source: 'CALL',
      status: 'NOT_INTERESTED',
      detail: call.note,
      droppedAt: call.createdAt.toISOString(),
      reprocessFrom: reprocessFrom(call.createdAt),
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
