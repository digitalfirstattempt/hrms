import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  NOTIFICATION_KIND_LABEL,
  NOTIFICATION_KINDS,
  isRequiredNotificationKind,
  type NotificationKind,
} from '@fa/shared';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { isPlatformOperator } from '../common/agency.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  PlatformNotificationEventListResponse,
  PlatformNotificationEventResponse,
  SetPlatformNotificationEventDto,
} from './dto/platform-notification-event.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId' | 'platformAdmin'>;

/**
 * Platform-wide switches for bell kinds (T-1633, D-1180). Only a platform admin reads or sets them (403 before any
 * query). A kind with no row is on; `createNotifications` drops every kind that is off. Required kinds stay on.
 */
@Injectable()
export class PlatformNotificationEventsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(caller: Caller): Promise<PlatformNotificationEventListResponse> {
    assertPlatform(caller);
    const rows = await this.prisma.platformNotificationEvent.findMany({
      select: { kind: true, enabled: true },
    });
    const off = new Set(rows.filter((r) => !r.enabled).map((r) => r.kind));
    return {
      items: NOTIFICATION_KINDS.map((kind) => toResponse(kind, !off.has(kind))),
    };
  }

  async set(
    caller: Caller,
    kind: NotificationKind,
    body: SetPlatformNotificationEventDto,
  ): Promise<PlatformNotificationEventResponse> {
    assertPlatform(caller);
    if (!body.enabled && isRequiredNotificationKind(kind)) {
      throw new BadRequestException(
        'This notification is required and cannot be switched off.',
      );
    }
    const args = {
      where: { kind },
      create: { kind, enabled: body.enabled, updatedById: caller.id },
      update: { enabled: body.enabled, updatedById: caller.id },
    };
    try {
      await this.prisma.platformNotificationEvent.upsert(args);
    } catch (error) {
      // Two first writes for the same kind can both miss the row; the loser retries once as an update.
      if (!isUniqueViolation(error)) throw error;
      await this.prisma.platformNotificationEvent.upsert(args);
    }
    return toResponse(kind, body.enabled);
  }
}

function toResponse(
  kind: NotificationKind,
  enabled: boolean,
): PlatformNotificationEventResponse {
  return {
    kind,
    label: NOTIFICATION_KIND_LABEL[kind],
    enabled,
    required: isRequiredNotificationKind(kind),
  };
}

function assertPlatform(caller: Caller): void {
  if (!isPlatformOperator(caller)) {
    throw new ForbiddenException('You do not have permission to do this.');
  }
}
