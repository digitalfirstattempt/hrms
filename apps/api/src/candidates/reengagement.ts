import {
  CONTACT_RETRY_OUTCOMES,
  REENGAGE_COOLDOWN_DAYS,
  REENGAGE_DEFAULT_IDLE_DAYS,
} from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { candidateScope } from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { candidateSearch } from './candidates.service.js';
import type { ListReengagementQuery } from './dto/list-reengagement.query.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId'>;

const DAY_MS = 86_400_000;

/** The moment `days` days before `now`. */
export function daysAgo(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS);
}

/**
 * The contacts that stop a new one (D-185): any do-not-contact, or a contact inside the cool-down
 * whose outcome does not invite a retry. The list's `ready` filter, its `canContact` flag and the
 * write's 409 all read this one predicate, so they never disagree.
 */
export function contactBlock(now: Date): Prisma.CandidateContactWhereInput {
  return {
    OR: [
      { outcome: 'DO_NOT_CONTACT' },
      {
        createdAt: { gte: daysAgo(now, REENGAGE_COOLDOWN_DAYS) },
        outcome: { notIn: [...CONTACT_RETRY_OUTCOMES] },
      },
    ],
  };
}

/**
 * Who the re-engagement list shows (D-184): live candidates in the caller's scope that no partner
 * agency owns, with no live submission still in the pipeline (every live one is Dropped, or there is
 * none), nobody marked do not contact, and nothing happened for `idleDays` (the candidate was added, and
 * none of their submissions changed, that long ago). `contact` narrows by the contact log.
 */
export function reengagementWhere(
  caller: Caller,
  query: ListReengagementQuery,
  now: Date,
): Prisma.CandidateWhereInput {
  const filters: Prisma.CandidateWhereInput[] = [
    candidateScope(caller),
    { archivedAt: null, vendorId: null },
    {
      submissions: {
        none: { AND: [LIVE_SUBMISSION, { stage: { not: 'DROPPED' } }] },
      },
    },
    { contacts: { none: { outcome: 'DO_NOT_CONTACT' } } },
  ];

  const idleDays = query.idleDays ?? REENGAGE_DEFAULT_IDLE_DAYS;
  if (idleDays > 0) {
    const cutoff = daysAgo(now, idleDays);
    filters.push(
      { createdAt: { lte: cutoff } },
      { submissions: { none: { updatedAt: { gt: cutoff } } } },
    );
  }

  const contact = query.contact ?? 'ready';
  if (contact === 'ready') {
    filters.push({ contacts: { none: contactBlock(now) } });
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
