import { Injectable } from '@nestjs/common';
import { costSheetTotal } from '@fa/shared';
import { monthEndOf, toDbDate } from '../common/date-only.js';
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
import type { ListPayrollProfitabilityQuery } from './dto/list-payroll-profitability.query.js';

/** What the database sends back for a group: sums arrive as bigint or numeric strings. */
interface RawFigures {
  headcount: number | bigint;
  payslipCount: number | bigint;
  invoicedPaise: number | bigint;
  writtenOffPaise: number | bigint;
  grossPaise: number | bigint;
  benefitsPaise: number | bigint;
  adjustmentsPaise: number | bigint;
  employerCostPaise: number | bigint;
  outstandingPaise: number | bigint;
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

/** The pure part: raw sums to the figures a row shows. Revenue is invoiced less written off (D-232). */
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
  const revenuePaise = invoicedPaise - writtenOffPaise;
  const feeMarginPaise = revenuePaise - totalCost;
  return {
    headcount: Number(raw.headcount),
    payslipCount: Number(raw.payslipCount),
    invoicedPaise,
    writtenOffPaise,
    revenuePaise,
    payrollCostPaise: totalCost - employerCostPaise,
    employerCostPaise,
    feeMarginPaise,
    marginBasisPoints: marginBasisPoints(revenuePaise, feeMarginPaise),
    outstandingPaise: Number(raw.outstandingPaise),
  };
}

/**
 * Client-wise payroll profitability (T-905, F-172, D-345 to D-347). Read-only and derived, no table: for
 * one month, per client, the month's issued invoices against what payroll cost for the people deployed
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
    const base = this.scoped(caller, query);
    const { skip, take } = pageArgs(query);
    const [totals, rows] = await this.prisma.$transaction(async (tx) => {
      const totalRows = await tx.$queryRaw<RawTotals[]>(Prisma.sql`
          ${base}
          SELECT COUNT(*)::int AS "groups",
            COALESCE(SUM("headcount"), 0)::bigint AS "headcount",
            COALESCE(SUM("payslipCount"), 0)::bigint AS "payslipCount",
            COALESCE(SUM("invoicedPaise"), 0)::bigint AS "invoicedPaise",
            COALESCE(SUM("writtenOffPaise"), 0)::bigint AS "writtenOffPaise",
            COALESCE(SUM("grossPaise"), 0)::bigint AS "grossPaise",
            COALESCE(SUM("benefitsPaise"), 0)::bigint AS "benefitsPaise",
            COALESCE(SUM("adjustmentsPaise"), 0)::bigint AS "adjustmentsPaise",
            COALESCE(SUM("employerCostPaise"), 0)::bigint AS "employerCostPaise",
            COALESCE(SUM("outstandingPaise"), 0)::bigint AS "outstandingPaise"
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
      page: query.page,
      pageSize: query.pageSize,
      month: query.month,
      totals: profitabilityFigures(totals),
    };
  }

  /**
   * The CTEs up to `grouped`: one row per client in the caller's scope that has a deployed person or an
   * issued invoice in the month. The write-off share is `amount x subtotal / total` in `bigint` (D-232).
   */
  private scoped(
    caller: Caller,
    query: ListPayrollProfitabilityQuery,
  ): Prisma.Sql {
    const first = toDbDate(`${query.month}-01`);
    const last = toDbDate(monthEndOf(`${query.month}-01`));
    const scope = costClientScope(caller);
    const client = query.clientId
      ? Prisma.sql`AND c."id" = ${query.clientId}`
      : Prisma.empty;
    const search = query.q
      ? Prisma.sql`AND c."name" ILIKE ${likePattern(query.q)}`
      : Prisma.empty;
    return Prisma.sql`
      ${payrollCtes(query.month)},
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
          SUM(i."totalPaise" - i."settledPaise")::bigint AS "outstandingPaise"
        FROM "invoices" i
        WHERE i."status" = 'ISSUED' AND i."invoiceDate" BETWEEN ${first}::date AND ${last}::date
        GROUP BY i."clientId"
      ),
      wo AS (
        SELECT i."clientId",
          SUM(w."amountPaise"::bigint * i."subtotalPaise" / NULLIF(i."totalPaise", 0))::bigint AS "writtenOffPaise"
        FROM "invoice_write_offs" w
        JOIN "invoices" i ON i."id" = w."invoiceId"
        WHERE w."status" = 'APPROVED' AND i."status" = 'ISSUED'
          AND i."invoiceDate" BETWEEN ${first}::date AND ${last}::date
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
          COALESCE(cost."grossPaise", 0) AS "grossPaise",
          COALESCE(cost."benefitsPaise", 0) AS "benefitsPaise",
          COALESCE(cost."adjustmentsPaise", 0) AS "adjustmentsPaise",
          COALESCE(cost."employerCostPaise", 0) AS "employerCostPaise",
          COALESCE(rev."outstandingPaise", 0) AS "outstandingPaise"
        FROM "clients" c
        LEFT JOIN cost ON cost."clientId" = c."id"
        LEFT JOIN rev ON rev."clientId" = c."id"
        LEFT JOIN wo ON wo."clientId" = c."id"
        WHERE (cost."clientId" IS NOT NULL OR rev."clientId" IS NOT NULL)
          ${scope} ${client} ${search}
      )`;
  }
}
