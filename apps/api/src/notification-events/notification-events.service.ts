import { BadRequestException, Injectable } from '@nestjs/common';
import {
  NOTIFICATION_KIND_LABEL,
  NOTIFICATION_KINDS,
  isRequiredNotificationKind,
  mayReceiveNotificationCopy,
  type NotificationKind,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import type { Prisma } from '../generated/prisma/client.js';
import { MailService } from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  NotificationEventListResponse,
  NotificationEventRecipient,
  NotificationEventResponse,
  SetNotificationEventDto,
} from './dto/notification-event.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const RULE_SELECT = {
  kind: true,
  inApp: true,
  email: true,
  recipientRoles: true,
  recipientUserIds: true,
  ccEmails: true,
  reminderAfterHours: true,
} satisfies Prisma.NotificationEventSettingSelect;

type Rule = Prisma.NotificationEventSettingGetPayload<{
  select: typeof RULE_SELECT;
}>;

const DEFAULT_RULE: Omit<Rule, 'kind'> = {
  inApp: true,
  email: false,
  recipientRoles: [],
  recipientUserIds: [],
  ccEmails: [],
  reminderAfterHours: null,
};

/**
 * The agency Owner's delivery rule per notification kind (T-2148, D-2148): in-app and email switches, extra
 * recipients (roles or people of the agency), CC addresses and the unread reminder. `@Roles('BOSS')` on the
 * controller; every read and write is bound to the caller's agency. `createNotifications` applies the rules and
 * `NotificationEmailRunner` sends the mail.
 */
@Injectable()
export class NotificationEventsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  async list(caller: Caller): Promise<NotificationEventListResponse> {
    const [rules, off] = await this.prisma.$transaction([
      this.prisma.notificationEventSetting.findMany({
        where: { agencyId: caller.agencyId },
        select: RULE_SELECT,
      }),
      this.prisma.platformNotificationEvent.findMany({
        where: { enabled: false },
        select: { kind: true },
      }),
    ]);
    const ruleOf = new Map(rules.map((r) => [r.kind, r]));
    const offKinds = new Set(off.map((o) => o.kind));
    const people = await this.people(
      caller,
      rules.flatMap((r) => r.recipientUserIds),
    );
    return {
      items: NOTIFICATION_KINDS.map((kind) =>
        toResponse(
          kind,
          ruleOf.get(kind) ?? { kind, ...DEFAULT_RULE },
          !offKinds.has(kind),
          people,
        ),
      ),
      emailSetUp: this.mail.isSetUp(),
    };
  }

  async set(
    caller: Caller,
    kind: NotificationKind,
    dto: SetNotificationEventDto,
  ): Promise<NotificationEventResponse> {
    if (!dto.inApp && isRequiredNotificationKind(kind)) {
      throw new BadRequestException(
        'This notification is required, so its in-app notice stays on.',
      );
    }
    const reminderAfterHours = dto.reminderAfterHours ?? null;
    if (reminderAfterHours !== null && !(dto.inApp && dto.email)) {
      throw new BadRequestException(
        'A reminder emails an unread in-app notice, so switch on both in-app and email first.',
      );
    }
    const people = await this.people(caller, dto.recipientUserIds);
    if (people.size !== dto.recipientUserIds.length) {
      throw new BadRequestException(
        'Choose active people of your agency as recipients.',
      );
    }
    // A finance or pay notice names records and pay only Owners and Accounts may read (NEW-012, D-2148).
    if (
      dto.recipientRoles.some((r) => !mayReceiveNotificationCopy(kind, r)) ||
      [...people.values()].some(
        (p) => !mayReceiveNotificationCopy(kind, p.role),
      )
    ) {
      throw new BadRequestException(
        'This notice is about finance or pay, so only Owners and Accounts can get a copy.',
      );
    }
    const data = {
      inApp: dto.inApp,
      email: dto.email,
      recipientRoles: dto.recipientRoles,
      recipientUserIds: dto.recipientUserIds,
      ccEmails: dto.ccEmails,
      reminderAfterHours,
      updatedById: caller.id,
    };
    const [rule, off] = await this.prisma.$transaction([
      this.prisma.notificationEventSetting.upsert({
        where: { agencyId_kind: { agencyId: caller.agencyId, kind } },
        create: { agencyId: caller.agencyId, kind, ...data },
        update: data,
        select: RULE_SELECT,
      }),
      this.prisma.platformNotificationEvent.findFirst({
        where: { kind, enabled: false },
        select: { kind: true },
      }),
    ]);
    return toResponse(kind, rule, off === null, people);
  }

  /** The active people of the caller's agency among `ids`. */
  private async people(
    caller: Caller,
    ids: readonly string[],
  ): Promise<Map<string, NotificationEventRecipient>> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.user.findMany({
      where: {
        AND: [inAgency(caller), { id: { in: [...ids] }, archivedAt: null }],
      },
      select: { id: true, name: true, role: true },
    });
    return new Map(rows.map((r) => [r.id, r]));
  }
}

function toResponse(
  kind: NotificationKind,
  rule: Rule,
  platformEnabled: boolean,
  people: Map<string, NotificationEventRecipient>,
): NotificationEventResponse {
  return {
    kind,
    label: NOTIFICATION_KIND_LABEL[kind],
    required: isRequiredNotificationKind(kind),
    platformEnabled,
    inApp: rule.inApp,
    email: rule.email,
    recipientRoles: rule.recipientRoles,
    // An archived or moved person stays on the stored rule but is never told; the screen shows only who is told.
    recipients: rule.recipientUserIds.flatMap((id) => {
      const p = people.get(id);
      return p ? [p] : [];
    }),
    ccEmails: rule.ccEmails,
    reminderAfterHours: rule.reminderAfterHours,
  };
}
