import { ForbiddenException, Injectable } from '@nestjs/common';
import { isAccounts } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { invoiceScope, submissionTotalsScope } from '../common/data-scope.js';
import { indiaDay, monthEndOf } from '../common/date-only.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import {
  issuedBetween,
  totalsArgs,
  totalsOf,
} from '../invoices/invoice-totals.js';
import {
  joinedInMonth,
  submittedInMonth,
} from '../performance/performance-counts.js';
import { PermissionsService } from '../permissions/permissions.service.js';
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
 * `submissionTotalsScope` with `submittedInMonth` (live, created in the month) and `joinedInMonth` (live,
 * at Joined, joining date in the month, D-095), so the current month equals the Joinings this
 * month tile and a past month equals the Reports page for the same dates. Accounts has no
 * pipeline; their trend is revenue, Client billing's Invoiced (`issuedBetween` + `invoiceTotals`,
 * D-116) over `invoiceScope`. Everything is counted in one batched repeatable-read transaction.
 */
@Injectable()
export class TrendsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
  ) {}

  async get(user: Caller, now = new Date()): Promise<DashboardTrendsResponse> {
    const starts = monthStarts(indiaDay(now), TREND_MONTHS);
    const scope = submissionTotalsScope(user);
    // One batch `$transaction([...])` (one round trip, one snapshot), like `RevenueService`.
    if (isAccounts(user.role)) {
      // Their trend is invoiced revenue, so the Invoices permission decides it (D-661, T-2508).
      if (!(await this.permissions.can(user, 'invoices', 'view'))) {
        throw new ForbiddenException('You do not have permission to do this.');
      }
      const sums = await this.prisma.$transaction(
        starts.map((start) =>
          this.prisma.invoice.aggregate(
            totalsArgs({
              AND: [
                invoiceScope(user),
                issuedBetween(start, monthEndOf(start)),
              ],
            }),
          ),
        ),
        READ_TRANSACTION,
      );
      const months: TrendMonth[] = starts.map((start, i) => ({
        month: start.slice(0, 7),
        revenuePaise: totalsOf(sums[i]._sum).invoicedPaise,
      }));
      return { months };
    }
    const counts = await this.prisma.$transaction(
      starts.flatMap((start) => {
        const month = start.slice(0, 7);
        return [
          this.prisma.submission.count({
            where: { AND: [scope, submittedInMonth(month)] },
          }),
          this.prisma.submission.count({
            where: { AND: [scope, joinedInMonth(month)] },
          }),
        ];
      }),
      READ_TRANSACTION,
    );
    const months: TrendMonth[] = starts.map((start, i) => ({
      month: start.slice(0, 7),
      submissions: counts[i * 2],
      joinings: counts[i * 2 + 1],
    }));
    return { months };
  }
}
