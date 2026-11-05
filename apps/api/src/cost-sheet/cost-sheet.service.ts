import { ForbiddenException, Injectable } from '@nestjs/common';
import { costSheetTotal } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { monthEndOf, toDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CostSheetFigures,
  CostSheetPage,
  CostSheetRow,
} from './dto/cost-sheet.response.js';
import type { ListCostSheetQuery } from './dto/list-cost-sheet.query.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId'>;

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

/** `LIKE` text for a search: `%`, `_` and `\` in what the user typed match themselves. */
export function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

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
    const base = this.scoped(caller, query);
    const { skip, take } = pageArgs(query);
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
      page: query.page,
      pageSize: query.pageSize,
      month: query.month,
      totals: figures(totals),
    };
  }

  /** Owner and Accounts see every client, a Manager the ones they run; any other role is refused. */
  private clientScope(caller: Caller): Prisma.Sql {
    switch (caller.role) {
      case 'BOSS':
      case 'ACCOUNTS':
        return Prisma.empty;
      case 'MANAGER':
        return Prisma.sql`AND c."managerId" = ${caller.id}`;
      default:
        throw new ForbiddenException('You do not have permission to do this.');
    }
  }

  /** The CTEs up to `grouped`: one row per client and site the caller may see. */
  private scoped(caller: Caller, query: ListCostSheetQuery): Prisma.Sql {
    const first = toDbDate(`${query.month}-01`);
    const last = toDbDate(monthEndOf(`${query.month}-01`));
    // Same rule as `deploymentClientScope`: Owner and Accounts all, a Manager the clients they run.
    const scope = this.clientScope(caller);
    const client = query.clientId
      ? Prisma.sql`AND c."id" = ${query.clientId}`
      : Prisma.empty;
    const search = query.q
      ? Prisma.sql`AND (c."name" ILIKE ${likePattern(query.q)} OR m."site" ILIKE ${likePattern(query.q)})`
      : Prisma.empty;
    return Prisma.sql`
      WITH dep AS (
        SELECT d."id", d."userId", d."clientId", d."site", d."startsOn",
          (LEAST(COALESCE(d."endsOn", ${last}::date), ${last}::date)
            - GREATEST(d."startsOn", ${first}::date) + 1) AS "days"
        FROM "employee_deployments" d
        WHERE d."startsOn" <= ${last}::date
          AND (d."endsOn" IS NULL OR d."endsOn" >= ${first}::date)
      ),
      main AS (
        SELECT DISTINCT ON ("userId") *
        FROM dep
        ORDER BY "userId", "days" DESC, "startsOn" DESC, "id"
      ),
      pay AS (
        SELECT p."userId", p."grossPaise", p."earningsPaise", p."unpaidLeavePaise",
          p."employerContributionsPaise",
          COALESCE((
            SELECT SUM(e."amountPaise") FROM "payslip_earnings" e
            WHERE e."payslipId" = p."id" AND e."componentId" IS NULL
          ), 0) AS "incentives"
        FROM "payslips" p
        WHERE p."month" = ${first}::date AND p."weekStart" IS NULL AND p."archivedAt" IS NULL
      ),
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
