import { Injectable } from '@nestjs/common';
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
import type { ListPayrollFundingQuery } from './dto/list-payroll-funding.query.js';
import type {
  PayrollFundingFigures,
  PayrollFundingPage,
  PayrollFundingRow,
} from './dto/payroll-funding.response.js';

/** What the database sends back: sums arrive as bigint or numbers. */
interface RawFigures {
  headcount: number | bigint;
  payslipCount: number | bigint;
  netPayPaise: number | bigint;
  employerCostPaise: number | bigint;
  advanceBalancePaise: number | bigint;
  prefundedPaise: number | bigint;
  shortagePaise: number | bigint;
  surplusPaise: number | bigint;
  disbursedPaise: number | bigint;
  exposurePaise: number | bigint;
  shortClients: number | bigint;
}

interface RawRow extends RawFigures {
  clientId: string;
  clientName: string;
  clientCode: number;
}

interface RawTotals extends RawFigures {
  groups: number | bigint;
}

/**
 * The pure part: raw sums to the figures a row shows. Shortage, surplus and exposure are worked out per client in
 * SQL (a client's surplus never covers another's shortage), so totals add the rows' own values (D-376).
 */
export function fundingFigures(raw: RawFigures): PayrollFundingFigures {
  const netPayPaise = Number(raw.netPayPaise);
  const employerCostPaise = Number(raw.employerCostPaise);
  const advanceBalancePaise = Number(raw.advanceBalancePaise);
  const prefundedPaise = Number(raw.prefundedPaise);
  return {
    headcount: Number(raw.headcount),
    payslipCount: Number(raw.payslipCount),
    netPayPaise,
    employerCostPaise,
    requiredPaise: netPayPaise + employerCostPaise,
    advanceBalancePaise,
    prefundedPaise,
    fundsPaise: advanceBalancePaise + prefundedPaise,
    shortagePaise: Number(raw.shortagePaise),
    surplusPaise: Number(raw.surplusPaise),
    disbursedPaise: Number(raw.disbursedPaise),
    exposurePaise: Number(raw.exposurePaise),
    shortClients: Number(raw.shortClients),
  };
}

/**
 * Payroll funding and advance tracker (T-903, F-170, D-375 to D-377). Read-only and derived, no table: for one
 * month, per client, what payroll needs (net pay and employer contributions of the payslips in force, by the cost
 * sheet's rule through `payrollCtes`) against the money the client has put up (its advance balance, T-907, and
 * what was received on the month's invoices). The caller's client scope is applied in the one query.
 */
@Injectable()
export class PayrollFundingService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: ListPayrollFundingQuery,
  ): Promise<PayrollFundingPage> {
    const base = this.scoped(caller, query);
    const { skip, take } = pageArgs(query);
    const [totals, rows] = await this.prisma.$transaction(async (tx) => {
      const totalRows = await tx.$queryRaw<RawTotals[]>(Prisma.sql`
          ${base}
          SELECT COUNT(*)::int AS "groups",
            COALESCE(SUM("headcount"), 0)::bigint AS "headcount",
            COALESCE(SUM("payslipCount"), 0)::bigint AS "payslipCount",
            COALESCE(SUM("netPayPaise"), 0)::bigint AS "netPayPaise",
            COALESCE(SUM("employerCostPaise"), 0)::bigint AS "employerCostPaise",
            COALESCE(SUM("advanceBalancePaise"), 0)::bigint AS "advanceBalancePaise",
            COALESCE(SUM("prefundedPaise"), 0)::bigint AS "prefundedPaise",
            COALESCE(SUM("shortagePaise"), 0)::bigint AS "shortagePaise",
            COALESCE(SUM("surplusPaise"), 0)::bigint AS "surplusPaise",
            COALESCE(SUM("disbursedPaise"), 0)::bigint AS "disbursedPaise",
            COALESCE(SUM("exposurePaise"), 0)::bigint AS "exposurePaise",
            COUNT(*) FILTER (WHERE "shortagePaise" > 0)::int AS "shortClients"
          FROM grouped`);
      const pageRows = await tx.$queryRaw<RawRow[]>(Prisma.sql`
          ${base}
          SELECT *, (CASE WHEN "shortagePaise" > 0 THEN 1 ELSE 0 END)::int AS "shortClients"
          FROM grouped
          ORDER BY "shortagePaise" DESC, "clientName", "clientId"
          LIMIT ${take} OFFSET ${skip}`);
      return [totalRows[0], pageRows] as const;
    }, READ_TRANSACTION);
    const items: PayrollFundingRow[] = rows.map((row) => ({
      clientId: row.clientId,
      clientName: row.clientName,
      clientCode: Number(row.clientCode),
      ...fundingFigures(row),
    }));
    return {
      items,
      total: Number(totals.groups),
      page: query.page,
      pageSize: query.pageSize,
      month: query.month,
      totals: fundingFigures(totals),
    };
  }

  /**
   * The CTEs up to `grouped`: one row per client in the caller's scope that has a deployed person, an advance
   * balance or an issued invoice in the month. A client with funds and no payroll shows a surplus.
   */
  private scoped(caller: Caller, query: ListPayrollFundingQuery): Prisma.Sql {
    const first = toDbDate(`${query.month}-01`);
    const last = toDbDate(monthEndOf(`${query.month}-01`));
    const scope = costClientScope(caller);
    const client = query.clientId
      ? Prisma.sql`AND c."id" = ${query.clientId}`
      : Prisma.empty;
    const search = query.q
      ? Prisma.sql`AND c."name" ILIKE ${likePattern(query.q)}`
      : Prisma.empty;
    const short = query.shortageOnly
      ? Prisma.sql`WHERE f."netPayPaise" + f."employerCostPaise" > f."advanceBalancePaise" + f."prefundedPaise"`
      : Prisma.empty;
    return Prisma.sql`
      ${payrollCtes(query.month)},
      need AS (
        SELECT m."clientId",
          COUNT(*)::int AS "headcount",
          COUNT(pay."userId")::int AS "payslipCount",
          COALESCE(SUM(pay."grossPaise" + pay."earningsPaise" - pay."unpaidLeavePaise" - pay."deductionsPaise"), 0)::bigint AS "netPayPaise",
          COALESCE(SUM(pay."employerContributionsPaise"), 0)::bigint AS "employerCostPaise",
          COALESCE(SUM(pay."disbursedPaise"), 0)::bigint AS "disbursedPaise"
        FROM main m
        LEFT JOIN pay ON pay."userId" = m."userId"
        GROUP BY m."clientId"
      ),
      adv AS (
        SELECT d."clientId", SUM(e."deltaPaise")::bigint AS "advanceBalancePaise"
        FROM "client_deposits" d
        JOIN "client_deposit_entries" e ON e."depositId" = d."id"
        WHERE d."kind" = 'ADVANCE'
        GROUP BY d."clientId"
      ),
      rev AS (
        SELECT i."clientId", SUM(i."settledPaise")::bigint AS "prefundedPaise"
        FROM "invoices" i
        WHERE i."status" = 'ISSUED' AND i."invoiceDate" BETWEEN ${first}::date AND ${last}::date
        GROUP BY i."clientId"
      ),
      merged AS (
        SELECT c."id" AS "clientId", c."name" AS "clientName", c."code" AS "clientCode",
          COALESCE(need."headcount", 0) AS "headcount",
          COALESCE(need."payslipCount", 0) AS "payslipCount",
          COALESCE(need."netPayPaise", 0) AS "netPayPaise",
          COALESCE(need."employerCostPaise", 0) AS "employerCostPaise",
          COALESCE(adv."advanceBalancePaise", 0) AS "advanceBalancePaise",
          COALESCE(rev."prefundedPaise", 0) AS "prefundedPaise",
          COALESCE(need."disbursedPaise", 0) AS "disbursedPaise"
        FROM "clients" c
        LEFT JOIN need ON need."clientId" = c."id"
        LEFT JOIN adv ON adv."clientId" = c."id"
        LEFT JOIN rev ON rev."clientId" = c."id"
        WHERE (need."clientId" IS NOT NULL OR COALESCE(adv."advanceBalancePaise", 0) <> 0
            OR COALESCE(rev."prefundedPaise", 0) <> 0)
          ${scope} ${client} ${search}
      ),
      grouped AS (
        SELECT f.*,
          GREATEST(f."netPayPaise" + f."employerCostPaise" - f."advanceBalancePaise" - f."prefundedPaise", 0)::bigint AS "shortagePaise",
          GREATEST(f."advanceBalancePaise" + f."prefundedPaise" - f."netPayPaise" - f."employerCostPaise", 0)::bigint AS "surplusPaise",
          GREATEST(f."disbursedPaise" - f."advanceBalancePaise" - f."prefundedPaise", 0)::bigint AS "exposurePaise"
        FROM merged f
        ${short}
      )`;
  }
}
