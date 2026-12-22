import type { MaturityStatus } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { invoiceClientSql } from '../common/data-scope.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  BILLABLE_JOINING_SQL,
  billableFilter,
  type BillablePageQuery,
} from './billable-page.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

export type BillingDuePageQuery = Pick<
  BillablePageQuery,
  'clientId' | 'q' | 'skip' | 'take' | 'today'
> & {
  /** Only this status; none = both. The counts ignore it. */
  status?: MaturityStatus;
};

export type BillingDueCounts = Record<MaturityStatus, number>;

/**
 * Every placement still to bill (T-802, D-137): a joining of a live-stage Joined candidate (or one dropped outside the
 * replacement period, `BILLABLE_JOINING_SQL`, D-22470) whose
 * client is billed per joining and which is on no live invoice line, with its maturity day (joining
 * date + the joining's `billingDays`) and its status against today. The DUE rows are exactly the
 * per-joining rows of the billable list (`billableItems`): change the two together. The client scope
 * is `invoiceClientSql`, the SQL twin of `invoiceClientScope`.
 */
function dueItems(caller: Caller, query: BillingDuePageQuery): Prisma.Sql {
  const today = Prisma.sql`${query.today}::date`;
  return Prisma.sql`
    SELECT j."id",
      j."joiningDate" + j."billingDays" AS "matures",
      CASE WHEN j."joiningDate" + j."billingDays" <= ${today} THEN 'DUE' ELSE 'UPCOMING' END AS "status"
    FROM "joinings" j
    JOIN "submissions" s ON s."id" = j."submissionId"
    JOIN "requirements" r ON r."id" = s."requirementId"
    JOIN "clients" c ON c."id" = r."clientId"
    JOIN "candidates" ca ON ca."id" = s."candidateId"
    WHERE ${invoiceClientSql(caller)}
      AND ${BILLABLE_JOINING_SQL}
      AND c."feeModel" = 'PER_JOINING'
      AND NOT EXISTS (
        SELECT 1 FROM "invoice_lines" l
        WHERE l."archivedAt" IS NULL
          AND (l."joiningId" = j."id" OR l."submissionId" = s."id")
      )
      ${billableFilter(query)}`;
}

/**
 * One page of the billing due list, soonest maturity first then by id, with how many placements are
 * due and upcoming (over the same client and search filters, whatever the status filter). Run inside
 * one transaction.
 */
export async function billingDuePage(
  db: Prisma.TransactionClient,
  caller: Caller,
  query: BillingDuePageQuery,
): Promise<{ ids: string[]; total: number; counts: BillingDueCounts }> {
  const items = dueItems(caller, query);
  const grouped = await db.$queryRaw<{ status: MaturityStatus; n: number }[]>`
    SELECT i."status", COUNT(*)::int AS "n" FROM (${items}) i GROUP BY i."status"`;
  const counts: BillingDueCounts = { DUE: 0, UPCOMING: 0 };
  for (const row of grouped) counts[row.status] = row.n;
  const total = query.status
    ? counts[query.status]
    : counts.DUE + counts.UPCOMING;
  if (query.skip >= total) return { ids: [], total, counts };
  const only = query.status
    ? Prisma.sql`WHERE i."status" = ${query.status}`
    : Prisma.empty;
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT i."id" FROM (${items}) i ${only}
    ORDER BY i."matures", i."id"
    LIMIT ${query.take} OFFSET ${query.skip}`;
  return { ids: rows.map((row) => row.id), total, counts };
}

/** The most due placements the blocked count prices in one read; a wider filter gets no blocked count. */
export const BLOCKED_COUNT_CAP = 2_000;

/** The ids of every `DUE` placement of the filters, whatever the status filter; null over `BLOCKED_COUNT_CAP` (T-2508). */
export async function billingDueIds(
  db: Prisma.TransactionClient,
  caller: Caller,
  query: Pick<BillingDuePageQuery, 'today' | 'clientId' | 'q'>,
): Promise<string[] | null> {
  const items = dueItems(caller, { ...query, skip: 0, take: 0 });
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT i."id" FROM (${items}) i WHERE i."status" = 'DUE'
    ORDER BY i."id" LIMIT ${BLOCKED_COUNT_CAP + 1}`;
  return rows.length > BLOCKED_COUNT_CAP ? null : rows.map((row) => row.id);
}

/** How many placements are due, for the dashboard alert (T-779): the `DUE` count of `billingDuePage`. */
export async function billingDueTotal(
  db: Prisma.TransactionClient,
  caller: Caller,
  query: Pick<BillingDuePageQuery, 'today'>,
): Promise<number> {
  const items = dueItems(caller, { ...query, skip: 0, take: 0 });
  const [row] = await db.$queryRaw<{ total: number }[]>`
    SELECT COUNT(*)::int AS "total" FROM (${items}) i WHERE i."status" = 'DUE'`;
  return row?.total ?? 0;
}
