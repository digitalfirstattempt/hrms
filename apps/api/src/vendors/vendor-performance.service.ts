import { Injectable } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  PLACED_STAGE,
  SELECTED_STAGES,
  SHORTLISTED_STAGES,
} from '../common/conversion-stages.js';
import { requirementScope } from '../common/data-scope.js';
import { addDays, indiaDayStart } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  VendorPerformanceQuery,
  VendorPerformanceSort,
} from './dto/vendor-performance.query.js';
import type {
  VendorPerformancePage,
  VendorPerformanceRow,
  VendorPerformanceTotals,
} from './dto/vendor-performance.response.js';
import { vendorListSql, type VendorFilters } from './vendors.service.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/** `placed / supplied` as a percentage with one decimal; `null` when nothing was supplied. */
export function successPercent(placed: number, supplied: number) {
  if (supplied === 0) return null;
  return Math.round((placed * 1000) / supplied) / 10;
}

/** Days with one decimal from an average in seconds; `null` for no data. */
export function averageDays(seconds: number | null): number | null {
  if (seconds === null) return null;
  return Math.round((seconds / 86_400) * 10) / 10;
}

/**
 * The page's order, by allow-listed `sort` value (T-707). A computed number sorts the vendors with
 * no success rate (nothing supplied) last either way; ties fall back to the name, then the id.
 */
const ORDER_BY: Record<VendorPerformanceSort, Prisma.Sql> = {
  name: Prisma.sql`"name" ASC`,
  '-name': Prisma.sql`"name" DESC`,
  code: Prisma.sql`"code" ASC`,
  '-code': Prisma.sql`"code" DESC`,
  createdAt: Prisma.sql`"createdAt" ASC`,
  '-createdAt': Prisma.sql`"createdAt" DESC`,
  supplied: Prisma.sql`"supplied" ASC, "name" ASC`,
  '-supplied': Prisma.sql`"supplied" DESC, "name" ASC`,
  placed: Prisma.sql`"placed" ASC, "name" ASC`,
  '-placed': Prisma.sql`"placed" DESC, "name" ASC`,
  successPercent: Prisma.sql`"rate" ASC NULLS LAST, "name" ASC`,
  '-successPercent': Prisma.sql`"rate" DESC NULLS LAST, "name" ASC`,
};

/** The supply window on `candidates.createdAt`: India days, both inclusive; either may be open. */
function suppliedWithin(
  query: Pick<VendorPerformanceQuery, 'from' | 'to'>,
): Prisma.Sql {
  const bounds = [
    query.from && Prisma.sql`AND c."createdAt" >= ${indiaDayStart(query.from)}`,
    query.to &&
      Prisma.sql`AND c."createdAt" < ${indiaDayStart(addDays(query.to, 1))}`,
  ].filter((bound): bound is Prisma.Sql => Boolean(bound));
  return bounds.length ? Prisma.join(bounds, ' ') : Prisma.empty;
}

/**
 * The cohort behind every number (D-049), as SQL so the page can sort by a number (T-707):
 * `v` = the vendors the list's filter matches in the caller's `vendorScope` (`vendorListSql`), `pc`
 * = one row per supplied candidate of those vendors (not archived, inside the supply window) with
 * the facts of their live submissions. "Live" is `LIVE_SUBMISSION` (live-submission.ts) written
 * out: the submission, its candidate and its requirement are not archived. The page and the totals
 * row both read `pc`, so the totals are the sum of the rows. e2e compares every number with the
 * candidate and submission rows.
 */
function cohort(
  vendors: Prisma.Sql,
  query: Pick<VendorPerformanceQuery, 'from' | 'to'>,
): Prisma.Sql {
  const shortlisted = Prisma.join([...SHORTLISTED_STAGES]);
  const selected = Prisma.join([...SELECTED_STAGES]);
  return Prisma.sql`
    WITH "v" AS (
      SELECT "id", "code", "name", "createdAt" FROM "vendors"
      WHERE ${vendors}
    ), "pc" AS (
      SELECT c."vendorId", c."createdAt", f."firstAt",
             COALESCE(f."shortlisted", FALSE) AS "shortlisted",
             COALESCE(f."selected", FALSE) AS "selected",
             COALESCE(f."placed", FALSE) AS "placed"
      FROM "candidates" c
      JOIN "v" ON v."id" = c."vendorId"
      CROSS JOIN LATERAL (
        SELECT MIN(s."createdAt") AS "firstAt",
               BOOL_OR(
                 s."stage"::text IN (${shortlisted})
                 OR EXISTS (
                   SELECT 1 FROM "submission_stage_changes" sc
                   WHERE sc."submissionId" = s."id" AND sc."toStage"::text IN (${shortlisted})
                 )
               ) AS "shortlisted",
               BOOL_OR(
                 s."stage"::text IN (${selected})
                 OR EXISTS (
                   SELECT 1 FROM "submission_stage_changes" sc
                   WHERE sc."submissionId" = s."id" AND sc."toStage"::text IN (${selected})
                 )
               ) AS "selected",
               BOOL_OR(s."stage"::text = ${PLACED_STAGE}) AS "placed"
        FROM "submissions" s
        JOIN "requirements" r ON r."id" = s."requirementId"
        WHERE s."candidateId" = c."id" AND s."archivedAt" IS NULL AND r."archivedAt" IS NULL
      ) f
      WHERE c."archivedAt" IS NULL ${suppliedWithin(query)}
    )`;
}

/** The four counts and the average over a set of `pc` rows (one vendor's, or all of them). */
const COUNTS = Prisma.sql`
  COUNT(pc."vendorId")::int AS "supplied",
  COUNT(pc."firstAt")::int AS "submitted",
  COUNT(pc."vendorId") FILTER (WHERE pc."shortlisted")::int AS "shortlisted",
  COUNT(pc."vendorId") FILTER (WHERE pc."selected")::int AS "selected",
  COUNT(pc."vendorId") FILTER (WHERE pc."placed")::int AS "placed",
  AVG(EXTRACT(EPOCH FROM (pc."firstAt" - pc."createdAt")))::float8 AS "seconds"`;

/**
 * Vendor performance (T-703, D-049; sort, totals and supply window T-707, D-071): one row per
 * vendor in the caller's `vendorScope`, counted from the vendor's candidates (`candidates.vendorId`)
 * and their live submissions. The counts are the vendor's own track record, like `candidatesCount`
 * on the vendors list; they hold no names. The page, the vendor count and the totals row are read
 * in one repeatable-read transaction, so they agree.
 */
@Injectable()
export class VendorPerformanceService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: VendorPerformanceQuery,
  ): Promise<VendorPerformancePage> {
    const base = cohort(vendorListSql(caller, query), query);
    const { skip, take } = pageArgs(query);
    const { rows, totals, vendors, jobs, jobTotals } =
      await this.prisma.$transaction(async (db) => {
        // One connection runs the transaction: queries go one after the other.
        const rows = await db.$queryRaw<PageRow[]>`
          ${base}, "m" AS (
            SELECT v."id", v."code", v."name", v."createdAt", ${COUNTS}
            FROM "v" LEFT JOIN "pc" ON pc."vendorId" = v."id"
            GROUP BY v."id", v."code", v."name", v."createdAt"
          )
          SELECT "id", "supplied", "submitted", "shortlisted", "selected", "placed", "seconds"
          FROM "m"
          CROSS JOIN LATERAL (
            SELECT "placed"::float8 / NULLIF("supplied", 0) AS "rate"
          ) r
          ORDER BY ${ORDER_BY[query.sort]}, "id" ASC
          LIMIT ${take} OFFSET ${skip}`;
        const [totals] = await db.$queryRaw<TotalsRow[]>`
          ${base}
          SELECT (SELECT COUNT(*) FROM "v")::int AS "vendors", ${COUNTS}
          FROM "pc"`;
        const jobs = await jobCounts(
          db,
          caller,
          rows.map((row) => row.id),
        );
        // The totals row's jobs: the same count over every vendor in `v`, not only this page (T-2081, D-2271).
        const jobTotals = await jobTotalsOf(db, caller, base);
        // The names, status and manager of this page's vendors only.
        const vendors = await db.vendor.findMany({
          where: { id: { in: rows.map((row) => row.id) } },
          select: {
            id: true,
            code: true,
            name: true,
            status: true,
            owner: { select: PERSON_SELECT },
            recruiter: { select: PERSON_SELECT },
          },
        });
        return { rows, totals, vendors, jobs, jobTotals };
      }, READ_TRANSACTION);
    // Read in the same snapshot as `rows`, so every row has its vendor.
    const byId = new Map(vendors.map((vendor) => [vendor.id, vendor]));
    const items: VendorPerformanceRow[] = rows.flatMap((row) => {
      const vendor = byId.get(row.id);
      return vendor
        ? [
            {
              ...vendor,
              ...numbers(row),
              jobsShared: jobs.shared.get(row.id) ?? 0,
              jobsAccepted: jobs.accepted.get(row.id) ?? 0,
            },
          ]
        : [];
    });
    return {
      items,
      total: totals.vendors,
      page: query.page,
      pageSize: query.pageSize,
      totals: { ...numbers(totals), ...jobTotals },
    };
  }
}

/**
 * Jobs shared with each of the given vendors and how many of those the vendor accepted (T-1694, D-2110). "Shared" is
 * exactly the vendor sheet's Assigned requirements: a `vendor_requirements` row whose requirement is not archived and is
 * in the caller's `requirementScope`. "Accepted" is the shared jobs whose current `vendor_job_responses` answer from
 * that same vendor is ACCEPTED; an answer left on a job that is no longer shared does not count.
 */
async function jobCounts(
  db: Pick<Prisma.TransactionClient, 'vendorRequirement'>,
  caller: Caller,
  vendorIds: readonly string[],
): Promise<{ shared: Map<string, number>; accepted: Map<string, number> }> {
  if (vendorIds.length === 0) return { shared: new Map(), accepted: new Map() };
  const visible: Prisma.RequirementWhereInput = {
    AND: [requirementScope(caller), { archivedAt: null }],
  };
  const shared = await db.vendorRequirement.groupBy({
    by: ['vendorId'],
    where: { vendorId: { in: [...vendorIds] }, requirement: visible },
    _count: { _all: true },
  });
  // One query: each vendor's own shares, kept only where that same vendor answered ACCEPTED.
  const accepted = await db.vendorRequirement.groupBy({
    by: ['vendorId'],
    where: {
      requirement: visible,
      OR: vendorIds.map((vendorId) => ({
        vendorId,
        requirement: {
          vendorResponses: { some: { vendorId, response: 'ACCEPTED' } },
        },
      })),
    },
    _count: { _all: true },
  });
  const byVendor = (groups: { vendorId: string; _count: { _all: number } }[]) =>
    new Map(groups.map((g) => [g.vendorId, g._count._all]));
  return { shared: byVendor(shared), accepted: byVendor(accepted) };
}

/** Vendors read and counted per round in `jobTotalsOf`, so neither the id list nor the per-vendor OR grows. */
const JOB_TOTALS_BATCH = 200;

/**
 * `jobCounts` summed over every vendor in the cohort `base` (T-2081, D-2271): the totals row of jobs shared and
 * accepted, so it is exactly the sum of the rows' numbers. Vendor ids are read one keyset page at a time
 * (`JOB_TOTALS_BATCH`, ordered by id), never all at once.
 */
async function jobTotalsOf(
  db: Pick<Prisma.TransactionClient, 'vendorRequirement' | '$queryRaw'>,
  caller: Caller,
  base: Prisma.Sql,
): Promise<{ jobsShared: number; jobsAccepted: number }> {
  let jobsShared = 0;
  let jobsAccepted = 0;
  const sum = (counts: Map<string, number>) =>
    [...counts.values()].reduce((a, b) => a + b, 0);
  let after: string | null = null;
  for (;;) {
    const after_ = after;
    const ids: { id: string }[] = await db.$queryRaw<{ id: string }[]>`
      ${base} SELECT "id" FROM "v"
      WHERE ${after_ === null ? Prisma.sql`TRUE` : Prisma.sql`"id" > ${after_}`}
      ORDER BY "id" ASC LIMIT ${JOB_TOTALS_BATCH}`;
    if (ids.length === 0) break;
    const batch = await jobCounts(
      db,
      caller,
      ids.map((row) => row.id),
    );
    jobsShared += sum(batch.shared);
    jobsAccepted += sum(batch.accepted);
    if (ids.length < JOB_TOTALS_BATCH) break;
    after = ids[ids.length - 1].id;
  }
  return { jobsShared, jobsAccepted };
}

/** A vendor's all-time numbers for the visibility rule (T-883, D-360). */
export type VendorScore = { supplied: number; placed: number };

/**
 * The supplied and placed counts of the given vendors over all time, from the same cohort as the page
 * (`cohort`, D-049), so the rule never has a formula of its own. No caller scope: the numbers are
 * the vendor's own track record and the rule applies to every vendor alike. A vendor with nothing
 * supplied has no row in the result.
 */
export async function vendorScores(
  prisma: Pick<PrismaService, '$queryRaw'>,
  vendorIds: readonly string[],
): Promise<Map<string, VendorScore>> {
  if (vendorIds.length === 0) return new Map();
  const base = cohort(
    Prisma.sql`"archivedAt" IS NULL AND "id" IN (${Prisma.join([...vendorIds])})`,
    {},
  );
  const rows = await prisma.$queryRaw<(VendorScore & { id: string })[]>`
    ${base}
    SELECT pc."vendorId" AS "id", ${COUNTS}
    FROM "pc" GROUP BY pc."vendorId"`;
  return new Map(
    rows.map((row) => [row.id, { supplied: row.supplied, placed: row.placed }]),
  );
}

/** The numbers of one vendor, or of every vendor the filters match, for the Vendor report. */
export type VendorCohort = {
  supplied: number;
  selected: number;
  placed: number;
};

/**
 * Supplied, ever selected and placed per vendor in `vendorIds` and over every vendor the filters match, from the same
 * cohort as the performance page (D-049), for the Vendor report and the dashboard card that reads it (T-2508, D-22508e).
 * A vendor with nothing supplied in the window has no entry in `byVendor`.
 */
export async function vendorCohorts(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  caller: Caller,
  query: VendorFilters & Pick<VendorPerformanceQuery, 'from' | 'to'>,
  vendorIds: readonly string[],
): Promise<{ byVendor: Map<string, VendorCohort>; totals: VendorCohort }> {
  const base = cohort(vendorListSql(caller, query), query);
  const pick = ({ supplied, selected, placed }: VendorCohort) => ({
    supplied,
    selected,
    placed,
  });
  const rows =
    vendorIds.length === 0
      ? []
      : await db.$queryRaw<(VendorCohort & { id: string })[]>`
          ${base}
          SELECT pc."vendorId" AS "id", ${COUNTS}
          FROM "pc" WHERE pc."vendorId" IN (${Prisma.join([...vendorIds])})
          GROUP BY pc."vendorId"`;
  const [totals] = await db.$queryRaw<VendorCohort[]>`
    ${base}
    SELECT ${COUNTS} FROM "pc"`;
  return {
    byVendor: new Map(rows.map((row) => [row.id, pick(row)])),
    totals: pick(totals),
  };
}

type Counts = {
  supplied: number;
  submitted: number;
  shortlisted: number;
  selected: number;
  placed: number;
  seconds: number | null;
};
type PageRow = Counts & { id: string };
type TotalsRow = Counts & { vendors: number };

/** The numbers shown for a vendor or the totals row, from the counts and the average in seconds. */
function numbers(
  c: Counts,
): Omit<VendorPerformanceTotals, 'jobsShared' | 'jobsAccepted'> {
  return {
    supplied: c.supplied,
    submitted: c.submitted,
    shortlisted: c.shortlisted,
    selected: c.selected,
    placed: c.placed,
    successPercent: successPercent(c.placed, c.supplied),
    averageDaysToSubmit: averageDays(c.seconds),
  };
}
