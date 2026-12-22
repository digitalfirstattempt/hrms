import { BadRequestException, Injectable } from '@nestjs/common';
import { COST_SHEET_EXPORT_MAX_ROWS, costSheetTotal } from '@fa/shared';
import { monthEndOf, toDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  costClientScope,
  likePattern,
  payrollCtes,
  type Caller,
} from './cost-sheet-sql.js';
import type {
  CostSheetFigures,
  CostSheetPage,
  CostSheetRow,
} from './dto/cost-sheet.response.js';
import type { ExportCostSheetQuery } from './dto/export-cost-sheet.query.js';
import type { ListCostSheetQuery } from './dto/list-cost-sheet.query.js';
import { costSheetCsv, costSheetXlsx } from './cost-sheet-export.js';

/** What the database sends back for a group: sums arrive as bigint or numeric strings. */
interface RawFigures {
  headcount: number | bigint;
  payslipCount: number | bigint;
  approvedTimesheets: number | bigint;
  grossPaise: number | bigint;
  benefitsPaise: number | bigint;
  adjustmentsPaise: number | bigint;
  employerContributionsPaise: number | bigint;
}

interface RawRow extends RawFigures {
  clientId: string;
  clientName: string;
  clientCode: number;
  site: string;
}

interface RawTotals extends RawFigures {
  groups: number | bigint;
}

const XLSX_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function figures(raw: RawFigures): CostSheetFigures {
  const parts = {
    grossPaise: Number(raw.grossPaise),
    benefitsPaise: Number(raw.benefitsPaise),
    adjustmentsPaise: Number(raw.adjustmentsPaise),
    employerContributionsPaise: Number(raw.employerContributionsPaise),
  };
  return {
    headcount: Number(raw.headcount),
    payslipCount: Number(raw.payslipCount),
    approvedTimesheets: Number(raw.approvedTimesheets),
    ...parts,
    totalCostPaise: costSheetTotal(parts),
  };
}

/**
 * Monthly payroll cost sheet (T-899, F-166, D-315 to D-317, T-1003, D-1111). Read-only and derived: no table.
 * A person's live monthly payslip is split across the deployments they worked in the month by working days
 * (on-hold days do not count), each figure in whole paise that add back to the payslip exactly. Head count
 * is people with a day in the group; the totals count a person once. The scope is applied after the split
 * so a Manager never sees the cost of a person's other client.
 */
@Injectable()
export class CostSheetService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: ListCostSheetQuery,
  ): Promise<CostSheetPage> {
    const { skip, take } = pageArgs(query);
    const { items, total, totals } = await this.read(caller, query, {
      skip,
      take,
    });
    return {
      items,
      total,
      page: query.page,
      pageSize: query.pageSize,
      month: query.month,
      totals,
    };
  }

  /**
   * The month's sheet as a CSV or Excel file (T-983, D-450): `read` is the same read as the screen's, with the
   * whole result in one page, so rows and totals are the screen's. Over `COST_SHEET_EXPORT_MAX_ROWS` client-site
   * rows it is a 400, never a cut-short file.
   */
  async export(
    caller: Caller,
    query: ExportCostSheetQuery,
  ): Promise<{ fileName: string; type: string; bytes: Buffer }> {
    const { items, total, totals } = await this.read(caller, query, {
      skip: 0,
      take: COST_SHEET_EXPORT_MAX_ROWS + 1,
    });
    if (total > COST_SHEET_EXPORT_MAX_ROWS) {
      throw new BadRequestException(
        `This sheet has ${total} client sites and a file holds at most ${COST_SHEET_EXPORT_MAX_ROWS}. Narrow it with a client or a search.`,
      );
    }
    const base = `payroll-cost-sheet-${query.month}`;
    if (query.format === 'XLSX') {
      return {
        fileName: `${base}.xlsx`,
        type: XLSX_TYPE,
        bytes: costSheetXlsx(query.month, items, totals, total),
      };
    }
    return {
      fileName: `${base}.csv`,
      type: 'text/csv; charset=utf-8',
      bytes: Buffer.from(costSheetCsv(items, totals, total), 'utf8'),
    };
  }

  /** The one read of the sheet: the rows for `paging`, and the count and totals over every row the caller may see. */
  private async read(
    caller: Caller,
    query: ListCostSheetQuery | ExportCostSheetQuery,
    paging: { skip: number; take: number },
  ): Promise<{
    items: CostSheetRow[];
    total: number;
    totals: CostSheetFigures;
  }> {
    const base = this.scoped(caller, query);
    const { skip, take } = paging;
    const [totals, rows] = await this.prisma.$transaction(async (tx) => {
      // Postgres overestimates this query and compiles it (JIT) for about a second, twice; it runs in milliseconds.
      await tx.$executeRaw`SET LOCAL jit = off`;
      const totalRows = await tx.$queryRaw<RawTotals[]>(Prisma.sql`
          ${base}
          SELECT COUNT(*)::int AS "groups",
            (SELECT COUNT(DISTINCT "userId") FROM visible)::bigint AS "headcount",
            (SELECT COUNT(DISTINCT "userId") FROM visible WHERE "hasPay")::bigint AS "payslipCount",
            COALESCE(SUM("approvedTimesheets"), 0)::bigint AS "approvedTimesheets",
            COALESCE(SUM("grossPaise"), 0)::bigint AS "grossPaise",
            COALESCE(SUM("benefitsPaise"), 0)::bigint AS "benefitsPaise",
            COALESCE(SUM("adjustmentsPaise"), 0)::bigint AS "adjustmentsPaise",
            COALESCE(SUM("employerContributionsPaise"), 0)::bigint AS "employerContributionsPaise"
          FROM grouped`);
      const pageRows = await tx.$queryRaw<RawRow[]>(Prisma.sql`
          ${base}
          SELECT * FROM grouped
          ORDER BY "clientName", "site", "clientId"
          LIMIT ${take} OFFSET ${skip}`);
      return [totalRows[0], pageRows] as const;
    }, READ_TRANSACTION);
    const items: CostSheetRow[] = rows.map((row) => ({
      clientId: row.clientId,
      clientName: row.clientName,
      clientCode: Number(row.clientCode),
      site: row.site,
      ...figures(row),
    }));
    return {
      items,
      total: Number(totals.groups),
      totals: figures(totals),
    };
  }

  /** The CTEs up to `grouped`: one row per client and site the caller may see. */
  private scoped(
    caller: Caller,
    query: ListCostSheetQuery | ExportCostSheetQuery,
  ): Prisma.Sql {
    const first = toDbDate(`${query.month}-01`);
    const scope = costClientScope(caller);
    const client = query.clientId
      ? Prisma.sql`AND c."id" = ${query.clientId}`
      : Prisma.empty;
    const search = query.q
      ? Prisma.sql`AND (c."name" ILIKE ${likePattern(query.q)} OR pc."site" ILIKE ${likePattern(query.q)})`
      : Prisma.empty;
    const last = toDbDate(monthEndOf(`${query.month}-01`));
    // Days the deployment ran and was not on hold (T-1003, D-1111, the quote's rule in D-1102): the status of a
    // day is the latest logged move made on or before that India day, else the first status ever logged, else
    // today's status only from the day the row last changed (before that ACTIVE). A person with no working day
    // at all is split by calendar days so their payslip is never lost.
    return Prisma.sql`
      ${payrollCtes(query.month, caller.agencyId)},
      worked AS (
        SELECT dep."id", dep."userId", dep."clientId", dep."site", dep."startsOn", dep."days" AS "calendarDays",
          (
            SELECT COUNT(*) FROM generate_series(
              GREATEST(d."startsOn", ${first}::date), LEAST(COALESCE(d."endsOn", ${last}::date), ${last}::date), interval '1 day'
            ) g("day")
            WHERE COALESCE(
              (SELECT c."toStatus"::text FROM "employee_deployment_changes" c
                WHERE c."deploymentId" = d."id" AND ((c."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata')::date <= g."day"::date
                ORDER BY c."createdAt" DESC, c."id" DESC LIMIT 1),
              (SELECT c."toStatus"::text FROM "employee_deployment_changes" c
                WHERE c."deploymentId" = d."id" ORDER BY c."createdAt", c."id" LIMIT 1),
              CASE WHEN g."day"::date >= ((d."updatedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata')::date THEN d."status"::text ELSE 'ACTIVE' END
            ) <> 'ON_HOLD'
          )::int AS "workedDays"
        FROM dep
        JOIN "employee_deployments" d ON d."id" = dep."id"
      ),
      weighted AS (
        SELECT w.*,
          CASE WHEN SUM(w."workedDays") OVER (PARTITION BY w."userId") > 0 THEN w."workedDays" ELSE w."calendarDays" END AS "weight"
        FROM worked w
      ),
      cumulative AS (
        SELECT w."id", w."userId", w."clientId", w."site", w."weight",
          (pay."userId" IS NOT NULL) AS "hasPay",
          SUM(w."weight") OVER (PARTITION BY w."userId" ORDER BY w."startsOn", w."id") AS "cum",
          SUM(w."weight") OVER (PARTITION BY w."userId") AS "tot",
          COALESCE(pay."grossPaise", 0) AS "gross",
          COALESCE(pay."earningsPaise" - pay."incentives", 0) AS "benefits",
          COALESCE(pay."incentives" - pay."unpaidLeavePaise", 0) AS "adjustments",
          COALESCE(pay."employerContributionsPaise", 0) AS "employer"
        FROM weighted w
        LEFT JOIN pay ON pay."userId" = w."userId"
        WHERE w."weight" > 0
      ),
      pieces AS (
        SELECT x.*,
          x."gross2" - COALESCE(LAG(x."gross2") OVER (PARTITION BY x."userId" ORDER BY x."cum"), 0) AS "grossPaise",
          x."benefits2" - COALESCE(LAG(x."benefits2") OVER (PARTITION BY x."userId" ORDER BY x."cum"), 0) AS "benefitsPaise",
          x."adjustments2" - COALESCE(LAG(x."adjustments2") OVER (PARTITION BY x."userId" ORDER BY x."cum"), 0) AS "adjustmentsPaise",
          x."employer2" - COALESCE(LAG(x."employer2") OVER (PARTITION BY x."userId" ORDER BY x."cum"), 0) AS "employerContributionsPaise"
        FROM (
          SELECT cu.*,
            ROUND(cu."gross"::numeric * cu."cum" / cu."tot") AS "gross2",
            ROUND(cu."benefits"::numeric * cu."cum" / cu."tot") AS "benefits2",
            ROUND(cu."adjustments"::numeric * cu."cum" / cu."tot") AS "adjustments2",
            ROUND(cu."employer"::numeric * cu."cum" / cu."tot") AS "employer2"
          FROM cumulative cu
        ) x
      ),
      visible AS (
        SELECT pc.*, c."name" AS "clientName", c."code" AS "clientCode"
        FROM pieces pc
        JOIN "clients" c ON c."id" = pc."clientId"
        WHERE TRUE ${scope} ${client} ${search}
      ),
      grouped AS (
        SELECT v."clientId", MIN(v."clientName") AS "clientName", MIN(v."clientCode") AS "clientCode", MIN(btrim(v."site")) AS "site",
          COUNT(DISTINCT v."userId")::int AS "headcount",
          COUNT(DISTINCT v."userId") FILTER (WHERE v."hasPay")::int AS "payslipCount",
          (
            SELECT COUNT(t."id") FROM "deployment_timesheets" t
            WHERE t."deploymentId" = ANY(ARRAY_AGG(v."id")) AND t."month" = ${first}::date AND t."status" = 'CLIENT_APPROVED'
          )::int AS "approvedTimesheets",
          COALESCE(SUM(v."grossPaise"), 0)::bigint AS "grossPaise",
          COALESCE(SUM(v."benefitsPaise"), 0)::bigint AS "benefitsPaise",
          COALESCE(SUM(v."adjustmentsPaise"), 0)::bigint AS "adjustmentsPaise",
          COALESCE(SUM(v."employerContributionsPaise"), 0)::bigint AS "employerContributionsPaise"
        FROM visible v
        GROUP BY v."clientId", lower(btrim(v."site"))
      )`;
  }
}
