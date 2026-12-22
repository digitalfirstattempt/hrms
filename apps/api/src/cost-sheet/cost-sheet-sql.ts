import { isAccounts, isOwner } from '@fa/shared';
import { ForbiddenException } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { monthEndOf, toDbDate } from '../common/date-only.js';
import { Prisma } from '../generated/prisma/client.js';
import { settlementCostSql } from '../payroll/settled-pay.js';

export type Caller = Pick<
  SessionUser,
  'id' | 'role' | 'reportsToId' | 'agencyId'
>;

/** `LIKE` text for a search: `%`, `_` and `\` in what the user typed match themselves. */
export function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** The roles whose `costClientScope` is every client of the agency. */
export function seesEveryClient(caller: Caller): boolean {
  return isOwner(caller.role) || isAccounts(caller.role);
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
 * The CTEs `dep`, `main` and `pay` of the staffing invoice (D-316): each person's main deployment of the month and their
 * live monthly payslip. Only the invoice bills by main deployment; what pay costs a client is `payrollSplitCtes`.
 */
export function payrollCtes(month: string): Prisma.Sql {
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
      )`;
}

/** One payslip figure of `parted`, for the row's days: the difference of two rounded running amounts, so the rows add back to it. */
const part = (column: string): Prisma.Sql =>
  Prisma.raw(
    `COALESCE(ROUND(w."${column}"::numeric * w."cum" / NULLIF(w."tot", 0)) - ROUND(w."${column}"::numeric * (w."cum" - w."payDays") / NULLIF(w."tot", 0)), 0) AS "${column}"`,
  );

/**
 * The one rule for what a month's pay costs each deployment (D-1111, D-22508b), as CTEs that end in `split`: one row
 * per person and deployment of the month. The cost sheet, the profitability and the funding report all read `split`.
 *
 * - A payslip is split by the person's working days on each deployment. A day on hold is not one: the status of a day
 *   is the latest logged move made on or before that India day, else the first status ever logged, else today's status
 *   only from the day the row last changed (before that ACTIVE).
 * - Days an approved settlement of the month already paid (every day up to its last one, D-1110) take none of the payslip.
 * - A person with no such working day is split by calendar days, so a payslip is lost only when it pays no deployed day.
 * - An approved settlement is a cost of its own deployment, never split.
 * - Weekly payslips are not a cost here (D-315). Their amount is split too, as `weeklyPaise`, so a screen can say what it leaves out.
 */
export function payrollSplitCtes(month: string, agencyId: string): Prisma.Sql {
  const first = toDbDate(`${month}-01`);
  const last = toDbDate(monthEndOf(`${month}-01`));
  return Prisma.sql`
      WITH people AS (
        SELECT u."id" FROM "users" u WHERE u."agencyId" = ${agencyId}
      ),
      pay AS (
        SELECT p."userId", p."grossPaise", p."earningsPaise" - i."incentives" AS "benefitsPaise",
          i."incentives" - p."unpaidLeavePaise" AS "adjustmentsPaise", p."employerContributionsPaise",
          p."grossPaise" + p."earningsPaise" - p."unpaidLeavePaise" - p."deductionsPaise" AS "netPayPaise",
          p."disbursedPaise"
        FROM "payslips" p
        CROSS JOIN LATERAL (
          SELECT COALESCE(SUM(e."amountPaise"), 0)::bigint AS "incentives" FROM "payslip_earnings" e
          WHERE e."payslipId" = p."id" AND e."componentId" IS NULL
        ) i
        WHERE p."month" = ${first}::date AND p."weekStart" IS NULL AND p."archivedAt" IS NULL
          AND p."userId" IN (SELECT "id" FROM people)
      ),
      weekly AS (
        SELECT p."userId",
          SUM(p."grossPaise" + p."earningsPaise" - p."unpaidLeavePaise" + p."employerContributionsPaise")::bigint AS "weeklyPaise"
        FROM "payslips" p
        WHERE p."month" = ${first}::date AND p."weekStart" IS NOT NULL AND p."archivedAt" IS NULL
          AND p."userId" IN (SELECT "id" FROM people)
        GROUP BY p."userId"
      ),
      settled AS (
        SELECT s."deploymentId", s."userId", s."lastWorkingDay", s."coveredByPayslip",
          ${settlementCostSql('s')} AS "settlementPaise",
          s."netPaise" AS "settlementNetPaise",
          COALESCE((
            SELECT SUM(b."amountPaise") FROM "settlement_disbursements" b
            WHERE b."settlementId" = s."id" AND b."status" = 'PAID'
          ), 0)::bigint AS "settlementDisbursedPaise"
        FROM "deployment_settlements" s
        WHERE s."month" = ${first}::date AND s."status" = 'APPROVED' AND s."userId" IN (SELECT "id" FROM people)
      ),
      through AS (
        SELECT "userId", MAX("lastWorkingDay") AS "day" FROM settled WHERE NOT "coveredByPayslip" GROUP BY "userId"
      ),
      dep AS (
        SELECT d."id", d."userId", d."clientId", d."site", d."startsOn", d."status", d."updatedAt", t."day" AS "through",
          GREATEST(d."startsOn", ${first}::date) AS "from",
          LEAST(COALESCE(d."endsOn", ${last}::date), ${last}::date) AS "to"
        FROM "employee_deployments" d
        LEFT JOIN through t ON t."userId" = d."userId"
        WHERE d."startsOn" <= ${last}::date
          AND (d."endsOn" IS NULL OR d."endsOn" >= ${first}::date)
          AND d."userId" IN (SELECT "id" FROM people)
      ),
      worked AS (
        SELECT d.*,
          d."to" - d."from" + 1 AS "calendarDays",
          GREATEST(d."to" - GREATEST(d."from", COALESCE(d."through" + 1, d."from")) + 1, 0) AS "openCalendarDays",
          n."workedDays", n."openDays"
        FROM dep d
        CROSS JOIN LATERAL (
          SELECT COUNT(*)::int AS "workedDays",
            (COUNT(*) FILTER (WHERE d."through" IS NULL OR g."day"::date > d."through"))::int AS "openDays"
          FROM generate_series(d."from", d."to", interval '1 day') g("day")
          WHERE COALESCE(
            (SELECT c."toStatus"::text FROM "employee_deployment_changes" c
              WHERE c."deploymentId" = d."id" AND ((c."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata')::date <= g."day"::date
              ORDER BY c."createdAt" DESC, c."id" DESC LIMIT 1),
            (SELECT c."toStatus"::text FROM "employee_deployment_changes" c
              WHERE c."deploymentId" = d."id" ORDER BY c."createdAt", c."id" LIMIT 1),
            CASE WHEN g."day"::date >= ((d."updatedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata')::date THEN d."status"::text ELSE 'ACTIVE' END
          ) <> 'ON_HOLD'
        ) n
      ),
      weighted AS (
        SELECT w.*,
          CASE WHEN SUM(w."workedDays") OVER p > 0 THEN w."workedDays" ELSE w."calendarDays" END AS "presentDays",
          CASE WHEN SUM(w."openDays") OVER p > 0 THEN w."openDays" ELSE w."openCalendarDays" END AS "payDays"
        FROM worked w
        WINDOW p AS (PARTITION BY w."userId")
      ),
      parted AS (
        SELECT w.*,
          SUM(w."payDays") OVER (PARTITION BY w."userId" ORDER BY w."startsOn", w."id") AS "cum",
          SUM(w."payDays") OVER (PARTITION BY w."userId") AS "tot",
          pay."userId" IS NOT NULL AS "hasPay", weekly."userId" IS NOT NULL AS "hasWeekly",
          pay."grossPaise", pay."benefitsPaise", pay."adjustmentsPaise", pay."employerContributionsPaise",
          pay."netPayPaise", pay."disbursedPaise", weekly."weeklyPaise"
        FROM weighted w
        LEFT JOIN pay ON pay."userId" = w."userId"
        LEFT JOIN weekly ON weekly."userId" = w."userId"
      ),
      split AS (
        SELECT w."id", w."userId", w."clientId", w."site",
          w."hasPay" AND w."payDays" > 0 AS "hasPay",
          w."hasWeekly" AND w."payDays" > 0 AS "hasWeekly",
          s."deploymentId" IS NOT NULL AS "hasSettlement",
          NOT w."hasPay" AND NOT w."hasWeekly"
            AND NOT EXISTS (SELECT 1 FROM settled x WHERE x."userId" = w."userId") AS "unpaid",
          ${part('grossPaise')},
          ${part('benefitsPaise')},
          ${part('adjustmentsPaise')},
          ${part('employerContributionsPaise')},
          ${part('netPayPaise')},
          ${part('disbursedPaise')},
          ${part('weeklyPaise')},
          COALESCE(s."settlementPaise", 0) AS "settlementPaise",
          COALESCE(s."settlementNetPaise", 0) AS "settlementNetPaise",
          COALESCE(s."settlementDisbursedPaise", 0) AS "settlementDisbursedPaise"
        FROM parted w
        LEFT JOIN settled s ON s."deploymentId" = w."id"
        WHERE w."presentDays" > 0 OR s."deploymentId" IS NOT NULL OR (w."payDays" > 0 AND (w."hasPay" OR w."hasWeekly"))
      )`;
}

/** The head counts of a set of `split` rows (alias `s`). A person on two rows counts once. */
export const SPLIT_PEOPLE = Prisma.sql`
          COUNT(DISTINCT s."userId")::int AS "headcount",
          (COUNT(DISTINCT s."userId") FILTER (WHERE s."hasPay"))::int AS "payslipCount",
          (COUNT(DISTINCT s."userId") FILTER (WHERE s."hasSettlement"))::int AS "settlementCount",
          (COUNT(DISTINCT s."userId") FILTER (WHERE s."hasWeekly"))::int AS "weeklyCount",
          (COUNT(DISTINCT s."userId") FILTER (WHERE s."unpaid"))::int AS "unpaidCount"`;

/** The money of a set of `split` rows (alias `s`), integer paise. */
export const SPLIT_MONEY = Prisma.raw(
  [
    'grossPaise',
    'benefitsPaise',
    'adjustmentsPaise',
    'employerContributionsPaise',
    'netPayPaise',
    'disbursedPaise',
    'weeklyPaise',
    'settlementPaise',
    'settlementNetPaise',
    'settlementDisbursedPaise',
  ]
    .map((c) => `COALESCE(SUM(s."${c}"), 0)::bigint AS "${c}"`)
    .join(',\n          '),
);

/** The head counts of a report's rows, as the database sends them. */
export interface RawPeople {
  headcount: number | bigint;
  payslipCount: number | bigint;
  settlementCount: number | bigint;
  weeklyCount: number | bigint;
  unpaidCount: number | bigint;
}

export function peopleOf(raw: RawPeople): Record<keyof RawPeople, number> {
  return {
    headcount: Number(raw.headcount),
    payslipCount: Number(raw.payslipCount),
    settlementCount: Number(raw.settlementCount),
    weeklyCount: Number(raw.weeklyCount),
    unpaidCount: Number(raw.unpaidCount),
  };
}
