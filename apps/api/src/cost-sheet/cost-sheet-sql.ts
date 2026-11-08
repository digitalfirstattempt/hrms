import { ForbiddenException } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { monthEndOf, toDbDate } from '../common/date-only.js';
import { Prisma } from '../generated/prisma/client.js';

export type Caller = Pick<
  SessionUser,
  'id' | 'role' | 'reportsToId' | 'agencyId'
>;

/** `LIKE` text for a search: `%`, `_` and `\` in what the user typed match themselves. */
export function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/**
 * Always the caller's own agency (a tenant never sees another's clients); then Owner and Accounts see every
 * client of it, a Manager the ones they run; any other role is refused. Needs the alias `c` for `clients`.
 */
export function costClientScope(caller: Caller): Prisma.Sql {
  switch (caller.role) {
    case 'BOSS':
    case 'ACCOUNTS':
      return Prisma.sql`AND c."agencyId" = ${caller.agencyId}`;
    case 'MANAGER':
      return Prisma.sql`AND c."agencyId" = ${caller.agencyId} AND c."managerId" = ${caller.id}`;
    default:
      throw new ForbiddenException('You do not have permission to do this.');
  }
}

/**
 * The CTEs `dep`, `main` and `pay` of the payroll cost sheet (T-899, D-315, D-316), shared with the
 * payroll profitability report (T-905, D-345): each person's main deployment of the month and their live
 * monthly payslip. The caller adds more CTEs after them. Change the rule here, so both reports agree.
 */
export function payrollCtes(month: string, agencyId?: string): Prisma.Sql {
  // Only the agency's own people are weighed, so another agency's deployments never reach a split or a total.
  const agency = agencyId
    ? Prisma.sql`AND d."userId" IN (SELECT u."id" FROM "users" u WHERE u."agencyId" = ${agencyId})`
    : Prisma.empty;
  const first = toDbDate(`${month}-01`);
  const last = toDbDate(monthEndOf(`${month}-01`));
  return Prisma.sql`
      WITH dep AS (
        SELECT d."id", d."userId", d."clientId", d."site", d."startsOn",
          (LEAST(COALESCE(d."endsOn", ${last}::date), ${last}::date)
            - GREATEST(d."startsOn", ${first}::date) + 1) AS "days"
        FROM "employee_deployments" d
        WHERE d."startsOn" <= ${last}::date
          AND (d."endsOn" IS NULL OR d."endsOn" >= ${first}::date)
          ${agency}
      ),
      main AS (
        SELECT DISTINCT ON ("userId") *
        FROM dep
        ORDER BY "userId", "days" DESC, "startsOn" DESC, "id"
      ),
      pay AS (
        SELECT p."userId", p."grossPaise", p."earningsPaise", p."unpaidLeavePaise",
          p."employerContributionsPaise", p."deductionsPaise", p."disbursedPaise",
          COALESCE((
            SELECT SUM(e."amountPaise") FROM "payslip_earnings" e
            WHERE e."payslipId" = p."id" AND e."componentId" IS NULL
          ), 0) AS "incentives"
        FROM "payslips" p
        WHERE p."month" = ${first}::date AND p."weekStart" IS NULL AND p."archivedAt" IS NULL
      )`;
}
