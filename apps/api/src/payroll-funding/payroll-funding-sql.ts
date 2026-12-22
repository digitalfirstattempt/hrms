import { fundingPayoutDay } from '@fa/shared';
import { monthEndOf, toDbDate } from '../common/date-only.js';
import {
  costClientScope,
  likePattern,
  payrollSplitCtes,
  SPLIT_MONEY,
  SPLIT_PEOPLE,
  type Caller,
} from '../cost-sheet/cost-sheet-sql.js';
import { Prisma } from '../generated/prisma/client.js';

/** What the funding read is about: a month, the filters, and the day it is read on against the payout day. */
export interface FundingSqlQuery {
  month: string;
  clientId?: string;
  q?: string;
  /** Today's India day (`YYYY-MM-DD`): a promise dated before it has lapsed. */
  today: string;
  /** The Owner's `payroll.fundingPayoutDay`. */
  payoutDay: number;
}

/**
 * The CTEs up to `grouped` of the payroll funding report (T-903, D-375 to D-377; promises T-1162, D-1114): one row
 * per client in the caller's scope that has a deployed person, an advance balance or an issued invoice in the month.
 * What is needed is the net pay and employer
 * contributions of the payslips, split by the cost sheet's rule, plus the net of the approved final settlements
 * (D-22508b); money paid out counts both. A client with funds and no payroll shows a surplus. Shared by the report and the dashboard alert, so the alert's
 * count is the report's `uncoveredPaise > 0` rows, never a second rule. A promise counts as expected only while it is
 * live, not lapsed (dated today or later) and due by the payout day, never for more than the shortage, and net of the staffing cash and deposit offsets received after the earliest live promise was made.
 */
export function payrollFundingCtes(
  caller: Caller,
  query: FundingSqlQuery,
): Prisma.Sql {
  const first = toDbDate(`${query.month}-01`);
  const last = toDbDate(monthEndOf(`${query.month}-01`));
  const today = toDbDate(query.today);
  const payoutOn = toDbDate(fundingPayoutDay(query.month, query.payoutDay));
  const scope = costClientScope(caller);
  const client = query.clientId
    ? Prisma.sql`AND c."id" = ${query.clientId}`
    : Prisma.empty;
  const search = query.q
    ? Prisma.sql`AND c."name" ILIKE ${likePattern(query.q)}`
    : Prisma.empty;
  return Prisma.sql`
      ${payrollSplitCtes(query.month, caller.agencyId)},
      need AS (
        SELECT s."clientId",
          ${SPLIT_PEOPLE},
          ${SPLIT_MONEY}
        FROM split s
        GROUP BY s."clientId"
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
      prom0 AS (
        SELECT fp."clientId",
          SUM(fp."amountPaise")::bigint AS "promisedPaise",
          COALESCE(SUM(fp."amountPaise") FILTER (WHERE fp."expectedOn" >= ${today}::date AND fp."expectedOn" <= ${payoutOn}::date), 0)::bigint AS "inTimeGrossPaise",
          MIN(fp."createdAt") FILTER (WHERE fp."expectedOn" >= ${today}::date AND fp."expectedOn" <= ${payoutOn}::date) AS "sinceAt",
          MIN(fp."expectedOn") FILTER (WHERE fp."expectedOn" >= ${today}::date) AS "nextPromiseOn"
        FROM "client_funding_promises" fp
        JOIN "clients" c ON c."id" = fp."clientId"
        WHERE fp."month" = ${first}::date AND fp."archivedAt" IS NULL ${scope}
        GROUP BY fp."clientId"
      ),
      prom AS (
        SELECT p0."clientId", p0."promisedPaise", p0."nextPromiseOn",
          GREATEST(p0."inTimeGrossPaise" - (
            COALESCE((SELECT SUM(p."amountPaise") FROM staffing s
              JOIN "payments" p ON p."invoiceId" = s."id" AND p."archivedAt" IS NULL AND p."createdAt" > p0."sinceAt"
              WHERE s."clientId" = p0."clientId"), 0)
            + COALESCE((SELECT -SUM(e."deltaPaise") FROM staffing s
              JOIN "client_deposit_entries" e ON e."invoiceId" = s."id" AND e."kind" IN ('OFFSET', 'REVERSAL') AND e."createdAt" > p0."sinceAt"
              WHERE s."clientId" = p0."clientId"), 0)
          ), 0)::bigint AS "inTimePaise"
        FROM prom0 p0
      ),
      merged AS (
        SELECT c."id" AS "clientId", c."name" AS "clientName", c."code" AS "clientCode",
          COALESCE(need."headcount", 0) AS "headcount",
          COALESCE(need."payslipCount", 0) AS "payslipCount",
          COALESCE(need."settlementCount", 0) AS "settlementCount",
          COALESCE(need."weeklyCount", 0) AS "weeklyCount",
          COALESCE(need."unpaidCount", 0) AS "unpaidCount",
          COALESCE(need."netPayPaise", 0) AS "netPayPaise",
          COALESCE(need."employerContributionsPaise", 0) AS "employerCostPaise",
          COALESCE(need."settlementNetPaise", 0) AS "settlementNetPaise",
          COALESCE(need."netPayPaise" + need."employerContributionsPaise" + need."settlementNetPaise", 0) AS "requiredPaise",
          COALESCE(adv."advanceBalancePaise", 0) AS "advanceBalancePaise",
          COALESCE(rev."prefundedPaise", 0) AS "prefundedPaise",
          COALESCE(need."disbursedPaise" + need."settlementDisbursedPaise", 0) AS "disbursedPaise",
          COALESCE(prom."promisedPaise", 0) AS "promisedPaise",
          COALESCE(prom."inTimePaise", 0) AS "inTimePaise",
          prom."nextPromiseOn" AS "nextPromiseOn"
        FROM "clients" c
        LEFT JOIN need ON need."clientId" = c."id"
        LEFT JOIN adv ON adv."clientId" = c."id"
        LEFT JOIN rev ON rev."clientId" = c."id"
        LEFT JOIN prom ON prom."clientId" = c."id"
        WHERE (need."clientId" IS NOT NULL OR COALESCE(adv."advanceBalancePaise", 0) <> 0
            OR COALESCE(rev."prefundedPaise", 0) <> 0)
          ${scope} ${client} ${search}
      ),
      short AS (
        SELECT f.*,
          GREATEST(f."requiredPaise" - f."advanceBalancePaise" - f."prefundedPaise", 0)::bigint AS "shortagePaise"
        FROM merged f
      ),
      grouped AS (
        SELECT s.*,
          GREATEST(s."advanceBalancePaise" + s."prefundedPaise" - s."requiredPaise", 0)::bigint AS "surplusPaise",
          GREATEST(s."disbursedPaise" - s."advanceBalancePaise" - s."prefundedPaise", 0)::bigint AS "exposurePaise",
          LEAST(s."shortagePaise", s."inTimePaise")::bigint AS "expectedPaise",
          (s."shortagePaise" - LEAST(s."shortagePaise", s."inTimePaise"))::bigint AS "uncoveredPaise"
        FROM short s
      )`;
}
