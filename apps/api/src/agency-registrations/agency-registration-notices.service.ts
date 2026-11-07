import { Injectable, Logger } from '@nestjs/common';
import {
  AGENCY_UNCONFIRMED_KEEP_DAYS,
  PLATFORM_AGENCY_ID,
  agencyRegistrationCode,
} from '@fa/shared';
import { createNotifications } from '../common/create-notifications.js';
import { PrismaService } from '../prisma/prisma.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export function agencyRequestNoticeKey(registrationId: string): string {
  return `agency-request:${registrationId}`;
}

/**
 * Platform notices for agency registration (T-1511, D-860): every platform admin gets one required bell notice when a
 * registration becomes PENDING_APPROVAL (once per admin and request: `notifications.documentKey`), and the hourly job
 * deletes registrations that never confirmed their email, since they hold a password hash.
 */
const PURGE_BATCH = 500;

@Injectable()
export class AgencyRegistrationNoticesService {
  private readonly logger = new Logger(AgencyRegistrationNoticesService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Tell the platform admins that a request waits for approval. Never throws: a failed notice never undoes the email check. */
  async confirmed(registration: {
    id: string;
    code: number;
    agencyName: string;
  }): Promise<void> {
    try {
      const admins = await this.prisma.user.findMany({
        where: {
          agencyId: PLATFORM_AGENCY_ID,
          role: 'BOSS',
          platformAdmin: true,
          archivedAt: null,
        },
        select: { id: true },
      });
      await createNotifications(
        this.prisma,
        admins.map((a) => ({
          userId: a.id,
          kind: 'AGENCY_REQUEST_PENDING' as const,
          documentKey: agencyRequestNoticeKey(registration.id),
          message: `New agency request ${agencyRegistrationCode(registration.code)}: ${registration.agencyName} confirmed its email and waits for approval.`,
        })),
        { skipDuplicates: true },
      );
    } catch (error) {
      this.logger.warn(
        `Agency request notice for registration ${registration.code} failed: ${error instanceof Error ? error.constructor.name : 'unknown error'}.`,
      );
    }
  }

  /** Delete registrations still waiting for their email check whose link expired more than the keep time ago. Returns how many. */
  async purgeUnconfirmed(now: Date = new Date()): Promise<number> {
    const where = {
      status: 'PENDING_VERIFICATION' as const,
      verifyExpiresAt: {
        lt: new Date(now.getTime() - AGENCY_UNCONFIRMED_KEEP_DAYS * DAY_MS),
      },
    };
    let total = 0;
    for (;;) {
      const stale = await this.prisma.agencyRegistration.findMany({
        where,
        select: { id: true },
        take: PURGE_BATCH,
      });
      if (stale.length === 0) break;
      const { count } = await this.prisma.agencyRegistration.deleteMany({
        where: { id: { in: stale.map((r) => r.id) }, ...where },
      });
      total += count;
      if (stale.length < PURGE_BATCH) break;
    }
    return total;
  }
}
