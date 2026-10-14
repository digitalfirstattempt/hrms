import { Injectable } from '@nestjs/common';
import type { Stage } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ListVendorsQuery } from './dto/list-vendors.query.js';
import type {
  VendorPerformancePage,
  VendorPerformanceRow,
} from './dto/vendor-performance.response.js';
import { vendorListWhere, vendorOrderBy } from './vendors.service.js';

type Caller = Pick<SessionUser, 'id' | 'role'>;

/** Stages that count as shortlisted: the client picked the CV for an interview, or went beyond. */
export const SHORTLISTED_STAGES: readonly Stage[] = [
  'INTERVIEW_SCHEDULED',
  'INTERVIEW_COMPLETED',
  'SELECTED',
  'JOINED',
];

/** The stage that counts as placed. */
export const PLACED_STAGE: Stage = 'JOINED';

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

const TRANSACTION = {
  isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
} as const;

/**
 * Vendor performance (T-703, D-047): one row per vendor in the caller's `vendorScope`, counted
 * from the vendor's candidates (`candidates.vendorId`) and their live submissions. The counts are
 * the vendor's own track record, like `candidatesCount` on the vendors list; they hold no names.
 * All of one page is read in one repeatable-read transaction, so a row's numbers add up.
 */
@Injectable()
export class VendorPerformanceService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: ListVendorsQuery,
  ): Promise<VendorPerformancePage> {
    const where = vendorListWhere(caller, query);
    const { rows, total, counts } = await this.prisma.$transaction(
      async (db) => {
        // One connection runs the transaction: queries go one after the other.
        const rows = await db.vendor.findMany({
          where,
          select: {
            id: true,
            code: true,
            name: true,
            status: true,
            owner: { select: PERSON_SELECT },
          },
          orderBy: [vendorOrderBy(query.sort), { id: 'asc' }],
          ...pageArgs(query),
        });
        const total = await db.vendor.count({ where });
        const ids = rows.map((row) => row.id);
        return { rows, total, counts: await this.counts(db, ids) };
      },
      TRANSACTION,
    );
    const items: VendorPerformanceRow[] = rows.map((row) => {
      const c = counts.get(row.id) ?? EMPTY;
      return {
        ...row,
        supplied: c.supplied,
        submitted: c.submitted,
        shortlisted: c.shortlisted,
        placed: c.placed,
        successPercent: successPercent(c.placed, c.supplied),
        averageDaysToSubmit: averageDays(c.averageSeconds),
      };
    });
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  /** The five numbers for each of these vendors (a vendor with no candidates has none). */
  private async counts(db: Prisma.TransactionClient, vendorIds: string[]) {
    const result = new Map<string, Counts>();
    if (vendorIds.length === 0) return result;
    const mine: Prisma.CandidateWhereInput = {
      vendorId: { in: vendorIds },
      archivedAt: null,
    };
    const onLive = (
      submission: Prisma.SubmissionWhereInput,
    ): Prisma.CandidateWhereInput => ({
      AND: [
        mine,
        { submissions: { some: { AND: [LIVE_SUBMISSION, submission] } } },
      ],
    });
    const count = (where: Prisma.CandidateWhereInput) =>
      db.candidate.groupBy({
        by: ['vendorId'],
        where,
        _count: { _all: true },
      });
    const supplied = await count(mine);
    const submitted = await count(onLive({}));
    const shortlisted = await count(
      onLive({
        OR: [
          { stage: { in: [...SHORTLISTED_STAGES] } },
          {
            stageChanges: {
              some: { toStage: { in: [...SHORTLISTED_STAGES] } },
            },
          },
        ],
      }),
    );
    const placed = await count(onLive({ stage: PLACED_STAGE }));
    // Prisma cannot subtract two dates across a relation, so the average is SQL. Its
    // "live" test is LIVE_SUBMISSION (live-submission.ts) written out: the submission, its
    // candidate and its requirement are not archived. e2e compares it with a direct sum.
    const averages = await db.$queryRaw<
      { vendorId: string; seconds: number | null }[]
    >`
          SELECT c."vendorId" AS "vendorId",
                 AVG(EXTRACT(EPOCH FROM (f."firstAt" - c."createdAt")))::float8 AS "seconds"
          FROM "candidates" c
          JOIN (
            SELECT s."candidateId", MIN(s."createdAt") AS "firstAt"
            FROM "submissions" s
            JOIN "requirements" r ON r."id" = s."requirementId"
            WHERE s."archivedAt" IS NULL AND r."archivedAt" IS NULL
            GROUP BY s."candidateId"
          ) f ON f."candidateId" = c."id"
          WHERE c."archivedAt" IS NULL AND c."vendorId" IN (${Prisma.join(vendorIds)})
          GROUP BY c."vendorId"`;
    const entry = (vendorId: string | null) => {
      if (vendorId === null) return null;
      let c = result.get(vendorId);
      if (!c) {
        c = { ...EMPTY };
        result.set(vendorId, c);
      }
      return c;
    };
    for (const g of supplied) {
      const c = entry(g.vendorId);
      if (c) c.supplied = g._count._all;
    }
    for (const g of submitted) {
      const c = entry(g.vendorId);
      if (c) c.submitted = g._count._all;
    }
    for (const g of shortlisted) {
      const c = entry(g.vendorId);
      if (c) c.shortlisted = g._count._all;
    }
    for (const g of placed) {
      const c = entry(g.vendorId);
      if (c) c.placed = g._count._all;
    }
    for (const a of averages) {
      const c = entry(a.vendorId);
      if (c) c.averageSeconds = a.seconds;
    }
    return result;
  }
}

type Counts = {
  supplied: number;
  submitted: number;
  shortlisted: number;
  placed: number;
  averageSeconds: number | null;
};

const EMPTY: Counts = {
  supplied: 0,
  submitted: 0,
  shortlisted: 0,
  placed: 0,
  averageSeconds: null,
};
