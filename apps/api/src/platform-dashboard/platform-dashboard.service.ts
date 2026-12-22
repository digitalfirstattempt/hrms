import { ForbiddenException, Injectable } from '@nestjs/common';
import {
  PLATFORM_AGENCY_ID,
  SUBSCRIPTION_STATUSES,
  agencyCode,
  type SubscriptionStatus,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { isPlatformOperator } from '../common/agency.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PlatformSubscriptionsService } from '../subscriptions/platform-subscriptions.service.js';
import type {
  DashboardPlanRow,
  PlatformDashboardResponse,
} from './dto/platform-dashboard.response.js';
import { monthlyPaise } from './dashboard-math.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const NEW_WINDOW_DAYS = 30;
const TRIAL_SOON_DAYS = 7;
export const EXPIRY_WINDOW_DAYS = 14;
const EXPIRY_LIST_MAX = 20;

const NOT_PLATFORM =
  'Only the Owner of the platform agency sees the platform dashboard.';

/**
 * Super Admin dashboard (T-820, F-087, D-720). Read-only, across agencies on purpose: the caller must be the platform
 * operator (`isPlatformOperator`, 403 before any query), so these reads carry no `inAgency` filter. The platform's own
 * agency is left out of every count, since it is not a customer. Revenue is what subscriptions say they cost (T-823);
 * money collected stays null until platform billing (T-825) records it.
 */
@Injectable()
export class PlatformDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: PlatformSubscriptionsService,
  ) {}

  async get(
    caller: Pick<SessionUser, 'id' | 'role' | 'agencyId' | 'platformAdmin'>,
  ): Promise<PlatformDashboardResponse> {
    if (!isPlatformOperator(caller)) throw new ForbiddenException(NOT_PLATFORM);
    const now = new Date();
    const customers = { agencyId: { not: PLATFORM_AGENCY_ID } };
    const soon = new Date(now.getTime() + EXPIRY_WINDOW_DAYS * DAY_MS);
    const trialSoon = new Date(now.getTime() + TRIAL_SOON_DAYS * DAY_MS);
    const running: SubscriptionStatus[] = ['TRIALING', 'ACTIVE'];
    const ending = {
      ...customers,
      status: { in: running },
      currentPeriodEnd: { gte: now, lte: soon },
    };

    const [
      agencies,
      newAgencies,
      waitingApproval,
      statusGroups,
      trialsEndingSoon,
      cancelling,
      planGroups,
      plans,
      endingTotal,
      endingRows,
      expired,
    ] = await Promise.all([
      this.prisma.agency.count({ where: { id: { not: PLATFORM_AGENCY_ID } } }),
      this.prisma.agency.count({
        where: {
          id: { not: PLATFORM_AGENCY_ID },
          createdAt: {
            gte: new Date(now.getTime() - NEW_WINDOW_DAYS * DAY_MS),
          },
        },
      }),
      this.prisma.agencyRegistration.count({
        where: { status: 'PENDING_APPROVAL' },
      }),
      this.prisma.agencySubscription.groupBy({
        by: ['status'],
        where: customers,
        _count: { _all: true },
      }),
      this.prisma.agencySubscription.count({
        where: {
          ...customers,
          status: 'TRIALING',
          currentPeriodEnd: { gte: now, lte: trialSoon },
        },
      }),
      this.prisma.agencySubscription.count({
        where: { ...customers, status: 'ACTIVE', cancelAtPeriodEnd: true },
      }),
      this.prisma.agencySubscription.groupBy({
        by: ['planId', 'interval', 'status'],
        where: { ...customers, status: { in: running } },
        _count: { _all: true },
        _sum: { pricePaise: true },
      }),
      this.prisma.subscriptionPlan.findMany({
        orderBy: { sortOrder: 'asc' },
        select: { id: true, code: true, name: true, monthlyPaise: true },
      }),
      this.prisma.agencySubscription.count({ where: ending }),
      this.prisma.agencySubscription.findMany({
        where: ending,
        orderBy: [{ currentPeriodEnd: 'asc' }, { id: 'asc' }],
        take: EXPIRY_LIST_MAX,
        select: {
          agencyId: true,
          status: true,
          interval: true,
          pricePaise: true,
          currentPeriodEnd: true,
          cancelAtPeriodEnd: true,
          plan: { select: { name: true } },
          agency: { select: { code: true, name: true } },
        },
      }),
      this.prisma.agencySubscription.count({
        where: { ...customers, status: 'EXPIRED' },
      }),
    ]);

    const total = agencies;
    const access = await this.subscriptions.accessCounts(caller, now);

    const byStatus = SUBSCRIPTION_STATUSES.map((status) => ({
      status,
      count: statusGroups.find((g) => g.status === status)?._count._all ?? 0,
    }));
    const subscribed = byStatus.reduce((n, s) => n + s.count, 0);
    const withoutSubscription = Math.max(total - subscribed, 0);

    // One row per plan; revenue counts only paying (ACTIVE) subscriptions, yearly prices spread over 12 months.
    const byPlan: DashboardPlanRow[] = plans.map((p) => ({
      code: p.code,
      name: p.name,
      trialing: 0,
      active: 0,
      mrrPaise: 0,
    }));
    let mrrPaise = 0;
    let payingAgencies = 0;
    let trialPipelinePaise = 0;
    for (const g of planGroups) {
      const index = plans.findIndex((p) => p.id === g.planId);
      const row = byPlan[index];
      const plan = plans[index];
      if (!row || !plan) continue;
      const count = g._count._all;
      if (g.status === 'TRIALING') {
        row.trialing += count;
        trialPipelinePaise += count * plan.monthlyPaise;
      } else {
        const monthly = monthlyPaise(g.interval, g._sum.pricePaise ?? 0);
        row.active += count;
        row.mrrPaise += monthly;
        mrrPaise += monthly;
        payingAgencies += count;
      }
    }

    return {
      asOf: now.toISOString(),
      agencies: {
        total,
        fullAccess: access.FULL,
        grace: access.GRACE,
        readOnly: access.RESTRICTED,
        suspended: access.SUSPENDED,
        newLast30Days: newAgencies,
        waitingApproval,
      },
      health: {
        byStatus,
        withoutSubscription,
        trialsEndingSoon,
        cancelling,
      },
      revenue: {
        mrrPaise,
        arrPaise: mrrPaise * 12,
        payingAgencies,
        arpaPaise:
          payingAgencies > 0 ? Math.round(mrrPaise / payingAgencies) : null,
        trialPipelinePaise,
        collectedPaise: null,
        byPlan,
      },
      expiry: {
        windowDays: EXPIRY_WINDOW_DAYS,
        total: endingTotal,
        expired,
        items: endingRows.map((r) => ({
          agencyId: r.agencyId,
          agencyCode: agencyCode(r.agency.code),
          agencyName: r.agency.name,
          planName: r.plan.name,
          status: r.status,
          interval: r.interval,
          pricePaise: r.pricePaise,
          currentPeriodEnd: r.currentPeriodEnd.toISOString(),
          cancelAtPeriodEnd: r.cancelAtPeriodEnd,
        })),
      },
    };
  }
}
