import { fundingPayoutDay } from '@fa/shared';
import { addDays, monthStartOf } from '../common/date-only.js';
import type { Caller } from '../cost-sheet/cost-sheet-sql.js';
import { Prisma } from '../generated/prisma/client.js';
import { payrollFundingCtes } from './payroll-funding-sql.js';

type Db = Prisma.TransactionClient;

/** What the shortage alert counts against: today's India day and the Owner's two settings. */
export interface FundingAlertContext {
  today: string;
  /** `payroll.fundingPayoutDay`. */
  payoutDay: number;
  /** `payroll.fundingAlertDays`. */
  alertDays: number;
}

export interface FundingShortage {
  clientId: string;
  clientName: string;
  /** The work month, `YYYY-MM`. */
  month: string;
  /** The day the month's salaries are paid out. */
  payoutOn: string;
}

/**
 * The work months whose payout day is today or at most `alertDays` ahead (T-1162, D-1114). A work month's payout day
 * is in the month after it, so only the months before today's and before the window's end can qualify. Once the
 * payout day has passed the money is out and the report's exposure is the figure, not this alert.
 */
export function alertMonths(ctx: FundingAlertContext): string[] {
  const end = addDays(ctx.today, ctx.alertDays);
  const previous = (day: string) =>
    monthStartOf(addDays(monthStartOf(day), -1)).slice(0, 7);
  return [...new Set([previous(ctx.today), previous(end)])]
    .filter((month) => {
      const payoutOn = fundingPayoutDay(month, ctx.payoutDay);
      return payoutOn >= ctx.today && payoutOn <= end;
    })
    .sort();
}

/**
 * Clients with a shortage that no promise due by the payout day covers, for each month inside its alert window.
 * It is the funding report's `uncoveredPaise > 0` rows (`payrollFundingCtes`), so the alert's count equals the
 * report's list under "only clients with a shortage" for a month that is not covered by a promise. `limit` lists the
 * first few, soonest payout first; without it only the count is wanted.
 */
export async function fundingShortages(
  db: Db,
  caller: Caller,
  ctx: FundingAlertContext,
  limit?: number,
): Promise<{ total: number; items: FundingShortage[] }> {
  let total = 0;
  const items: FundingShortage[] = [];
  for (const month of alertMonths(ctx)) {
    const base = payrollFundingCtes(caller, {
      month,
      today: ctx.today,
      payoutDay: ctx.payoutDay,
    });
    const [count] = await db.$queryRaw<{ total: number }[]>(Prisma.sql`
      ${base}
      SELECT COUNT(*)::int AS "total" FROM grouped WHERE "uncoveredPaise" > 0`);
    total += count?.total ?? 0;
    if (limit !== undefined && items.length < limit && (count?.total ?? 0) > 0) {
      const rows = await db.$queryRaw<{ clientId: string; clientName: string }[]>(
        Prisma.sql`
          ${base}
          SELECT "clientId", "clientName" FROM grouped WHERE "uncoveredPaise" > 0
          ORDER BY "uncoveredPaise" DESC, "clientName", "clientId"
          LIMIT ${limit - items.length}`,
      );
      for (const row of rows) {
        items.push({
          ...row,
          month,
          payoutOn: fundingPayoutDay(month, ctx.payoutDay),
        });
      }
    }
  }
  return { total, items };
}
