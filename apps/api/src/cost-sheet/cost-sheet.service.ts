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
 * Monthly payroll cost sheet (T-899, F-166, D-315 to D-317). Read-only and derived: no table. A person
 * counts once, under the deployment that covers most days of the month (the latest start on a tie), and
 * their live monthly payslip lands whole on that client and site (splitting by days is T-997). Totals
 * only; the scope is applied after the choice so a Manager never sees the cost of a person's other client.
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
      const totalRows = await tx.$queryRaw<RawTotals[]>(Prisma.sql`
          ${base}
          SELECT COUNT(*)::int AS "groups",
            COALESCE(SUM("headcount"), 0)::bigint AS "headcount",
            COALESCE(SUM("payslipCount"), 0)::bigint AS "payslipCount",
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
      ? Prisma.sql`AND (c."name" ILIKE ${likePattern(query.q)} OR m."site" ILIKE ${likePattern(query.q)})`
      : Prisma.empty;
    return Prisma.sql`
      ${payrollCtes(query.month)},
      grouped AS (
        SELECT c."id" AS "clientId", c."name" AS "clientName", c."code" AS "clientCode", MIN(btrim(m."site")) AS "site",
          COUNT(*)::int AS "headcount",
          COUNT(pay."userId")::int AS "payslipCount",
          COUNT(t."id")::int AS "approvedTimesheets",
          COALESCE(SUM(pay."grossPaise"), 0)::bigint AS "grossPaise",
          COALESCE(SUM(pay."earningsPaise" - pay."incentives"), 0)::bigint AS "benefitsPaise",
          COALESCE(SUM(pay."incentives" - pay."unpaidLeavePaise"), 0)::bigint AS "adjustmentsPaise",
          COALESCE(SUM(pay."employerContributionsPaise"), 0)::bigint AS "employerContributionsPaise"
        FROM main m
        JOIN "clients" c ON c."id" = m."clientId"
        LEFT JOIN pay ON pay."userId" = m."userId"
        LEFT JOIN "deployment_timesheets" t
          ON t."deploymentId" = m."id" AND t."month" = ${first}::date AND t."status" = 'CLIENT_APPROVED'
        WHERE TRUE ${scope} ${client} ${search}
        GROUP BY c."id", c."name", c."code", lower(btrim(m."site"))
      )`;
  }
}
