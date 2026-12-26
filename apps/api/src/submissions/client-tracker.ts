import { CLIENT_CUSTOM_FIELDS_MAX } from '@fa/shared';
import { inAgency } from '../common/agency.js';
import { submissionScope } from '../common/data-scope.js';
import { indiaDayRange, toDbDate } from '../common/date-only.js';
import { STANDING_ROUND } from '../common/interview-outcome.js';
import {
  LIVE_SUBMISSION,
  submissionSearch,
} from '../common/live-submission.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { phoneSearchDigits } from '../candidates/phone.js';
import {
  CLIENT_CUSTOM_FIELD_ORDER,
  CLIENT_CUSTOM_FIELD_SELECT,
} from '../clients/client-custom-field-select.js';
import { Prisma } from '../generated/prisma/client.js';
import type {
  ClientTrackerExperience,
  ClientTrackerSort,
  ClientTrackerSortKey,
  ExportClientTrackerQuery,
} from './dto/client-tracker.query.js';

/** A candidate with a detail the client form needs still blank (T-2540, D-22533), as `missingClientFormDetails` says it. */
export const CLIENT_FORM_DETAIL_MISSING: Prisma.CandidateWhereInput = {
  OR: [
    { email: null },
    { education: null },
    { education: '' },
    { experienceMonths: null },
    { dateOfBirth: null },
  ],
};

/**
 * A submission whose client form is filled (T-2503, D-22503): it has stored answers (both writers store database null
 * when there are none), or a filled time without any: an interview was booked at a client that asks nothing (T-2519).
 * The time alone is not enough: rows filled before that column existed have none. The
 * candidate's own details must be there too (T-2540, D-22533). Holds no scope builder, so `OR` is safe.
 */
export const CLIENT_FORM_FILLED: Prisma.SubmissionWhereInput = {
  OR: [
    { clientFieldAnswers: { not: Prisma.DbNull } },
    { clientFormFilledAt: { not: null } },
  ],
  candidate: { NOT: CLIENT_FORM_DETAIL_MISSING },
};
export const CLIENT_FORM_NOT_FILLED: Prisma.SubmissionWhereInput = {
  OR: [
    {
      clientFieldAnswers: { equals: Prisma.DbNull },
      clientFormFilledAt: null,
    },
    { candidate: CLIENT_FORM_DETAIL_MISSING },
  ],
};

/**
 * The tracker's `q` (T-2503, T-2512): the shared submission search, the candidate's email or phone, the vendor's name or
 * the name of the person who aligned them. The tracker only.
 */
export function trackerSearch(q: string): Prisma.SubmissionWhereInput {
  const digits = phoneSearchDigits(q);
  const contains = { contains: q, mode: 'insensitive' } as const;
  return {
    OR: [
      submissionSearch(q),
      { candidate: { email: contains } },
      { candidate: { vendor: { name: contains } } },
      { owner: { name: contains } },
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
 * (`LIVE_SUBMISSION`), plus the filters. The list, its count and the export (T-2512) use the same `where`.
 */
export function clientTrackerWhere(
  caller: Pick<SessionUser, 'id' | 'role' | 'agencyId'>,
  query: ExportClientTrackerQuery,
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
  if (query.filledFrom || query.filledTo) {
    filters.push({
      clientFormFilledAt: {
        gte: query.filledFrom ? indiaDayRange(query.filledFrom).gte : undefined,
        lt: query.filledTo ? indiaDayRange(query.filledTo).lt : undefined,
      },
    });
  }
  if (query.dobFrom || query.dobTo) {
    filters.push({
      candidate: {
        dateOfBirth: {
          gte: query.dobFrom ? toDbDate(query.dobFrom) : undefined,
          lte: query.dobTo ? toDbDate(query.dobTo) : undefined,
        },
      },
    });
  }
  if (query.vendorId) filters.push({ candidate: { vendorId: query.vendorId } });
  if (query.q) filters.push(trackerSearch(query.q));
  return { AND: filters };
}

type OrderBy = Prisma.SubmissionOrderByWithRelationInput;

/**
 * The database order of each sortable column. An empty value sorts last both ways, except the vendor: Prisma has no
 * nulls order for a missing relation, so `-vendor` starts with the rows without one. The latest interview is the
 * `submission_latest_interviews` view (T-2512): Prisma cannot order by one row of a to-many relation.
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
  interview: (sort) => ({
    latestInterview: { scheduledAt: { sort, nulls: 'last' } },
  }),
};

/** The `orderBy` of a tracker sort: the column, then the id the same way, so equal values keep one order across pages. */
export function clientTrackerOrderBy(sort: ClientTrackerSort): OrderBy[] {
  const direction = sort.startsWith('-') ? 'desc' : 'asc';
  const key = sort.replace(/^-/, '') as ClientTrackerSortKey;
  return [ORDER_BY[key](direction), { id: direction }];
}

/**
 * The client's live form fields in form order: they name the tracker's answer columns. Ask only for a caller with rows
 * of the client in scope.
 */
export function trackerFields(
  db: Pick<Prisma.TransactionClient, 'clientCustomField'>,
  caller: Pick<SessionUser, 'agencyId'>,
  clientId: string,
) {
  return db.clientCustomField.findMany({
    where: { clientId, client: inAgency(caller), archivedAt: null },
    select: CLIENT_CUSTOM_FIELD_SELECT,
    orderBy: CLIENT_CUSTOM_FIELD_ORDER,
    take: CLIENT_CUSTOM_FIELDS_MAX,
  });
}
