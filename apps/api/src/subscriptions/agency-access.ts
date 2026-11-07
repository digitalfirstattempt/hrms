import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  AGENCY_RESTRICTED,
  AGENCY_SUSPENDED,
  PLATFORM_AGENCY_ID,
} from '@fa/shared';
import type { Request } from 'express';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { accessOf, type AgencyAccess } from './access-rules.js';
import { overdueSinceByAgency } from './overdue-invoices.js';
import { PlatformAccessSettingsService } from './platform-access-settings.service.js';
import { SubscriptionsService } from './subscriptions.service.js';

export const ALLOW_WHEN_LAPSED = 'allowWhenLapsed';

/**
 * Keeps a route open while the agency is read only or suspended (T-826, F-093, D-750): the Subscription page, Support,
 * the signed-in person's own session and password. Every other write is refused while read only, and every other call
 * while suspended. Only for routes that let the agency get back to good standing or ask for help.
 */
export const AllowWhenLapsed = () => SetMetadata(ALLOW_WHEN_LAPSED, true);

const QUIET: AgencyAccess = {
  state: 'FULL',
  notice: null,
  periodEnd: null,
  nextStateAt: null,
  nextState: null,
};

/** 403 for a write while the agency is read only. The body carries `code: AGENCY_RESTRICTED`. */
export class AgencyRestrictedException extends ForbiddenException {
  constructor() {
    super({
      statusCode: 403,
      error: 'Forbidden',
      code: AGENCY_RESTRICTED,
      message:
        "Your agency's plan has ended, so the workspace is read only. The Owner can renew it on the Subscription page.",
    });
  }
}

/** 403 for any call while the agency is suspended. The body carries `code: AGENCY_SUSPENDED`. */
export class AgencySuspendedException extends ForbiddenException {
  constructor(byPlatform: boolean) {
    super({
      statusCode: 403,
      error: 'Forbidden',
      code: AGENCY_SUSPENDED,
      message: byPlatform
        ? 'Your agency is suspended. Contact support to have it reactivated.'
        : "Your agency's plan ended and the grace period is over, so the workspace is suspended. The Owner can reactivate it on the Subscription page.",
    });
  }
}

/** Reads an agency's access state: one query (subscription with the agency's status). */
@Injectable()
export class AgencyAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionsService,
    private readonly settings: PlatformAccessSettingsService,
  ) {}

  /**
   * The state of `agencyId` now. The platform's own agency is never restricted. An agency with no subscription yet is
   * given its trial (idempotent) rather than let through; any other failure is thrown, so nothing but the platform
   * agency ever passes unchecked.
   */
  async of(
    agencyId: string,
    now: Date = new Date(),
    startedById: string | null = null,
  ): Promise<AgencyAccess> {
    if (agencyId === PLATFORM_AGENCY_ID) return QUIET;
    let row = await this.read(agencyId);
    if (!row) {
      await this.subscriptions.startTrial(agencyId, now, startedById);
      row = await this.read(agencyId);
    }
    if (!row) {
      throw new InternalServerErrorException(
        'The subscription could not be read.',
      );
    }
    const overdue = await overdueSinceByAgency(this.prisma, [agencyId], now);
    const lengths = await this.settings.lengths();
    return accessOf(
      {
        status: row.status,
        currentPeriodEnd: row.currentPeriodEnd,
        cancelAtPeriodEnd: row.cancelAtPeriodEnd,
        graceUntil: row.graceUntil,
        overdueSince: overdue.get(agencyId) ?? null,
        agencySuspended: row.agency.status === 'SUSPENDED',
        lengths,
      },
      now,
    );
  }

  private read(agencyId: string) {
    return this.prisma.agencySubscription.findUnique({
      where: { agencyId },
      select: {
        status: true,
        currentPeriodEnd: true,
        cancelAtPeriodEnd: true,
        graceUntil: true,
        agency: { select: { status: true } },
      },
    });
  }
}

type GuardedRequest = Request & {
  user?: SessionUser;
  vendor?: VendorSession;
};

/**
 * Global guard, after `SessionGuard` (T-826, F-093, D-750). A public route has neither `request.user` nor
 * `request.vendor` and passes. A vendor portal session (T-1590, D-835) is held to its own agency's state like staff.
 * For a staff or vendor session it looks the agency's access state up once per request: `FULL` and `GRACE` pass; `RESTRICTED`
 * passes reads (GET, HEAD) and routes marked `@AllowWhenLapsed()`; `SUSPENDED` passes only the marked routes.
 */
@Injectable()
export class AgencyAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: AgencyAccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<GuardedRequest>();
    const user = request.user;
    const vendor = request.vendor;
    if (!user && !vendor) return true;
    const { state, notice } = user
      ? await this.access.of(user.agencyId, new Date(), user.id)
      : await this.access.of(vendor?.agencyId ?? '');
    if (state === 'FULL' || state === 'GRACE') return true;
    const allowed = this.reflector.getAllAndOverride<boolean | undefined>(
      ALLOW_WHEN_LAPSED,
      [context.getHandler(), context.getClass()],
    );
    if (allowed === true) return true;
    if (state === 'SUSPENDED') {
      throw new AgencySuspendedException(notice === 'SUSPENDED_BY_PLATFORM');
    }
    if (request.method === 'GET' || request.method === 'HEAD') return true;
    throw new AgencyRestrictedException();
  }
}
