import { BadRequestException, Injectable } from '@nestjs/common';
import { COST_SHEET_EXPORT_MAX_ROWS } from '@fa/shared';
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
import type { ExportPayrollFundingQuery } from './dto/export-payroll-funding.query.js';
import type { ListPayrollFundingQuery } from './dto/list-payroll-funding.query.js';
import type {
  PayrollFundingFigures,
  PayrollFundingPage,
  PayrollFundingRow,
} from './dto/payroll-funding.response.js';
import { payrollFundingCsv } from './payroll-funding-export.js';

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
 * sheet's rule through `payrollCtes`) against the money the client has put up: its advance balance as of the end of the month (T-907, T-1161, D-952)
 * and the cash paid plus advance applied to the staffing invoice of that work month. The caller's client scope is
 * applied inside every CTE that reads money. `totals` always cover every client in scope; `shortageOnly` only
 * filters the rows.
 */
@Injectable()
export class PayrollFundingService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: ListPayrollFundingQuery,
  ): Promise<PayrollFundingPage> {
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
   * The month's funding as a CSV (T-1160, D-540): `read` is the same read as the screen's, with the whole result in
   * one page, so rows, totals and order are the screen's. Over `COST_SHEET_EXPORT_MAX_ROWS` clients it is a 400,
   * never a cut-short file.
   */
  async export(
    caller: Caller,
    query: ExportPayrollFundingQuery,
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
    return {
      fileName: `payroll-funding-${query.month}.csv`,
      type: 'text/csv; charset=utf-8',
      bytes: Buffer.from(
        payrollFundingCsv(items, totals, total, query.shortageOnly === true),
        'utf8',
      ),
    };
  }

  /** The one read of the report: the rows for `paging`, and the count and totals over every client the caller may see. */
  private async read(
    caller: Caller,
    query: ListPayrollFundingQuery | ExportPayrollFundingQuery,
    paging: { skip: number; take: number },
  ): Promise<{
    items: PayrollFundingRow[];
    total: number;
    totals: PayrollFundingFigures;
  }> {
    const base = this.scoped(caller, query);
    const { skip, take } = paging;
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
      const only = query.shortageOnly
        ? Prisma.sql`WHERE "shortagePaise" > 0`
        : Prisma.empty;
      const pageRows = await tx.$queryRaw<RawRow[]>(Prisma.sql`
          ${base}
          SELECT *, (CASE WHEN "shortagePaise" > 0 THEN 1 ELSE 0 END)::int AS "shortClients"
          FROM grouped
          ${only}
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
      total: query.shortageOnly
        ? Number(totals.shortClients)
        : Number(totals.groups),
      totals: fundingFigures(totals),
    };
  }

  /**
   * The CTEs up to `grouped`: one row per client in the caller's scope that has a deployed person, an advance
   * balance or an issued invoice in the month. A client with funds and no payroll shows a surplus.
   */
  private scoped(
    caller: Caller,
    query: ListPayrollFundingQuery | ExportPayrollFundingQuery,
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
      ${payrollCtes(query.month, caller.agencyId)},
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
        JOIN "clients" c ON c."id" = d."clientId"
        WHERE d."kind" = 'ADVANCE' AND e."occurredOn" <= ${last}::date ${scope}
        GROUP BY d."clientId"
      ),
      staffing AS (
        SELECT i."id", i."clientId"
        FROM "invoices" i
        JOIN "clients" c ON c."id" = i."clientId"
        WHERE i."status" = 'ISSUED' AND i."kind" = 'STAFFING' AND i."billingMonth" = ${first}::date ${scope}
      ),
      cash AS (
        SELECT s."clientId", SUM(p."amountPaise")::bigint AS "paise"
        FROM staffing s
        JOIN "payments" p ON p."invoiceId" = s."id" AND p."archivedAt" IS NULL AND p."receivedOn" <= ${last}::date
        GROUP BY s."clientId"
      ),
      applied AS (
        SELECT s."clientId", (-SUM(e."deltaPaise"))::bigint AS "paise"
        FROM staffing s
        JOIN "client_deposit_entries" e ON e."invoiceId" = s."id" AND e."kind" IN ('OFFSET', 'REVERSAL') AND e."occurredOn" <= ${last}::date
        GROUP BY s."clientId"
      ),
      rev AS (
        SELECT c."id" AS "clientId", (COALESCE(cash."paise", 0) + COALESCE(applied."paise", 0))::bigint AS "prefundedPaise"
        FROM "clients" c
        LEFT JOIN cash ON cash."clientId" = c."id"
        LEFT JOIN applied ON applied."clientId" = c."id"
        WHERE cash."clientId" IS NOT NULL OR applied."clientId" IS NOT NULL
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
      )`;
  }
}
