import {
  CONTACT_RETRY_OUTCOMES,
  REENGAGE_COOLDOWN_DAYS,
  REENGAGE_DEFAULT_IDLE_DAYS,
  REENGAGE_MAX_RETRIES,
} from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { reengagementCandidateScope } from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { candidateSearch } from './candidates.service.js';
import type { ListReengagementQuery } from './dto/list-reengagement.query.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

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

/**
 * The contacts that take a candidate off the re-engagement list (D-185): a do-not-contact not reversed, or an answer
 * inside the cool-down. A run of retry outcomes is capped by `cappedCandidateIds`. The list's `ready` filter and its
 * `canContact` flag read these. The write (`blockReason`) reads the same two rules, and lets two contacts through that
 * the list does not suggest (T-2520): a new answer from whoever logged the last one, and an answer after the cap.
 */
export function contactBlock(now: Date): Prisma.CandidateContactWhereInput {
  return { OR: [ACTIVE_DO_NOT_CONTACT, coolingDown(now)] };
}

type Db = Pick<PrismaService, 'candidateContact'>;

/**
 * Candidates with `REENGAGE_MAX_RETRIES` retry-outcome contacts (no response, call back later)
 * inside the cool-down window: one more such try is refused. `among` narrows to some candidates.
 */
export async function cappedCandidateIds(
  db: Db,
  now: Date,
  among?: string[],
): Promise<string[]> {
  const rows = await db.candidateContact.groupBy({
    by: ['candidateId'],
    where: {
      ...(among ? { candidateId: { in: among } } : {}),
      outcome: { in: [...CONTACT_RETRY_OUTCOMES] },
      createdAt: { gte: daysAgo(now, REENGAGE_COOLDOWN_DAYS) },
    },
    _count: { _all: true },
    having: { candidateId: { _count: { gte: REENGAGE_MAX_RETRIES } } },
  });
  return rows.map((r) => r.candidateId);
}

/**
 * Who the re-engagement list shows (D-184): live candidates in the caller's reach (`reengagementCandidateScope`) that no partner
 * agency owns, with no live submission still in the pipeline (every live one is Dropped, or there is
 * none), nobody marked do not contact, and nothing happened for `idleDays` (the candidate was added, and
 * none of their live submissions changed, that long ago). `contact` narrows by the contact log.
 */
export function reengagementWhere(
  caller: Caller,
  query: ListReengagementQuery,
  now: Date,
  capped: string[] = [],
): Prisma.CandidateWhereInput {
  const filters: Prisma.CandidateWhereInput[] = [
    reengagementCandidateScope(caller),
    { archivedAt: null, vendorId: null },
    {
      submissions: {
        none: { AND: [LIVE_SUBMISSION, { stage: { not: 'DROPPED' } }] },
      },
    },
    { contacts: { none: ACTIVE_DO_NOT_CONTACT } },
  ];

  const idleDays = query.idleDays ?? REENGAGE_DEFAULT_IDLE_DAYS;
  if (idleDays > 0) {
    const cutoff = daysAgo(now, idleDays);
    filters.push(
      { createdAt: { lte: cutoff } },
      {
        submissions: {
          none: { AND: [LIVE_SUBMISSION, { updatedAt: { gt: cutoff } }] },
        },
      },
    );
  }

  const contact = query.contact ?? 'ready';
  if (contact === 'ready') {
    filters.push({ contacts: { none: contactBlock(now) } });
    if (capped.length) filters.push({ id: { notIn: capped } });
  } else if (contact === 'never') {
    filters.push({ contacts: { none: {} } });
  } else {
    filters.push({
      contacts: {
        some: { createdAt: { gte: daysAgo(now, REENGAGE_COOLDOWN_DAYS) } },
      },
    });
  }

  if (query.q) {
    filters.push({
      OR: [
        candidateSearch(query.q),
        {
          submissions: {
            some: {
              requirement: {
                title: { contains: query.q, mode: 'insensitive' },
              },
            },
          },
        },
      ],
    });
  }
  if (query.location) {
    filters.push({
      currentLocation: { contains: query.location, mode: 'insensitive' },
    });
  }
  if (query.minExperienceMonths !== undefined) {
    filters.push({ experienceMonths: { gte: query.minExperienceMonths } });
  }
  if (query.maxExperienceMonths !== undefined) {
    filters.push({ experienceMonths: { lte: query.maxExperienceMonths } });
  }
  if (query.maxNoticePeriodDays !== undefined) {
    filters.push({ noticePeriodDays: { lte: query.maxNoticePeriodDays } });
  }
  return { AND: filters };
}
