import { ForbiddenException, Injectable } from '@nestjs/common';
import { canManage, isOwner } from '@fa/shared';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { invoiceScope } from '../common/data-scope.js';
import {
  addDays,
  indiaDay,
  monthEndOf,
  monthStartOf,
} from '../common/date-only.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import {
  issuedBetween,
  totalsArgs,
  totalsOf,
} from '../invoices/invoice-totals.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { percentOf } from '../reports/report-metrics.js';
import type { RevenueChartResponse } from './dto/revenue.response.js';

/** The first day of each of the last `count` months up to the one holding `today`, oldest first. */
export function monthStarts(today: string, count: number): string[] {
  const starts = [monthStartOf(today)];
  while (starts.length < count) {
    starts.unshift(monthStartOf(addDays(starts[0], -1)));
  }
  return starts;
}

/**
 * Revenue by month for the Owner and Managers (T-780, D-116). Revenue is the Client billing report's
 * Invoiced (D-063): issued invoices dated in the month (`issuedBetween`) summed with `totalsArgs` /
 * `totalsOf` under `invoiceScope`, so a month here equals that report for the same caller and the
 * same first-to-last-day window, and a Manager counts only their own clients' invoices. The target
 * is the Owner's setting `revenue.monthlyTargetRupees`, and how many months it covers (this one
 * included) is `dashboard.revenueChartMonths`; it is the company's, so a Manager gets none.
 */
@Injectable()
export class RevenueService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
    private readonly permissions: PermissionsService,
  ) {}

  async get(
    user: Pick<SessionUser, 'id' | 'role' | 'agencyId'>,
    now = new Date(),
  ): Promise<RevenueChartResponse> {
    // The figures are invoices, so the Invoices permission decides them too (D-661, T-2508).
    if (
      !canManage(user.role) ||
      !(await this.permissions.can(user, 'invoices', 'view'))
    ) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
    const starts = monthStarts(
      indiaDay(now),
      await this.settings.get('dashboard.revenueChartMonths', user.agencyId),
    );
    const sums = await this.prisma.$transaction(
      starts.map((start) =>
        this.prisma.invoice.aggregate(
          totalsArgs({
            AND: [invoiceScope(user), issuedBetween(start, monthEndOf(start))],
          }),
        ),
      ),
      READ_TRANSACTION,
    );
    const months = starts.map((start, i) => ({
      month: start.slice(0, 7),
      revenuePaise: totalsOf(sums[i]._sum).invoicedPaise,
    }));
    const thisMonth = months[months.length - 1].revenuePaise;
    const lastMonth = months[months.length - 2].revenuePaise;

    const targetRupees = isOwner(user.role)
      ? await this.settings.get('revenue.monthlyTargetRupees', user.agencyId)
      : 0;
    const targetPaise = targetRupees > 0 ? targetRupees * 100 : null;
    return {
      months,
      changePercent:
        lastMonth === 0 ? null : percentOf(thisMonth - lastMonth, lastMonth),
      targetPaise,
      progressPercent:
        targetPaise === null ? null : percentOf(thisMonth, targetPaise),
    };
  }
}
