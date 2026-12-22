import type { SessionUser } from '../auth/dto/session-user.response.js';
import { invoiceClientSql } from '../common/data-scope.js';
import { Prisma } from '../generated/prisma/client.js';
import { DROP_DAY_OUTSIDE_NOTE } from '../incentives/incentive-sync.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

/** One item of the billable list: a joining (client billed per joining) or a submission (per selection). */
export type BillableRef = { kind: 'JOINING' | 'SELECTION'; id: string };

export type BillablePageQuery = {
  clientId?: string;
  q?: string;
  skip: number;
  take: number;
  /** Today's India day, `YYYY-MM-DD`. */
  today: string;
};

/** An ILIKE pattern that finds `q` anywhere, with `\`, `%` and `_` matching themselves. */
export function containsPattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/**
 * The client and search filters of the billable list and the billing due list (T-802), over the
 * aliases `c` (client), `r` (requirement) and `ca` (candidate) that both queries use.
 */
export function billableFilter(
  query: Pick<BillablePageQuery, 'clientId' | 'q'>,
): Prisma.Sql {
  const filters: Prisma.Sql[] = [];
  if (query.clientId) filters.push(Prisma.sql`AND c."id" = ${query.clientId}`);
  if (query.q) {
    const like = containsPattern(query.q);
    filters.push(
      Prisma.sql`AND (ca."name" ILIKE ${like} OR r."title" ILIKE ${like} OR c."name" ILIKE ${like})`,
    );
  }
  return filters.length ? Prisma.join(filters, ' ') : Prisma.empty;
}

/** The candidate of the submission `s` did join: the SQL twin of `EVER_JOINED_SUBMISSION` (T-2508, D-22508a). */
export const EVER_JOINED_SQL = Prisma.sql`EXISTS (
          SELECT 1 FROM "submission_stage_changes" joined
          WHERE joined."submissionId" = s."id" AND joined."toStage" = 'JOINED'
        )`;

/**
 * A joining whose candidate has joined, as SQL over the aliases `j` (joining), `s` (submission), `r` (requirement) and
 * `ca` (candidate): a live submission at Joined, or one dropped outside the replacement period (D-22470): the SQL twin of
 * `DROPPED_OUTSIDE_PERIOD_JOINING` (live submission at Dropped, `droppedOn` set, a move to Joined in the log, no replacement case). Its fee is owed
 * because the window passed; a drop inside the period opens a case and stays unbillable. Change both together.
 */
export const BILLABLE_JOINING_SQL = Prisma.sql`s."archivedAt" IS NULL
      AND (s."stage" = 'JOINED' OR (
        s."stage" = 'DROPPED' AND j."droppedOn" IS NOT NULL
        AND ${EVER_JOINED_SQL}
        AND ca."archivedAt" IS NULL AND r."archivedAt" IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM "replacement_cases" rc WHERE rc."originalJoiningId" = j."id"
            AND NOT (rc."status" = 'CANCELLED' AND rc."note" IS NOT DISTINCT FROM ${DROP_DAY_OUTSIDE_NOTE})
        )
      ))`;

/**
 * Every billable item (D-038, D-052) as one SQL union, so a page can be ordered by date across
 * both fee models (T-519, D-070): Prisma cannot order joinings and submissions together, nor a
 * submission by its latest move to Selected in the stage log. Each item's day is the joining date
 * or the India day of that latest move; oldest first, then by id, so pages never overlap or skip.
 *
 * - Per joining: stage Joined (or dropped outside the replacement period, `BILLABLE_JOINING_SQL`), not archived, client billed per joining, joining date plus the
 *   joining's billing days (the client's when it was scheduled, T-802) not after today, and neither the joining nor its submission on a live invoice line.
 * - Per selection: stage Selected or Joined, not archived, client billed per selection, a move to
 *   Selected in the log whose latest India day plus billing days is not after today, and neither
 *   the submission nor its joining on a live invoice line.
 *
 * The client scope is `invoiceClientSql`, the SQL twin of `invoiceClientScope`.
 */
function billableItems(caller: Caller, query: BillablePageQuery): Prisma.Sql {
  return Prisma.sql`${joiningItems(caller, query)}
    UNION ALL ${selectionItems(caller, query)}`;
}

function joiningItems(caller: Caller, query: BillablePageQuery): Prisma.Sql {
  const scope = invoiceClientSql(caller);
  const filter = billableFilter(query);
  const today = Prisma.sql`${query.today}::date`;
  return Prisma.sql`
    SELECT 'JOINING' AS "kind", j."id", j."joiningDate" AS "day"
    FROM "joinings" j
    JOIN "submissions" s ON s."id" = j."submissionId"
    JOIN "requirements" r ON r."id" = s."requirementId"
    JOIN "clients" c ON c."id" = r."clientId"
    JOIN "candidates" ca ON ca."id" = s."candidateId"
    WHERE ${scope}
      AND ${BILLABLE_JOINING_SQL}
      AND c."feeModel" = 'PER_JOINING'
      AND j."joiningDate" + j."billingDays" <= ${today}
      AND NOT EXISTS (
        SELECT 1 FROM "invoice_lines" l
        WHERE l."archivedAt" IS NULL
          AND (l."joiningId" = j."id" OR l."submissionId" = s."id")
      )
      ${filter}`;
}

function selectionItems(caller: Caller, query: BillablePageQuery): Prisma.Sql {
  const scope = invoiceClientSql(caller);
  const filter = billableFilter(query);
  const today = Prisma.sql`${query.today}::date`;
  return Prisma.sql`
    SELECT 'SELECTION' AS "kind", s."id", sel."day"
    FROM "submissions" s
    JOIN "requirements" r ON r."id" = s."requirementId"
    JOIN "clients" c ON c."id" = r."clientId"
    JOIN "candidates" ca ON ca."id" = s."candidateId"
    JOIN LATERAL (
      SELECT ((MAX(sc."createdAt") AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata')::date AS "day"
      FROM "submission_stage_changes" sc
      WHERE sc."submissionId" = s."id" AND sc."toStage" = 'SELECTED'
    ) sel ON sel."day" IS NOT NULL
    LEFT JOIN "joinings" j ON j."submissionId" = s."id"
    WHERE ${scope}
      AND s."stage" IN ('SELECTED', 'JOINED') AND s."archivedAt" IS NULL
      AND c."feeModel" = 'PER_SELECTION'
      AND sel."day" + COALESCE(c."billingDays", 0) <= ${today}
      AND NOT EXISTS (
        SELECT 1 FROM "invoice_lines" l
        WHERE l."archivedAt" IS NULL
          AND (l."submissionId" = s."id" OR l."joiningId" = j."id")
      )
      ${filter}`;
}

/** How many billable items there are, for the dashboard alert (T-779): the `total` of `billablePage`. */
export async function billableTotal(
  db: Prisma.TransactionClient,
  caller: Caller,
  query: Pick<BillablePageQuery, 'today'>,
): Promise<number> {
  const items = billableItems(caller, { ...query, skip: 0, take: 0 });
  return countItems(db, items);
}

/**
 * How many of the billable items are selections of clients billed per selection (T-2508, B7): with the due count of the
 * billing due list, which has joinings only, they make the "invoices to raise" of `billableTotal`.
 */
export async function billableSelectionTotal(
  db: Prisma.TransactionClient,
  caller: Caller,
  query: Pick<BillablePageQuery, 'today' | 'clientId' | 'q'>,
): Promise<number> {
  return countItems(db, selectionItems(caller, { ...query, skip: 0, take: 0 }));
}

async function countItems(
  db: Prisma.TransactionClient,
  items: Prisma.Sql,
): Promise<number> {
  const [counted] = await db.$queryRaw<{ total: number }[]>`
    SELECT COUNT(*)::int AS "total" FROM (${items}) i`;
  return counted?.total ?? 0;
}

/** One page of the billable list, in order, and the count of every match. Run inside one transaction. */
export async function billablePage(
  db: Prisma.TransactionClient,
  caller: Caller,
  query: BillablePageQuery,
): Promise<{ refs: BillableRef[]; total: number }> {
  const items = billableItems(caller, query);
  const total = await countItems(db, items);
  const refs =
    query.skip < total
      ? await db.$queryRaw<BillableRef[]>`
          SELECT i."kind", i."id" FROM (${items}) i
          ORDER BY i."day", i."id"
          LIMIT ${query.take} OFFSET ${query.skip}`
      : [];
  return { refs, total };
}
