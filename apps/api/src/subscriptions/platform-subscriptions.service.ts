import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { isPlatformOperator } from '../common/agency.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { accessOf, hasLapsed } from './access-rules.js';
import { PlatformAccessSettingsService } from './platform-access-settings.service.js';
import { overdueSinceByAgency } from './overdue-invoices.js';
import type { ExtendTrialDto, GrantCompDto } from './dto/platform-plan.dto.js';
import type {
  PlatformSubscriptionPage,
  ReactivateAgencyDto,
  SuspendAgencyDto,
} from './dto/agency-access.dto.js';
import { addDays } from './subscription-rules.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId' | 'platformAdmin'>;

const NOT_PLATFORM = 'Only the platform owner can do this.';
const NO_AGENCY = 'Agency not found.';

/**
 * Platform side of suspension (T-826, F-093, D-750). It reads and writes across agencies on purpose, so every method
 * starts with `assertPlatform` (Owner of the bootstrap agency, `isPlatformOperator`): anyone else is 403 and no query
 * runs. Suspend and reactivate lock the agency's subscription row, check the state under the lock, write the agency
 * status (and the grace date) and one `subscription_changes` row with the person and the reason, in one transaction.
 */
@Injectable()
export class PlatformSubscriptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PlatformAccessSettingsService,
  ) {}

  async list(
    caller: Caller,
    query: PaginationQuery,
    now: Date = new Date(),
  ): Promise<PlatformSubscriptionPage> {
    assertPlatform(caller);
    const where: Prisma.AgencySubscriptionWhereInput = {
      agencyId: { not: PLATFORM_AGENCY_ID },
      ...(query.q && {
        agency: { name: { contains: query.q, mode: 'insensitive' } },
      }),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.agencySubscription.findMany({
        where,
        select: {
          agencyId: true,
          status: true,
          interval: true,
          currentPeriodEnd: true,
          cancelAtPeriodEnd: true,
          graceUntil: true,
          plan: { select: { name: true } },
          agency: { select: { name: true, status: true } },
        },
        orderBy: [{ agency: { name: 'asc' } }, { agencyId: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.agencySubscription.count({ where }),
    ]);
    const lengths = await this.settings.lengths(now.getTime());
    const overdue = await overdueSinceByAgency(
      this.prisma,
      rows.map((r) => r.agencyId),
      now,
    );
    return {
      items: rows.map((r) => {
        const suspended = r.agency.status === 'SUSPENDED';
        return {
          agencyId: r.agencyId,
          agencyName: r.agency.name,
          status: r.status,
          planName: r.plan.name,
          interval: r.interval,
          currentPeriodEnd: r.currentPeriodEnd.toISOString(),
          access: accessOf(
            {
              status: r.status,
              currentPeriodEnd: r.currentPeriodEnd,
              cancelAtPeriodEnd: r.cancelAtPeriodEnd,
              graceUntil: r.graceUntil,
              overdueSince: overdue.get(r.agencyId) ?? null,
              agencySuspended: suspended,
              lengths,
            },
            now,
          ).state,
          suspendedByPlatform: suspended,
        };
      }),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async suspend(
    caller: Caller,
    agencyId: string,
    dto: SuspendAgencyDto,
  ): Promise<void> {
    assertPlatform(caller);
    if (agencyId === PLATFORM_AGENCY_ID) {
      throw new BadRequestException('The platform agency cannot be suspended.');
    }
    await this.prisma.$transaction(async (tx) => {
      const sub = await this.lock(tx, agencyId);
      if (sub.agency.status === 'SUSPENDED') {
        throw new ConflictException('This agency is already suspended.');
      }
      await tx.agency.update({
        where: { id: agencyId },
        data: { status: 'SUSPENDED' },
      });
      await this.log(tx, sub, 'SUSPENDED', caller.id, {
        status: sub.status,
        reason: dto.reason,
      });
    });
  }

  async reactivate(
    caller: Caller,
    agencyId: string,
    dto: ReactivateAgencyDto,
    now: Date = new Date(),
  ): Promise<void> {
    assertPlatform(caller);
    await this.prisma.$transaction(async (tx) => {
      const sub = await this.lock(tx, agencyId);
      const suspended = sub.agency.status === 'SUSPENDED';
      const overdue = await overdueSinceByAgency(tx, [agencyId], now);
      const lengths = await this.settings.lengths(now.getTime());
      const input = {
        lengths,
        overdueSince: overdue.get(agencyId) ?? null,
        status: sub.status,
        currentPeriodEnd: sub.currentPeriodEnd,
        cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
        graceUntil: sub.graceUntil,
        agencySuspended: false,
      };
      const state = accessOf(input, now).state;
      if (!suspended && (state === 'FULL' || state === 'GRACE')) {
        throw new ConflictException(
          'This agency has full access. There is nothing to reactivate.',
        );
      }
      if (suspended) {
        await tx.agency.update({
          where: { id: agencyId },
          data: { status: 'ACTIVE' },
        });
      }
      const grace = hasLapsed(input, now)
        ? addDays(now, lengths.graceDays)
        : null;
      if (grace) {
        await tx.agencySubscription.update({
          where: { id: sub.id },
          data: { graceUntil: grace },
        });
      }
      await this.log(tx, sub, 'REACTIVATED', caller.id, {
        status: sub.status,
        ...(dto.note ? { reason: dto.note } : {}),
        ...(grace ? { graceUntil: grace.toISOString() } : {}),
      });
    });
  }

  /** Adds days to a trial. Only a running trial (an ended one is reactivated, not extended). */
  async extendTrial(
    caller: Caller,
    agencyId: string,
    dto: ExtendTrialDto,
    now: Date = new Date(),
  ): Promise<void> {
    assertPlatform(caller);
    await this.prisma.$transaction(async (tx) => {
      const sub = await this.lock(tx, agencyId);
      if (sub.status !== 'TRIALING') {
        throw new ConflictException('This agency is not on a trial.');
      }
      const from = sub.currentPeriodEnd;
      const base = from > now ? from : now;
      const end = addDays(base, dto.days);
      await tx.agencySubscription.update({
        where: { id: sub.id },
        data: { trialEndsAt: end, currentPeriodEnd: end },
      });
      await this.log(
        tx,
        sub,
        'TRIAL_EXTENDED',
        caller.id,
        {
          status: sub.status,
          trialEndsAt: end.toISOString(),
          days: dto.days,
          ...(dto.note ? { reason: dto.note } : {}),
        },
        { trialEndsAt: from.toISOString() },
      );
    });
  }

  /** Adds free days to a paid period. Only an active subscription. */
  async grantComp(
    caller: Caller,
    agencyId: string,
    dto: GrantCompDto,
    now: Date = new Date(),
  ): Promise<void> {
    assertPlatform(caller);
    await this.prisma.$transaction(async (tx) => {
      const sub = await this.lock(tx, agencyId);
      if (sub.status !== 'ACTIVE') {
        throw new ConflictException(
          'Free days can only be added to an active subscription.',
        );
      }
      const from = sub.currentPeriodEnd;
      const end = addDays(from > now ? from : now, dto.days);
      await tx.agencySubscription.update({
        where: { id: sub.id },
        data: { currentPeriodEnd: end },
      });
      await this.log(
        tx,
        sub,
        'COMP_GRANTED',
        caller.id,
        {
          status: sub.status,
          currentPeriodEnd: end.toISOString(),
          days: dto.days,
          reason: dto.reason,
        },
        { currentPeriodEnd: from.toISOString() },
      );
    });
  }

  private async lock(tx: Prisma.TransactionClient, agencyId: string) {
    await tx.$queryRaw`SELECT "id" FROM "agency_subscriptions" WHERE "agencyId" = ${agencyId} FOR UPDATE`;
    const sub = await tx.agencySubscription.findUnique({
      where: { agencyId },
      select: {
        id: true,
        status: true,
        currentPeriodEnd: true,
        cancelAtPeriodEnd: true,
        graceUntil: true,
        interval: true,
        plan: { select: { name: true } },
        agency: { select: { status: true } },
      },
    });
    if (!sub) throw new NotFoundException(NO_AGENCY);
    return sub;
  }

  private async log(
    tx: Prisma.TransactionClient,
    sub: { id: string; interval: string; plan: { name: string } },
    action: 'SUSPENDED' | 'REACTIVATED' | 'TRIAL_EXTENDED' | 'COMP_GRANTED',
    changedById: string,
    to: Prisma.InputJsonObject,
    from?: Prisma.InputJsonObject,
  ): Promise<void> {
    await tx.subscriptionChange.create({
      data: {
        subscriptionId: sub.id,
        action,
        fromValue: from ?? Prisma.DbNull,
        toValue: { plan: sub.plan.name, interval: sub.interval, ...to },
        changedById,
      },
    });
  }
}

function assertPlatform(caller: Caller): void {
  if (!isPlatformOperator(caller)) throw new ForbiddenException(NOT_PLATFORM);
}
