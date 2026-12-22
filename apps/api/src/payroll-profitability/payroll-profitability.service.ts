import { BadRequestException, Injectable } from '@nestjs/common';
import {
  COST_SHEET_EXPORT_MAX_ROWS,
  NO_SITE_LABEL,
  costSheetTotal,
} from '@fa/shared';
import { toDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import {
  costClientScope,
  likePattern,
  payrollSplitCtes,
  peopleOf,
  SPLIT_MONEY,
  SPLIT_PEOPLE,
  type Caller,
  type RawPeople,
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
interface RawFigures extends RawPeople {
  invoicedPaise: number | bigint;
  writtenOffPaise: number | bigint;
  noteAdjustmentPaise: number | bigint;
  expectedFeePaise: number | bigint;
  grossPaise: number | bigint;
  benefitsPaise: number | bigint;
  adjustmentsPaise: number | bigint;
  employerContributionsPaise: number | bigint;
  settlementPaise: number | bigint;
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
  site?: string | null;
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
  const employerCostPaise = Number(raw.employerContributionsPaise);
  const settlementPaise = Number(raw.settlementPaise);
  const totalCost = costSheetTotal({
    grossPaise: Number(raw.grossPaise),
    benefitsPaise: Number(raw.benefitsPaise),
    adjustmentsPaise: Number(raw.adjustmentsPaise),
    employerContributionsPaise: employerCostPaise,
    settlementPaise,
  });
  const noteAdjustmentPaise = Number(raw.noteAdjustmentPaise);
  const revenuePaise = invoicedPaise + noteAdjustmentPaise - writtenOffPaise;
  const extrasCostPaise = Number(raw.extrasCostPaise);
  const extrasMarkupPaise = Number(raw.extrasBilledPaise) - extrasCostPaise;
  const feeMarginPaise = revenuePaise - totalCost - extrasCostPaise;
  return {
    ...peopleOf(raw),
    invoicedPaise,
    writtenOffPaise,
    noteAdjustmentPaise,
    expectedFeePaise: Number(raw.expectedFeePaise),
    revenuePaise,
    payrollCostPaise: totalCost - employerCostPaise - settlementPaise,
    employerCostPaise,
    settlementPaise,
    totalCostPaise: totalCost,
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
 * there (the cost sheet's split and settlements, D-22508b, shared through `payrollSplitCtes`). The caller's client scope is applied in the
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
   * whole result in one page, so rows and totals are the screen's. `bySite` gives the rows of the
   * By site view (D-22508b). Over `COST_SHEET_EXPORT_MAX_ROWS` rows it is a 400, never a cut-short file.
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
        `This report has ${total} ${query.bySite ? 'client sites' : 'clients'} and a file holds at most ${COST_SHEET_EXPORT_MAX_ROWS}. Narrow it with a client or a search.`,
      );
    }
    const base = `payroll-profitability-${query.bySite ? 'by-site-' : ''}${query.month}`;
    if (query.format === 'XLSX') {
      return {
        fileName: `${base}.xlsx`,
        type: XLSX_TYPE,
        bytes: payrollProfitabilityXlsx(
          query.month,
          items,
          totals,
          total,
          query.bySite === true,
        ),
      };
    }
    return {
      fileName: `${base}.csv`,
      type: 'text/csv; charset=utf-8',
      bytes: Buffer.from(
        payrollProfitabilityCsv(items, totals, total, query.bySite === true),
        'utf8',
      ),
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
    const bySite = query.bySite === true;
    const base = bySite
      ? this.scopedBySite(caller, query)
      : this.scoped(caller, query);
    const { skip, take } = paging;
    const [totals, rows] = await this.prisma.$transaction(async (tx) => {
      const totalRows = await tx.$queryRaw<RawTotals[]>(Prisma.sql`
          ${base}
          SELECT money.*, people.*
          FROM (SELECT COUNT(*)::int AS "groups",
            COALESCE(SUM("invoicedPaise"), 0)::bigint AS "invoicedPaise",
            COALESCE(SUM("writtenOffPaise"), 0)::bigint AS "writtenOffPaise",
            COALESCE(SUM("noteAdjustmentPaise"), 0)::bigint AS "noteAdjustmentPaise",
            COALESCE(SUM("expectedFeePaise"), 0)::bigint AS "expectedFeePaise",
            COALESCE(SUM("grossPaise"), 0)::bigint AS "grossPaise",
            COALESCE(SUM("benefitsPaise"), 0)::bigint AS "benefitsPaise",
            COALESCE(SUM("adjustmentsPaise"), 0)::bigint AS "adjustmentsPaise",
            COALESCE(SUM("employerContributionsPaise"), 0)::bigint AS "employerContributionsPaise",
            COALESCE(SUM("settlementPaise"), 0)::bigint AS "settlementPaise",
            COALESCE(SUM("outstandingPaise"), 0)::bigint AS "outstandingPaise",
            COALESCE(SUM("extrasCostPaise"), 0)::bigint AS "extrasCostPaise",
            COALESCE(SUM("extrasBilledPaise"), 0)::bigint AS "extrasBilledPaise"
          FROM grouped) money
          CROSS JOIN (
            SELECT ${SPLIT_PEOPLE}
            FROM split s WHERE s."clientId" IN (SELECT "clientId" FROM grouped)
          ) people`);
      const pageRows = await tx.$queryRaw<RawRow[]>(Prisma.sql`
          ${base}
          SELECT * FROM grouped
          ORDER BY "clientName", "clientId", ("siteKey" = ''), "siteKey"
          LIMIT ${take} OFFSET ${skip}`);
      return [totalRows[0], pageRows] as const;
    }, READ_TRANSACTION);
    const items: PayrollProfitabilityRow[] = rows.map((row) => ({
      clientId: row.clientId,
      clientName: row.clientName,
      clientCode: Number(row.clientCode),
      sites: row.sites ?? '',
      siteCount: Number(row.siteCount),
      site: bySite ? (row.site ?? '') : null,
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
      ${payrollSplitCtes(query.month, caller.agencyId)},
      cost AS (
        SELECT s."clientId",
          COUNT(DISTINCT lower(btrim(s."site")))::int AS "siteCount",
          string_agg(DISTINCT btrim(s."site"), ', ' ORDER BY btrim(s."site")) AS "sites",
          ${SPLIT_PEOPLE},
          ${SPLIT_MONEY}
        FROM split s
        GROUP BY s."clientId"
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
          '' AS "siteKey",
          COALESCE(cost."sites", '') AS "sites",
          COALESCE(cost."siteCount", 0) AS "siteCount",
          COALESCE(cost."headcount", 0) AS "headcount",
          COALESCE(cost."payslipCount", 0) AS "payslipCount",
          COALESCE(cost."settlementCount", 0) AS "settlementCount",
          COALESCE(cost."weeklyCount", 0) AS "weeklyCount",
          COALESCE(cost."unpaidCount", 0) AS "unpaidCount",
          COALESCE(rev."invoicedPaise", 0) AS "invoicedPaise",
          COALESCE(wo."writtenOffPaise", 0) AS "writtenOffPaise",
          COALESCE(nt."noteAdjustmentPaise", 0) AS "noteAdjustmentPaise",
          COALESCE(rev."expectedFeePaise", 0) AS "expectedFeePaise",
          COALESCE(cost."grossPaise", 0) AS "grossPaise",
          COALESCE(cost."benefitsPaise", 0) AS "benefitsPaise",
          COALESCE(cost."adjustmentsPaise", 0) AS "adjustmentsPaise",
          COALESCE(cost."employerContributionsPaise", 0) AS "employerContributionsPaise",
          COALESCE(cost."settlementPaise", 0) AS "settlementPaise",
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

  /**
   * The same CTEs as `scoped`, one row per client and site (T-1035, D-1150). Cost follows the
   * site of each deployment. Revenue follows the invoice: one raised for a site goes to that site; one for every site is
   * split by its lines' sites (the remainder, such as a minimum top-up or an adjustment, is the `''` row). The
   * invoice-level amounts (outstanding, expected fee, write-offs, notes) are shared in proportion to each site's
   * share of the subtotal, rounding down, the leftover paise on the biggest site, so the rows add up to the
   * client's figures exactly. The site key is `siteKeyOf` in SQL.
   */
  private scopedBySite(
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
    // A shipped constant, inlined so the SELECT and GROUP BY texts of the key are identical.
    const none = Prisma.raw(`'${NO_SITE_LABEL.replaceAll("'", "''")}'`);
    // siteKeyOf: trim, collapse inner spaces, lower case; empty is the no-site label.
    const key = (col: Prisma.Sql) =>
      Prisma.sql`COALESCE(NULLIF(lower(regexp_replace(btrim(${col}), '\\s+', ' ', 'g')), ''), lower(${none}))`;
    const dep = key(Prisma.sql`s."site"`);
    const lineKey = key(Prisma.sql`il."site"`);
    const invKey = key(Prisma.sql`inv."site"`);
    return Prisma.sql`
      ${payrollSplitCtes(query.month, caller.agencyId)},
      site_cost AS (
        SELECT s."clientId", ${dep} AS "siteKey",
          COALESCE(NULLIF(MIN(btrim(s."site")), ''), ${none}) AS "site",
          ${SPLIT_PEOPLE},
          ${SPLIT_MONEY}
        FROM split s
        GROUP BY s."clientId", ${dep}
      ),
      inv AS (
        SELECT i."id", i."clientId", i."site", i."siteKey" AS "invSiteKey", i."subtotalPaise",
          (i."totalPaise" - i."settledPaise")::bigint AS "outstanding",
          (
            COALESCE((i."staffingBasis"->>'serviceFeePaise')::bigint, 0)
            + COALESCE((i."staffingBasis"->'minimum'->>'commitmentPaise')::bigint, 0)
            + COALESCE((i."staffingBasis"->'minimum'->>'topUpPaise')::bigint, 0)
          )::bigint AS "expected",
          COALESCE((
            SELECT SUM(w."amountPaise"::bigint * i."subtotalPaise" / NULLIF(i."totalPaise", 0))
            FROM "invoice_write_offs" w
            WHERE w."invoiceId" = i."id" AND w."status" = 'APPROVED'
          ), 0)::bigint AS "writtenOff",
          COALESCE((
            SELECT SUM(CASE WHEN n."kind" = 'DEBIT' THEN n."subtotalPaise" ELSE -n."subtotalPaise" END)
            FROM "invoice_notes" n
            WHERE n."invoiceId" = i."id" AND n."agencyId" = ${caller.agencyId}
          ), 0)::bigint AS "notes",
          COALESCE((
            SELECT SUM(il."costPaise") FROM "invoice_lines" il
            WHERE il."invoiceId" = i."id" AND il."lineKind" = 'STAFFING_EXTRA' AND il."archivedAt" IS NULL
          ), 0)::bigint AS "extrasCost",
          COALESCE((
            SELECT SUM(il."feePaise") FROM "invoice_lines" il
            WHERE il."invoiceId" = i."id" AND il."lineKind" = 'STAFFING_EXTRA' AND il."archivedAt" IS NULL
          ), 0)::bigint AS "extrasBilled"
        FROM "invoices" i
        WHERE i."agencyId" = ${caller.agencyId} AND i."status" = 'ISSUED' AND i."kind" = 'STAFFING'
          AND i."billingMonth" = ${first}::date
      ),
      line_site AS (
        SELECT il."invoiceId", ${lineKey} AS "siteKey", MIN(btrim(il."site")) AS "site",
          SUM(il."feePaise")::bigint AS "invoiced",
          COALESCE(SUM(CASE WHEN il."lineKind" = 'STAFFING_EXTRA' THEN il."costPaise" END), 0)::bigint AS "extrasCost",
          COALESCE(SUM(CASE WHEN il."lineKind" = 'STAFFING_EXTRA' THEN il."feePaise" END), 0)::bigint AS "extrasBilled"
        FROM "invoice_lines" il
        JOIN inv ON inv."id" = il."invoiceId" AND inv."invSiteKey" = ''
        WHERE il."archivedAt" IS NULL AND btrim(COALESCE(il."site", '')) <> ''
        GROUP BY il."invoiceId", ${lineKey}
      ),
      parts AS (
        SELECT inv."id" AS "invoiceId", ${invKey} AS "siteKey",
          COALESCE(NULLIF(btrim(inv."site"), ''), ${none}) AS "site",
          inv."subtotalPaise"::bigint AS "invoiced", inv."extrasCost", inv."extrasBilled"
        FROM inv WHERE inv."invSiteKey" <> ''
        UNION ALL
        SELECT ls."invoiceId", ls."siteKey", ls."site", ls."invoiced", ls."extrasCost", ls."extrasBilled"
        FROM line_site ls
        UNION ALL
        SELECT inv."id", '', '',
          inv."subtotalPaise" - COALESCE(SUM(ls."invoiced"), 0),
          inv."extrasCost" - COALESCE(SUM(ls."extrasCost"), 0),
          inv."extrasBilled" - COALESCE(SUM(ls."extrasBilled"), 0)
        FROM inv LEFT JOIN line_site ls ON ls."invoiceId" = inv."id"
        WHERE inv."invSiteKey" = ''
        GROUP BY inv."id", inv."subtotalPaise", inv."extrasCost", inv."extrasBilled"
        HAVING COUNT(ls."invoiceId") = 0
          OR inv."subtotalPaise" - COALESCE(SUM(ls."invoiced"), 0) <> 0
          OR inv."extrasCost" - COALESCE(SUM(ls."extrasCost"), 0) <> 0
          OR inv."extrasBilled" - COALESCE(SUM(ls."extrasBilled"), 0) <> 0
      ),
      shared AS (
        SELECT inv."clientId", p."invoiceId", p."siteKey", p."site", p."invoiced", p."extrasCost", p."extrasBilled",
          ROW_NUMBER() OVER (PARTITION BY p."invoiceId" ORDER BY p."invoiced" DESC, p."siteKey") AS "rank",
          COALESCE(inv."outstanding" * p."invoiced" / NULLIF(inv."subtotalPaise", 0), 0) AS "outstanding",
          COALESCE(inv."expected" * p."invoiced" / NULLIF(inv."subtotalPaise", 0), 0) AS "expected",
          COALESCE(inv."writtenOff" * p."invoiced" / NULLIF(inv."subtotalPaise", 0), 0) AS "writtenOff",
          COALESCE(inv."notes" * p."invoiced" / NULLIF(inv."subtotalPaise", 0), 0) AS "notes",
          inv."outstanding" AS "outstandingAll", inv."expected" AS "expectedAll",
          inv."writtenOff" AS "writtenOffAll", inv."notes" AS "notesAll"
        FROM parts p JOIN inv ON inv."id" = p."invoiceId"
      ),
      fixed AS (
        SELECT sh.*,
          sh."outstanding" + CASE WHEN sh."rank" = 1 THEN sh."outstandingAll" - SUM(sh."outstanding") OVER w ELSE 0 END AS "outstandingPaise",
          sh."expected" + CASE WHEN sh."rank" = 1 THEN sh."expectedAll" - SUM(sh."expected") OVER w ELSE 0 END AS "expectedFeePaise",
          sh."writtenOff" + CASE WHEN sh."rank" = 1 THEN sh."writtenOffAll" - SUM(sh."writtenOff") OVER w ELSE 0 END AS "writtenOffPaise",
          sh."notes" + CASE WHEN sh."rank" = 1 THEN sh."notesAll" - SUM(sh."notes") OVER w ELSE 0 END AS "noteAdjustmentPaise"
        FROM shared sh
        WINDOW w AS (PARTITION BY sh."invoiceId")
      ),
      site_rev AS (
        SELECT f."clientId", f."siteKey", MIN(NULLIF(f."site", '')) AS "site",
          SUM(f."invoiced")::bigint AS "invoicedPaise",
          SUM(f."writtenOffPaise")::bigint AS "writtenOffPaise",
          SUM(f."noteAdjustmentPaise")::bigint AS "noteAdjustmentPaise",
          SUM(f."expectedFeePaise")::bigint AS "expectedFeePaise",
          SUM(f."outstandingPaise")::bigint AS "outstandingPaise",
          SUM(f."extrasCost")::bigint AS "extrasCostPaise",
          SUM(f."extrasBilled")::bigint AS "extrasBilledPaise"
        FROM fixed f
        GROUP BY f."clientId", f."siteKey"
      ),
      keys AS (
        SELECT "clientId", "siteKey" FROM site_cost
        UNION
        SELECT "clientId", "siteKey" FROM site_rev
      ),
      grouped AS (
        SELECT c."id" AS "clientId", c."name" AS "clientName", c."code" AS "clientCode",
          k."siteKey" AS "siteKey",
          COALESCE(site_cost."site", site_rev."site", '') AS "site",
          COALESCE(site_cost."site", site_rev."site", '') AS "sites",
          1 AS "siteCount",
          COALESCE(site_cost."headcount", 0) AS "headcount",
          COALESCE(site_cost."payslipCount", 0) AS "payslipCount",
          COALESCE(site_cost."settlementCount", 0) AS "settlementCount",
          COALESCE(site_cost."weeklyCount", 0) AS "weeklyCount",
          COALESCE(site_cost."unpaidCount", 0) AS "unpaidCount",
          COALESCE(site_rev."invoicedPaise", 0) AS "invoicedPaise",
          COALESCE(site_rev."writtenOffPaise", 0) AS "writtenOffPaise",
          COALESCE(site_rev."noteAdjustmentPaise", 0) AS "noteAdjustmentPaise",
          COALESCE(site_rev."expectedFeePaise", 0) AS "expectedFeePaise",
          COALESCE(site_cost."grossPaise", 0) AS "grossPaise",
          COALESCE(site_cost."benefitsPaise", 0) AS "benefitsPaise",
          COALESCE(site_cost."adjustmentsPaise", 0) AS "adjustmentsPaise",
          COALESCE(site_cost."employerContributionsPaise", 0) AS "employerContributionsPaise",
          COALESCE(site_cost."settlementPaise", 0) AS "settlementPaise",
          COALESCE(site_rev."outstandingPaise", 0) AS "outstandingPaise",
          COALESCE(site_rev."extrasCostPaise", 0) AS "extrasCostPaise",
          COALESCE(site_rev."extrasBilledPaise", 0) AS "extrasBilledPaise"
        FROM keys k
        JOIN "clients" c ON c."id" = k."clientId"
        LEFT JOIN site_cost ON site_cost."clientId" = k."clientId" AND site_cost."siteKey" = k."siteKey"
        LEFT JOIN site_rev ON site_rev."clientId" = k."clientId" AND site_rev."siteKey" = k."siteKey"
        WHERE TRUE ${scope} ${client} ${search}
      )`;
  }
}
