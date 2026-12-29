import { Injectable } from '@nestjs/common';
import {
  STAGES,
  stageName,
  type Stage,
  type VendorTrendPeriod,
} from '@fa/shared';
import type { VendorSession } from '../auth/vendor-session.js';
import {
  vendorCandidateScope,
  vendorCandidateScopeSql,
} from '../common/data-scope.js';
import {
  indiaDay,
  indiaDayStart,
  nextMonthStartOf,
} from '../common/date-only.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { monthStarts } from '../dashboard/revenue.service.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  joinedInMonth,
  monthInstants,
} from '../performance/performance-counts.js';
import { loadPipelineRules } from '../pipeline-config/pipeline-rules.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { VendorTrendsResponse } from './dto/vendor-trends.dto.js';
import {
  LINEUP_STAGE_IN,
  vendorLineupsWhere,
} from './vendor-portal.service.js';

type StageRow = { stage: Stage | null; count: number };

/**
 * The vendor dashboard's monthly trend and stage breakdown (T-2375d, D-22427). It counts only what the login's own lists
 * show: a submission is a My submissions row (`vendorCandidateScope`, not archived) by the day it was added, Joined is a
 * Lineups row (`vendorLineupsWhere`) by its joining day, and a candidate's stage is the one its row prints, that of its
 * most recently changed live submission. No job, client, staff or money is read. Months are India calendar months, at
 * most `VENDOR_TREND_PERIODS`' largest, and everything is counted in one snapshot.
 */
@Injectable()
export class VendorPortalTrendsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(
    vendor: VendorSession,
    period: VendorTrendPeriod,
    now: Date = new Date(),
  ): Promise<VendorTrendsResponse> {
    const months = monthStarts(indiaDay(now), period).map((start) =>
      start.slice(0, 7),
    );
    const current = months[months.length - 1];
    const joinedRows = vendorLineupsWhere(vendor, { stage: 'JOINED' });
    const [counts, rules] = await Promise.all([
      this.prisma.$transaction(
        [
          this.stagesOf(vendor, {
            gte: monthInstants(months[0]).gte,
            lt: indiaDayStart(nextMonthStartOf(`${current}-01`)),
          }),
          this.prisma.submission.count({
            where: {
              AND: [
                vendorLineupsWhere(vendor, { stage: 'SELECTED_OR_JOINED' }),
                firstSelectedIn(monthInstants(current)),
              ],
            },
          }),
          ...months.map((month) =>
            this.prisma.candidate.count({
              where: {
                AND: [
                  vendorCandidateScope(vendor),
                  { archivedAt: null },
                  { createdAt: monthInstants(month) },
                ],
              },
            }),
          ),
          ...months.map((month) =>
            this.prisma.submission.count({
              where: { AND: [joinedRows, joinedInMonth(month)] },
            }),
          ),
        ] as [
          Prisma.PrismaPromise<StageRow[]>,
          ...Prisma.PrismaPromise<number>[],
        ],
        READ_TRANSACTION,
      ),
      loadPipelineRules(this.prisma, vendor.agencyId),
    ]);
    const [stageRows, selected, ...perMonth] = counts as [
      StageRow[],
      ...number[],
    ];
    const trend = months.map((month, i) => ({
      month,
      submissions: perMonth[i],
      joined: perMonth[months.length + i],
    }));
    const { submissions, joined } = trend[trend.length - 1];
    const byStage = new Map(stageRows.map((row) => [row.stage, row.count]));
    return {
      months: trend,
      thisMonth: { submissions, selected, joined },
      stages: [null, ...STAGES].flatMap((stage) => {
        const count = byStage.get(stage) ?? 0;
        return count === 0
          ? []
          : [{ stage, label: stage && stageName(rules, stage), count }];
      }),
    };
  }

  /**
   * The login's candidates added in the window, counted by the stage of their latest live submission (the one
   * `SUBMISSION_SELECT` of My submissions reads: `LIVE_SUBMISSION`, `updatedAt` newest), null with none. Prisma cannot
   * group by a related row, so this is SQL.
   */
  private stagesOf(vendor: VendorSession, window: { gte: Date; lt: Date }) {
    return this.prisma.$queryRaw<StageRow[]>(Prisma.sql`
      SELECT latest."stage"::text AS "stage", COUNT(*)::int AS "count"
      FROM "candidates" c
      LEFT JOIN LATERAL (
        SELECT s."stage" FROM "submissions" s
        JOIN "requirements" r ON r."id" = s."requirementId"
        WHERE s."candidateId" = c."id" AND s."archivedAt" IS NULL AND r."archivedAt" IS NULL
        ORDER BY s."updatedAt" DESC
        LIMIT 1
      ) latest ON TRUE
      WHERE ${vendorCandidateScopeSql(vendor)}
        AND c."archivedAt" IS NULL
        AND c."createdAt" >= ${window.gte} AND c."createdAt" < ${window.lt}
      GROUP BY 1`);
  }
}

/** The rows whose first move to Selected or Joined fell in the window: a later move back and forth never counts twice. */
function firstSelectedIn(window: {
  gte: Date;
  lt: Date;
}): Prisma.SubmissionWhereInput {
  const reached = { toStage: { in: [...LINEUP_STAGE_IN.SELECTED_OR_JOINED] } };
  return {
    stageChanges: {
      some: { ...reached, createdAt: window },
      none: { ...reached, createdAt: { lt: window.gte } },
    },
  };
}
