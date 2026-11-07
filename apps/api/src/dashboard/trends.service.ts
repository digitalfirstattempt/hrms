import { Injectable } from '@nestjs/common';
import { isAccounts } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { invoiceScope, submissionScope } from '../common/data-scope.js';
import { indiaDay, monthEndOf } from '../common/date-only.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { invoiceTotals, issuedBetween } from '../invoices/invoice-totals.js';
import {
  joinedInMonth,
  submittedInMonth,
} from '../performance/performance-counts.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  DashboardTrendsResponse,
  TrendMonth,
} from './dto/trends.response.js';
import { monthStarts } from './revenue.service.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/** How many India months the trend covers, this one included. */
export const TREND_MONTHS = 6;

/**
 * The last six months of the caller's own numbers for the dashboard trend chart (T-808, F-008, F-010,
 * F-014). Submissions and joinings are the dashboard tiles' definitions over the caller's scope:
 * `submissionScope` with `submittedInMonth` (live, created in the month) and `joinedInMonth` (live,
 * at Joined, joining date in the month, D-095), so the current month equals the Joinings this
 * month tile and a past month equals the Reports page for the same dates. Accounts has no
 * pipeline; their trend is revenue, Client billing's Invoiced (`issuedBetween` + `invoiceTotals`,
 * D-116) over `invoiceScope`. Everything is counted in one repeatable-read transaction.
 */
@Injectable()
export class TrendsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(user: Caller, now = new Date()): Promise<DashboardTrendsResponse> {
    const starts = monthStarts(indiaDay(now), TREND_MONTHS);
    const months = await this.prisma.$transaction(async (db) => {
      const rows: TrendMonth[] = [];
      for (const start of starts) {
        const month = start.slice(0, 7);
        if (isAccounts(user.role)) {
          const { invoicedPaise } = await invoiceTotals(db, {
            AND: [invoiceScope(user), issuedBetween(start, monthEndOf(start))],
          });
          rows.push({ month, revenuePaise: invoicedPaise });
          continue;
        }
        const scope = submissionScope(user);
        rows.push({
          month,
          submissions: await db.submission.count({
            where: { AND: [scope, submittedInMonth(month)] },
          }),
          joinings: await db.submission.count({
            where: { AND: [scope, joinedInMonth(month)] },
          }),
        });
      }
      return rows;
    }, READ_TRANSACTION);
    return { months };
  }
}
