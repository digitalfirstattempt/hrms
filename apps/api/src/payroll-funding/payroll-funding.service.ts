import { BadRequestException, Injectable } from '@nestjs/common';
import { COST_SHEET_EXPORT_MAX_ROWS, fundingPayoutDay } from '@fa/shared';
import { fromDbDate, indiaDay } from '../common/date-only.js';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import { pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import {
  peopleOf,
  SPLIT_PEOPLE,
  type Caller,
  type RawPeople,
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
import { payrollFundingCtes } from './payroll-funding-sql.js';

/** What the database sends back: sums arrive as bigint or numbers. */
interface RawFigures extends RawPeople {
  netPayPaise: number | bigint;
  employerCostPaise: number | bigint;
  settlementNetPaise: number | bigint;
  advanceBalancePaise: number | bigint;
  prefundedPaise: number | bigint;
  shortagePaise: number | bigint;
  surplusPaise: number | bigint;
  disbursedPaise: number | bigint;
  exposurePaise: number | bigint;
  shortClients: number | bigint;
  promisedPaise: number | bigint;
  expectedPaise: number | bigint;
  uncoveredPaise: number | bigint;
}

interface RawRow extends RawFigures {
  clientId: string;
  clientName: string;
  clientCode: number;
  nextPromiseOn: Date | null;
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
  const settlementNetPaise = Number(raw.settlementNetPaise);
  const advanceBalancePaise = Number(raw.advanceBalancePaise);
  const prefundedPaise = Number(raw.prefundedPaise);
  return {
    ...peopleOf(raw),
    netPayPaise,
    employerCostPaise,
    settlementNetPaise,
    requiredPaise: netPayPaise + employerCostPaise + settlementNetPaise,
    advanceBalancePaise,
    prefundedPaise,
    fundsPaise: advanceBalancePaise + prefundedPaise,
    shortagePaise: Number(raw.shortagePaise),
    surplusPaise: Number(raw.surplusPaise),
    disbursedPaise: Number(raw.disbursedPaise),
    exposurePaise: Number(raw.exposurePaise),
    shortClients: Number(raw.shortClients),
    promisedPaise: Number(raw.promisedPaise),
    expectedPaise: Number(raw.expectedPaise),
    uncoveredPaise: Number(raw.uncoveredPaise),
  };
}

/**
 * Payroll funding and advance tracker (T-903, F-170, D-375 to D-377). Read-only and derived, no table: for one
 * month, per client, what payroll needs (net pay and employer contributions of the payslips in force and the net of
 * the approved final settlements, by the cost sheet's rule through `payrollSplitCtes`, D-22508b) against the money the client has put up: its advance balance as of the end of the month (T-907, T-1161, D-952)
 * and the cash paid plus advance applied to the staffing invoice of that work month. The caller's client scope is
 * applied inside every CTE that reads money. `totals` always cover every client in scope; `shortageOnly` only
 * filters the rows.
 */
@Injectable()
export class PayrollFundingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
  ) {}

  async list(
    caller: Caller,
    query: ListPayrollFundingQuery,
  ): Promise<PayrollFundingPage> {
    const { items, total, totals } = await this.read(
      caller,
      query,
      pageArgs(query),
    );
    const [payoutDay, alertDays] = await Promise.all([
      this.settings.get('payroll.fundingPayoutDay', caller.agencyId),
      this.settings.get('payroll.fundingAlertDays', caller.agencyId),
    ]);
    return {
      payoutOn: fundingPayoutDay(query.month, payoutDay),
      alertDays,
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
    const payoutDay = await this.settings.get(
      'payroll.fundingPayoutDay',
      caller.agencyId,
    );
    const base = payrollFundingCtes(caller, {
      month: query.month,
      clientId: query.clientId,
      q: query.q,
      today: indiaDay(new Date()),
      payoutDay,
    });
    const { skip, take } = paging;
    const [totals, rows] = await this.prisma.$transaction(async (tx) => {
      const totalRows = await tx.$queryRaw<RawTotals[]>(Prisma.sql`
          ${base}
          SELECT money.*, people.*
          FROM (SELECT COUNT(*)::int AS "groups",
            COALESCE(SUM("netPayPaise"), 0)::bigint AS "netPayPaise",
            COALESCE(SUM("employerCostPaise"), 0)::bigint AS "employerCostPaise",
            COALESCE(SUM("settlementNetPaise"), 0)::bigint AS "settlementNetPaise",
            COALESCE(SUM("advanceBalancePaise"), 0)::bigint AS "advanceBalancePaise",
            COALESCE(SUM("prefundedPaise"), 0)::bigint AS "prefundedPaise",
            COALESCE(SUM("shortagePaise"), 0)::bigint AS "shortagePaise",
            COALESCE(SUM("surplusPaise"), 0)::bigint AS "surplusPaise",
            COALESCE(SUM("disbursedPaise"), 0)::bigint AS "disbursedPaise",
            COALESCE(SUM("exposurePaise"), 0)::bigint AS "exposurePaise",
            COALESCE(SUM("promisedPaise"), 0)::bigint AS "promisedPaise",
            COALESCE(SUM("expectedPaise"), 0)::bigint AS "expectedPaise",
            COALESCE(SUM("uncoveredPaise"), 0)::bigint AS "uncoveredPaise",
            COUNT(*) FILTER (WHERE "shortagePaise" > 0)::int AS "shortClients"
          FROM grouped) money
          CROSS JOIN (
            SELECT ${SPLIT_PEOPLE}
            FROM split s WHERE s."clientId" IN (SELECT "clientId" FROM grouped)
          ) people`);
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
      nextPromiseOn: row.nextPromiseOn ? fromDbDate(row.nextPromiseOn) : null,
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
}
