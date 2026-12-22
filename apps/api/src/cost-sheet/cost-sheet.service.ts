import { BadRequestException, Injectable } from '@nestjs/common';
import { COST_SHEET_EXPORT_MAX_ROWS, costSheetTotal } from '@fa/shared';
import { toDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  costClientScope,
  likePattern,
  payrollSplitCtes,
  peopleOf,
  seesEveryClient,
  SPLIT_MONEY,
  SPLIT_PEOPLE,
  type Caller,
  type RawPeople,
} from './cost-sheet-sql.js';
import type {
  CostSheetFigures,
  CostSheetPage,
  CostSheetRow,
  CostSheetUndeployed,
} from './dto/cost-sheet.response.js';
import type { ExportCostSheetQuery } from './dto/export-cost-sheet.query.js';
import type { ListCostSheetQuery } from './dto/list-cost-sheet.query.js';
import { costSheetCsv, costSheetXlsx } from './cost-sheet-export.js';

/** What the database sends back for a group: sums arrive as bigint or numeric strings. */
interface RawFigures extends RawPeople {
  approvedTimesheets: number | bigint;
  grossPaise: number | bigint;
  benefitsPaise: number | bigint;
  adjustmentsPaise: number | bigint;
  employerContributionsPaise: number | bigint;
  settlementPaise: number | bigint;
  weeklyPaise: number | bigint;
}

interface RawRow extends RawFigures {
  clientId: string;
  clientName: string;
  clientCode: number;
  site: string;
}

interface RawTotals extends RawFigures {
  groups: number | bigint;
  undeployedPaise: number | bigint;
  undeployedCount: number | bigint;
}

const XLSX_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function figures(raw: RawFigures): CostSheetFigures {
  const parts = {
    grossPaise: Number(raw.grossPaise),
    benefitsPaise: Number(raw.benefitsPaise),
    adjustmentsPaise: Number(raw.adjustmentsPaise),
    employerContributionsPaise: Number(raw.employerContributionsPaise),
    settlementPaise: Number(raw.settlementPaise),
  };
  return {
    ...peopleOf(raw),
    approvedTimesheets: Number(raw.approvedTimesheets),
    ...parts,
    totalCostPaise: costSheetTotal(parts),
    weeklyPaise: Number(raw.weeklyPaise),
  };
}

/**
 * Monthly payroll cost sheet (T-899, F-166, D-315 to D-317, T-1003, D-1111, D-22508b). Read-only and derived: no table.
 * Rows add up `split` (`payrollSplitCtes`): a person's live monthly payslip across the deployments they worked, and each
 * approved final settlement on its own deployment. Head count is people with a day in the group; the totals count a person
 * once. The scope is applied after the split so a Manager never sees the cost of a person's other client. What the sheet
 * leaves out is stated: weekly pay per row, and for the whole agency the payslips of people deployed nowhere.
 */
@Injectable()
export class CostSheetService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: ListCostSheetQuery,
  ): Promise<CostSheetPage> {
    const { skip, take } = pageArgs(query);
    const { items, total, totals, undeployed } = await this.read(
      caller,
      query,
      { skip, take },
    );
    return {
      items,
      total,
      page: query.page,
      pageSize: query.pageSize,
      month: query.month,
      totals,
      undeployed,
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
    undeployed: CostSheetUndeployed | null;
  }> {
    const base = this.scoped(caller, query);
    const { skip, take } = paging;
    // Pay of people deployed nowhere belongs to no client, so only a reader of the whole agency's sheet is told of it.
    const wholeAgency = seesEveryClient(caller) && !query.clientId && !query.q;
    const [totals, rows] = await this.prisma.$transaction(async (tx) => {
      // Postgres overestimates this query and compiles it (JIT) for about a second, twice; it runs in milliseconds.
      await tx.$executeRaw`SET LOCAL jit = off`;
      const totalRows = await tx.$queryRaw<RawTotals[]>(Prisma.sql`
          ${base}
          SELECT t.*, u.*
          FROM (
            SELECT ${SPLIT_PEOPLE}, ${SPLIT_MONEY},
              (SELECT COUNT(*) FROM grouped)::int AS "groups",
              (SELECT COALESCE(SUM("approvedTimesheets"), 0) FROM grouped)::bigint AS "approvedTimesheets"
            FROM visible s
          ) t
          CROSS JOIN (
            SELECT COUNT(DISTINCT p."userId")::int AS "undeployedCount",
              COALESCE(SUM(p."paise"), 0)::bigint AS "undeployedPaise"
            FROM (
              SELECT "userId", "grossPaise" + "benefitsPaise" + "adjustmentsPaise" + "employerContributionsPaise" AS "paise" FROM pay
              UNION ALL
              SELECT "userId", "weeklyPaise" FROM weekly
            ) p
            WHERE NOT EXISTS (SELECT 1 FROM split s WHERE s."userId" = p."userId" AND (s."hasPay" OR s."hasWeekly"))
          ) u`);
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
      undeployed: wholeAgency
        ? {
            people: Number(totals.undeployedCount),
            costPaise: Number(totals.undeployedPaise),
          }
        : null,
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
      ? Prisma.sql`AND (c."name" ILIKE ${likePattern(query.q)} OR s."site" ILIKE ${likePattern(query.q)})`
      : Prisma.empty;
    return Prisma.sql`
      ${payrollSplitCtes(query.month, caller.agencyId)},
      visible AS (
        SELECT s.*, c."name" AS "clientName", c."code" AS "clientCode"
        FROM split s
        JOIN "clients" c ON c."id" = s."clientId"
        WHERE TRUE ${scope} ${client} ${search}
      ),
      grouped AS (
        SELECT s."clientId", MIN(s."clientName") AS "clientName", MIN(s."clientCode") AS "clientCode", MIN(btrim(s."site")) AS "site",
          (
            SELECT COUNT(t."id") FROM "deployment_timesheets" t
            WHERE t."deploymentId" = ANY(ARRAY_AGG(s."id")) AND t."month" = ${first}::date AND t."status" = 'CLIENT_APPROVED'
          )::int AS "approvedTimesheets",
          ${SPLIT_PEOPLE},
          ${SPLIT_MONEY}
        FROM visible s
        GROUP BY s."clientId", lower(btrim(s."site"))
      )`;
  }
}
