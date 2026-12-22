import { submissionScope } from '../common/data-scope.js';
import { indiaDayRange } from '../common/date-only.js';
import { STANDING_ROUND } from '../common/interview-outcome.js';
import {
  LIVE_SUBMISSION,
  submissionSearch,
} from '../common/live-submission.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { phoneSearchDigits } from '../candidates/phone.js';
import { Prisma } from '../generated/prisma/client.js';
import type {
  ClientTrackerExperience,
  ClientTrackerQuery,
  ClientTrackerSort,
  ClientTrackerSortKey,
} from './dto/client-tracker.query.js';

/**
 * A submission whose client form is filled (T-2503, D-22503): it has stored answers (both writers store database null
 * when there are none). Never read from `clientFormFilledAt`: rows filled before that column existed have no time.
 */
export const CLIENT_FORM_FILLED: Prisma.SubmissionWhereInput = {
  clientFieldAnswers: { not: Prisma.DbNull },
};
export const CLIENT_FORM_NOT_FILLED: Prisma.SubmissionWhereInput = {
  clientFieldAnswers: { equals: Prisma.DbNull },
};

/** The tracker's `q` (T-2503): the shared submission search, or the candidate's email or phone. The tracker only. */
export function trackerSearch(q: string): Prisma.SubmissionWhereInput {
  const digits = phoneSearchDigits(q);
  return {
    OR: [
      submissionSearch(q),
      { candidate: { email: { contains: q, mode: 'insensitive' } } },
      ...(digits ? [{ candidate: { phone: { contains: digits } } }] : []),
    ],
  };
}

/** 0 months is a fresher, more is experienced; a candidate with no recorded experience is neither. */
const EXPERIENCE_WHERE: Record<
  ClientTrackerExperience,
  Prisma.SubmissionWhereInput
> = {
  FRESHER: { candidate: { experienceMonths: 0 } },
  EXPERIENCED: { candidate: { experienceMonths: { gt: 0 } } },
};

/**
 * The rows whose latest interview (the one the row shows: not cancelled) falls on the India days `from` to `to`, both
 * included: some round inside the range and none after its end. An open end does not limit.
 */
function latestInterviewIn(
  from: string | undefined,
  to: string | undefined,
): Prisma.SubmissionWhereInput {
  const start = from ? indiaDayRange(from).gte : undefined;
  const end = to ? indiaDayRange(to).lt : undefined;
  return {
    interviews: {
      some: { ...STANDING_ROUND, scheduledAt: { gte: start, lt: end } },
      ...(end
        ? { none: { ...STANDING_ROUND, scheduledAt: { gte: end } } }
        : {}),
    },
  };
}

/**
 * The `where` of `GET /submissions/client-tracker` (T-2465, T-2492, T-2503): the caller's `submissionScope`, live
 * (`LIVE_SUBMISSION`), plus the filters. The list and its count use the same `where`.
 */
export function clientTrackerWhere(
  caller: Pick<SessionUser, 'id' | 'role' | 'agencyId'>,
  query: ClientTrackerQuery,
): Prisma.SubmissionWhereInput {
  const filters: Prisma.SubmissionWhereInput[] = [
    submissionScope(caller),
    LIVE_SUBMISSION,
  ];
  if (query.clientId)
    filters.push({ requirement: { clientId: query.clientId } });
  if (query.requirementId) filters.push({ requirementId: query.requirementId });
  if (query.ownerId) filters.push({ ownerId: query.ownerId });
  if (query.qualification) {
    filters.push({
      candidate: {
        education: { contains: query.qualification, mode: 'insensitive' },
      },
    });
  }
  if (query.experience) filters.push(EXPERIENCE_WHERE[query.experience]);
  if (query.interviewFrom || query.interviewTo)
    filters.push(latestInterviewIn(query.interviewFrom, query.interviewTo));
  if (query.form) {
    filters.push(
      query.form === 'FILLED' ? CLIENT_FORM_FILLED : CLIENT_FORM_NOT_FILLED,
    );
  }
  if (query.q) filters.push(trackerSearch(query.q));
  return { AND: filters };
}

type OrderBy = Prisma.SubmissionOrderByWithRelationInput;

/**
 * The database order of each sortable column. An empty value sorts last both ways, except the vendor: Prisma has no
 * nulls order for a missing relation, so `-vendor` starts with the rows without one. The latest interview is not
 * sortable: Prisma cannot order by one row of a to-many relation.
 */
const ORDER_BY: Record<
  ClientTrackerSortKey,
  (sort: Prisma.SortOrder) => OrderBy
> = {
  createdAt: (sort) => ({ createdAt: sort }),
  clientFormFilledAt: (sort) => ({
    clientFormFilledAt: { sort, nulls: 'last' },
  }),
  name: (sort) => ({ candidate: { name: sort } }),
  phone: (sort) => ({ candidate: { phone: sort } }),
  email: (sort) => ({ candidate: { email: { sort, nulls: 'last' } } }),
  qualification: (sort) => ({
    candidate: { education: { sort, nulls: 'last' } },
  }),
  experience: (sort) => ({
    candidate: { experienceMonths: { sort, nulls: 'last' } },
  }),
  dateOfBirth: (sort) => ({
    candidate: { dateOfBirth: { sort, nulls: 'last' } },
  }),
  position: (sort) => ({ requirement: { title: sort } }),
  client: (sort) => ({ requirement: { client: { name: sort } } }),
  owner: (sort) => ({ owner: { name: sort } }),
  vendor: (sort) => ({ candidate: { vendor: { name: sort } } }),
  stage: (sort) => ({ stage: sort }),
  outcome: (sort) => ({ postInterviewStatus: { sort, nulls: 'last' } }),
};

/** The `orderBy` of a tracker sort: the column, then the id the same way, so equal values keep one order across pages. */
export function clientTrackerOrderBy(sort: ClientTrackerSort): OrderBy[] {
  const direction = sort.startsWith('-') ? 'desc' : 'asc';
  const key = sort.replace(/^-/, '') as ClientTrackerSortKey;
  return [ORDER_BY[key](direction), { id: direction }];
}
