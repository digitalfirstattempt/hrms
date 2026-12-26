import {
  CONTACT_RETRY_OUTCOMES,
  PIPELINE_GATE_OUTCOME,
  REENGAGE_COOLDOWN_DAYS,
  type ContactOutcome,
} from '@fa/shared';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/**
 * What stops a new contact with a candidate, as Prisma filters. `blockReason` (one candidate, with the sentence), the
 * re-engagement list and `contactBlockedIds` (a page of Candidates) all read these, so they cannot disagree. A file of its
 * own so `candidates.service.ts` can use it without an import cycle.
 */

const DAY_MS = 86_400_000;

/** The moment `days` days before `now`. */
export function daysAgo(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS);
}

/** A do-not-contact row the Owner has not reversed. */
export const ACTIVE_DO_NOT_CONTACT = {
  outcome: 'DO_NOT_CONTACT',
  reversal: null,
} as const satisfies Prisma.CandidateContactWhereInput;

/** An answer inside the cool-down: an outcome that does not invite a retry (interested, not interested). */
export function coolingDown(now: Date) {
  return {
    createdAt: { gte: daysAgo(now, REENGAGE_COOLDOWN_DAYS) },
    outcome: { notIn: [...CONTACT_RETRY_OUTCOMES, 'DO_NOT_CONTACT'] },
  } satisfies Prisma.CandidateContactWhereInput;
}

/** A live submission outside Dropped: the candidate is on a job now. Joined counts. */
export const LIVE_PIPELINE: Prisma.SubmissionWhereInput = {
  AND: [LIVE_SUBMISSION, { stage: { not: 'DROPPED' } }],
};

/**
 * Whether a live pipeline stops a new contact (T-2548, D-22548): only once the newest contact is Interested. A lead
 * assigned to a job, or an import with a job, puts a candidate there with no call logged, and those calls are still open.
 */
export function pipelineStopsContact(last: ContactOutcome | null): boolean {
  return last === PIPELINE_GATE_OUTCOME;
}

/**
 * Which candidates of one page `blockReason` would refuse this caller whatever the outcome is (T-2548), so the row hides
 * its call actions: on a live job with Interested as the newest contact, do not contact, or an answer someone else logged
 * inside the cool-down. `last` holds each candidate's newest outcome. Archived and partner candidates are left to the
 * caller, who has those columns. Three reads at most, bounded by the page's ids.
 */
export async function contactBlockedIds(
  db: Pick<PrismaService, 'candidateContact' | 'submission'>,
  callerId: string,
  candidateIds: string[],
  last: ReadonlyMap<string, { outcome: ContactOutcome }>,
  now: Date,
): Promise<Set<string>> {
  // No contact at all: nothing below can match.
  const contacted = candidateIds.filter((id) => last.has(id));
  if (contacted.length === 0) return new Set();
  const settled = contacted.filter((id) =>
    pipelineStopsContact(last.get(id)?.outcome ?? null),
  );
  const [onJob, doNotContact, answered] = await Promise.all([
    settled.length === 0
      ? []
      : db.submission.findMany({
          where: { candidateId: { in: settled }, ...LIVE_PIPELINE },
          distinct: ['candidateId'],
          select: { candidateId: true },
        }),
    db.candidateContact.findMany({
      where: { candidateId: { in: contacted }, ...ACTIVE_DO_NOT_CONTACT },
      distinct: ['candidateId'],
      select: { candidateId: true },
    }),
    db.candidateContact.findMany({
      where: { candidateId: { in: contacted }, ...coolingDown(now) },
      orderBy: { createdAt: 'desc' },
      distinct: ['candidateId'],
      select: { candidateId: true, contactedById: true },
    }),
  ]);
  return new Set(
    [
      ...onJob,
      ...doNotContact,
      ...answered.filter((a) => a.contactedById !== callerId),
    ].map((row) => row.candidateId),
  );
}
