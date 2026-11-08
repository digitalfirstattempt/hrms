import { BadRequestException, Injectable } from '@nestjs/common';
import { COST_SHEET_EXPORT_MAX_ROWS, costSheetTotal } from '@fa/shared';
import { toDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import {
  costClientScope,
  likePattern,
  payrollCtes,
  type Caller,
} from '../cost-sheet/cost-sheet-sql.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { marginBasisPoints } from '../reports/profitability-report.js';
import type {
  PayrollProfitabilityFigures,
  PayrollProfitabilityPage,
  PayrollProfitabilityRow,
} from './dto/payroll-profitability.response.js';
import type { ExportPayrollProfitabilityQuery } from './dto/export-payroll-profitability.query.js';
import type { ListPayrollProfitabilityQuery } from './dto/list-payroll-profitability.query.js';
import {
  payrollProfitabilityCsv,
  payrollProfitabilityXlsx,
} from './payroll-profitability-export.js';

const XLSX_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** What the database sends back for a group: sums arrive as bigint or numeric strings. */
interface RawFigures {
  headcount: number | bigint;
  payslipCount: number | bigint;
  invoicedPaise: number | bigint;
  writtenOffPaise: number | bigint;
  noteAdjustmentPaise: number | bigint;
  expectedFeePaise: number | bigint;
  grossPaise: number | bigint;
  benefitsPaise: number | bigint;
  adjustmentsPaise: number | bigint;
  employerCostPaise: number | bigint;
  outstandingPaise: number | bigint;
  extrasCostPaise: number | bigint;
  extrasBilledPaise: number | bigint;
}

interface RawRow extends RawFigures {
  clientId: string;
  clientName: string;
  clientCode: number;
  sites: string;
  siteCount: number | bigint;
}

interface RawTotals extends RawFigures {
  groups: number | bigint;
}

/** The pure part: raw sums to the figures a row shows. Revenue is invoiced (extras included), plus debit notes less credit notes, less written off (D-232, D-1132). */
export function profitabilityFigures(
  raw: RawFigures,
): PayrollProfitabilityFigures {
  const invoicedPaise = Number(raw.invoicedPaise);
  const writtenOffPaise = Number(raw.writtenOffPaise);
  const employerCostPaise = Number(raw.employerCostPaise);
  const totalCost = costSheetTotal({
    grossPaise: Number(raw.grossPaise),
    benefitsPaise: Number(raw.benefitsPaise),
    adjustmentsPaise: Number(raw.adjustmentsPaise),
    employerContributionsPaise: employerCostPaise,
  });
  const noteAdjustmentPaise = Number(raw.noteAdjustmentPaise);
  const revenuePaise = invoicedPaise + noteAdjustmentPaise - writtenOffPaise;
  const extrasCostPaise = Number(raw.extrasCostPaise);
  const extrasMarkupPaise = Number(raw.extrasBilledPaise) - extrasCostPaise;
  const feeMarginPaise = revenuePaise - totalCost - extrasCostPaise;
  return {
    headcount: Number(raw.headcount),
    payslipCount: Number(raw.payslipCount),
    invoicedPaise,
    writtenOffPaise,
    noteAdjustmentPaise,
    expectedFeePaise: Number(raw.expectedFeePaise),
    revenuePaise,
    payrollCostPaise: totalCost - employerCostPaise,
    employerCostPaise,
    extrasCostPaise,
    extrasMarkupPaise,
    feeMarginPaise,
    marginBasisPoints: marginBasisPoints(revenuePaise, feeMarginPaise),
    outstandingPaise: Number(raw.outstandingPaise),
  };
}

/**
 * Client-wise payroll profitability (T-905, F-172, D-345 to D-347). Read-only and derived, no table: for
 * one month, per client, the month's issued STAFFING invoices (by `billingMonth`, never placement invoices, D-1125) with their credit and debit notes (D-1132) and the fee the terms promised (D-1132) against what payroll cost for the people deployed
 * there (the cost sheet's rule, shared through `payrollCtes`). The caller's client scope is applied in the
 * one query, so a Manager's totals cover only the clients they run.
 */
@Injectable()
export class PayrollProfitabilityService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: ListPayrollProfitabilityQuery,
  ): Promise<PayrollProfitabilityPage> {
    const { items, total, totals } = await this.read(
      caller,
      query,
      pageArgs(query),
    );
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
   * The month's report as a CSV or Excel file (T-1034, D-490): `read` is the same read as the screen's, with the
   * whole result in one page, so rows and totals are the screen's. Over `COST_SHEET_EXPORT_MAX_ROWS` clients it is
   * a 400, never a cut-short file.
   */
  async export(
    caller: Caller,
    query: ExportPayrollProfitabilityQuery,
  ): Promise<{ fileName: string; type: string; bytes: Buffer }> {
    const { items, total, totals } = await this.read(caller, query, {
      skip: 0,
      take: COST_SHEET_EXPORT_MAX_ROWS + 1,
    });
    if (total > COST_SHEET_EXPORT_MAX_ROWS) {
      throw new BadRequestException(
        `This report has ${total} clients and a file holds at most ${COST_SHEET_EXPORT_MAX_ROWS}. Narrow it with a client or a search.`,
      );
    }
    const base = `payroll-profitability-${query.month}`;
    if (query.format === 'XLSX') {
      return {
        fileName: `${base}.xlsx`,
        type: XLSX_TYPE,
        bytes: payrollProfitabilityXlsx(query.month, items, totals, total),
      };
    }
    return {
      fileName: `${base}.csv`,
      type: 'text/csv; charset=utf-8',
      bytes: Buffer.from(payrollProfitabilityCsv(items, totals, total), 'utf8'),
    };
  }

  /** The one read of the report: the rows for `paging`, and the count and totals over every client the caller may see. */
  private async read(
    caller: Caller,
    query: ListPayrollProfitabilityQuery | ExportPayrollProfitabilityQuery,
    paging: { skip: number; take: number },
  ): Promise<{
    items: PayrollProfitabilityRow[];
    total: number;
    totals: PayrollProfitabilityFigures;
  }> {
    const base = this.scoped(caller, query);
    const { skip, take } = paging;
    const [totals, rows] = await this.prisma.$transaction(async (tx) => {
      const totalRows = await tx.$queryRaw<RawTotals[]>(Prisma.sql`
          ${base}
          SELECT COUNT(*)::int AS "groups",
            COALESCE(SUM("headcount"), 0)::bigint AS "headcount",
            COALESCE(SUM("payslipCount"), 0)::bigint AS "payslipCount",
            COALESCE(SUM("invoicedPaise"), 0)::bigint AS "invoicedPaise",
            COALESCE(SUM("writtenOffPaise"), 0)::bigint AS "writtenOffPaise",
            COALESCE(SUM("noteAdjustmentPaise"), 0)::bigint AS "noteAdjustmentPaise",
            COALESCE(SUM("expectedFeePaise"), 0)::bigint AS "expectedFeePaise",
            COALESCE(SUM("grossPaise"), 0)::bigint AS "grossPaise",
            COALESCE(SUM("benefitsPaise"), 0)::bigint AS "benefitsPaise",
            COALESCE(SUM("adjustmentsPaise"), 0)::bigint AS "adjustmentsPaise",
            COALESCE(SUM("employerCostPaise"), 0)::bigint AS "employerCostPaise",
            COALESCE(SUM("outstandingPaise"), 0)::bigint AS "outstandingPaise",
            COALESCE(SUM("extrasCostPaise"), 0)::bigint AS "extrasCostPaise",
            COALESCE(SUM("extrasBilledPaise"), 0)::bigint AS "extrasBilledPaise"
          FROM grouped`);
      const pageRows = await tx.$queryRaw<RawRow[]>(Prisma.sql`
          ${base}
          SELECT * FROM grouped
          ORDER BY "clientName", "clientId"
          LIMIT ${take} OFFSET ${skip}`);
      return [totalRows[0], pageRows] as const;
    }, READ_TRANSACTION);
    const items: PayrollProfitabilityRow[] = rows.map((row) => ({
      clientId: row.clientId,
      clientName: row.clientName,
      clientCode: Number(row.clientCode),
      sites: row.sites ?? '',
      siteCount: Number(row.siteCount),
      ...profitabilityFigures(row),
    }));
    return {
      items,
      total: Number(totals.groups),
      totals: profitabilityFigures(totals),
    };
  }

  /**
   * The CTEs up to `grouped`: one row per client in the caller's scope that has a deployed person or an
   * issued invoice in the month. The write-off share is `amount x subtotal / total` in `bigint` (D-232).
   */
  private scoped(
    caller: Caller,
    query: ListPayrollProfitabilityQuery | ExportPayrollProfitabilityQuery,
  ): Prisma.Sql {
    const first = toDbDate(`${query.month}-01`);
    const scope = costClientScope(caller);
    const client = query.clientId
      ? Prisma.sql`AND c."id" = ${query.clientId}`
      : Prisma.empty;
    const search = query.q
      ? Prisma.sql`AND c."name" ILIKE ${likePattern(query.q)}`
      : Prisma.empty;
    return Prisma.sql`
      ${payrollCtes(query.month, caller.agencyId)},
      cost AS (
        SELECT m."clientId",
          COUNT(*)::int AS "headcount",
          COUNT(pay."userId")::int AS "payslipCount",
          COUNT(DISTINCT lower(btrim(m."site")))::int AS "siteCount",
          string_agg(DISTINCT btrim(m."site"), ', ' ORDER BY btrim(m."site")) AS "sites",
          COALESCE(SUM(pay."grossPaise"), 0)::bigint AS "grossPaise",
          COALESCE(SUM(pay."earningsPaise" - pay."incentives"), 0)::bigint AS "benefitsPaise",
          COALESCE(SUM(pay."incentives" - pay."unpaidLeavePaise"), 0)::bigint AS "adjustmentsPaise",
          COALESCE(SUM(pay."employerContributionsPaise"), 0)::bigint AS "employerCostPaise"
        FROM main m
        LEFT JOIN pay ON pay."userId" = m."userId"
        GROUP BY m."clientId"
      ),
      rev AS (
        SELECT i."clientId",
          SUM(i."subtotalPaise")::bigint AS "invoicedPaise",
          SUM(i."totalPaise" - i."settledPaise")::bigint AS "outstandingPaise",
          SUM(
            COALESCE((i."staffingBasis"->>'serviceFeePaise')::bigint, 0)
            + COALESCE((i."staffingBasis"->'minimum'->>'commitmentPaise')::bigint, 0)
            + COALESCE((i."staffingBasis"->'minimum'->>'topUpPaise')::bigint, 0)
          )::bigint AS "expectedFeePaise"
        FROM "invoices" i
        WHERE i."status" = 'ISSUED' AND i."kind" = 'STAFFING' AND i."billingMonth" = ${first}::date
        GROUP BY i."clientId"
      ),
      wo AS (
        SELECT i."clientId",
          SUM(w."amountPaise"::bigint * i."subtotalPaise" / NULLIF(i."totalPaise", 0))::bigint AS "writtenOffPaise"
        FROM "invoice_write_offs" w
        JOIN "invoices" i ON i."id" = w."invoiceId"
        WHERE w."status" = 'APPROVED' AND i."status" = 'ISSUED'
          AND i."kind" = 'STAFFING' AND i."billingMonth" = ${first}::date
        GROUP BY i."clientId"
      ),
      nt AS (
        SELECT i."clientId",
          SUM(CASE WHEN n."kind" = 'DEBIT' THEN n."subtotalPaise" ELSE -n."subtotalPaise" END)::bigint AS "noteAdjustmentPaise"
        FROM "invoice_notes" n
        JOIN "invoices" i ON i."id" = n."invoiceId"
        WHERE n."agencyId" = ${caller.agencyId} AND i."status" = 'ISSUED'
          AND i."kind" = 'STAFFING' AND i."billingMonth" = ${first}::date
        GROUP BY i."clientId"
      ),
      ext AS (
        SELECT i."clientId",
          SUM(il."costPaise")::bigint AS "extrasCostPaise",
          SUM(il."feePaise")::bigint AS "extrasBilledPaise"
        FROM "invoice_lines" il
        JOIN "invoices" i ON i."id" = il."invoiceId"
        WHERE i."agencyId" = ${caller.agencyId} AND i."status" = 'ISSUED'
          AND i."kind" = 'STAFFING' AND i."billingMonth" = ${first}::date
          AND il."lineKind" = 'STAFFING_EXTRA' AND il."archivedAt" IS NULL
        GROUP BY i."clientId"
      ),
      grouped AS (
        SELECT c."id" AS "clientId", c."name" AS "clientName", c."code" AS "clientCode",
          COALESCE(cost."sites", '') AS "sites",
          COALESCE(cost."siteCount", 0) AS "siteCount",
          COALESCE(cost."headcount", 0) AS "headcount",
          COALESCE(cost."payslipCount", 0) AS "payslipCount",
          COALESCE(rev."invoicedPaise", 0) AS "invoicedPaise",
          COALESCE(wo."writtenOffPaise", 0) AS "writtenOffPaise",
          COALESCE(nt."noteAdjustmentPaise", 0) AS "noteAdjustmentPaise",
          COALESCE(rev."expectedFeePaise", 0) AS "expectedFeePaise",
          COALESCE(cost."grossPaise", 0) AS "grossPaise",
          COALESCE(cost."benefitsPaise", 0) AS "benefitsPaise",
          COALESCE(cost."adjustmentsPaise", 0) AS "adjustmentsPaise",
          COALESCE(cost."employerCostPaise", 0) AS "employerCostPaise",
          COALESCE(rev."outstandingPaise", 0) AS "outstandingPaise",
          COALESCE(ext."extrasCostPaise", 0) AS "extrasCostPaise",
          COALESCE(ext."extrasBilledPaise", 0) AS "extrasBilledPaise"
        FROM "clients" c
        LEFT JOIN cost ON cost."clientId" = c."id"
        LEFT JOIN rev ON rev."clientId" = c."id"
        LEFT JOIN wo ON wo."clientId" = c."id"
        LEFT JOIN nt ON nt."clientId" = c."id"
        LEFT JOIN ext ON ext."clientId" = c."id"
        WHERE (cost."clientId" IS NOT NULL OR rev."clientId" IS NOT NULL)
          ${scope} ${client} ${search}
      )`;
  }
}
