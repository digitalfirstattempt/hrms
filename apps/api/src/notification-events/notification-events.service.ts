import { BadRequestException, Injectable } from '@nestjs/common';
import {
  NOTIFICATION_KIND_LABEL,
  NOTIFICATION_KINDS,
  isClientFinanceNotificationKind,
  isEmail,
  isPopupNotificationKind,
  isRequiredNotificationKind,
  mayReceiveNotificationCopy,
  type NotificationKind,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import { addDays, indiaDayStart, isRealDay } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { MailService, staffMailError } from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ListNotificationEmailsQuery,
  NotificationEmailLogItem,
  NotificationEmailLogPage,
} from './dto/notification-email-log.dto.js';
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

/** The fields of one send log row (T-2168, D-2168): never the email text. */
const EMAIL_SELECT = {
  id: true,
  kind: true,
  reminder: true,
  subject: true,
  cc: true,
  status: true,
  error: true,
  createdAt: true,
  sentAt: true,
  user: { select: { name: true, email: true } },
  vendorUser: {
    select: { email: true, name: true, vendor: { select: { name: true } } },
  },
} satisfies Prisma.NotificationEmailSelect;

type EmailRow = Prisma.NotificationEmailGetPayload<{
  select: typeof EMAIL_SELECT;
}>;

/** The sentence for a CC list with an address the shared email rule refuses. */
export const CC_EMAILS_MESSAGE = 'Enter valid email addresses to copy.';

/**
 * Whether a CC list may be saved (T-2441a, D-22441a): the PUT sends the whole list, so an address already stored is
 * kept as it is and only a new one must pass the shared email rule (`isEmail`, the one `@IsEmailAddress` reads). The
 * DTO keeps class-validator's looser `@IsEmail` shape check, as the site GSTIN keeps its shape check (D-22441).
 */
export function newCcEmailsValid(cc: string[], stored: string[]): boolean {
  const kept = new Set(stored);
  return cc.every((email) => kept.has(email) || isEmail(email));
}

const DEFAULT_RULE: Omit<Rule, 'kind'> = {
  inApp: true,
  email: false,
  recipientRoles: [],
  recipientUserIds: [],
  ccEmails: [],
  reminderAfterHours: null,
};

/** The rule of a kind the agency never saved: in-app only, but a popup kind emails the person (T-2343, D-22343). */
function defaultRule(kind: NotificationKind): Rule {
  return { kind, ...DEFAULT_RULE, email: isPopupNotificationKind(kind) };
}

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
          ruleOf.get(kind) ?? defaultRule(kind),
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
    if (dto.ccEmails.length > 0) {
      const stored = await this.prisma.notificationEventSetting.findUnique({
        where: { agencyId_kind: { agencyId: caller.agencyId, kind } },
        select: { ccEmails: true },
      });
      if (!newCcEmailsValid(dto.ccEmails, stored?.ccEmails ?? [])) {
        throw new BadRequestException(CC_EMAILS_MESSAGE);
      }
    }
    const people = await this.people(caller, dto.recipientUserIds);
    if (people.size !== dto.recipientUserIds.length) {
      throw new BadRequestException(
        'Choose active people of your agency as recipients.',
      );
    }
    // A finance or pay notice names records and pay only Owners and Accounts may read (NEW-012, D-2148); a client
    // finance notice may also go to Managers, each only for their own clients (T-2168a, D-22168a).
    if (
      dto.recipientRoles.some((r) => !mayReceiveNotificationCopy(kind, r)) ||
      [...people.values()].some(
        (p) => !mayReceiveNotificationCopy(kind, p.role),
      )
    ) {
      throw new BadRequestException(
        isClientFinanceNotificationKind(kind)
          ? "This notice is about a client's billing, so only Owners, Accounts and Managers (for their own clients) can get a copy."
          : 'This notice is about finance or pay, so only Owners and Accounts can get a copy.',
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

  /**
   * The agency's notification email send log (T-2168, D-2168), newest first: every email of the caller's agency,
   * staff and vendor ones alike, filtered by kind, status and the India days it was queued (both inclusive).
   */
  async emails(
    caller: Caller,
    query: ListNotificationEmailsQuery,
  ): Promise<NotificationEmailLogPage> {
    const filters: Prisma.NotificationEmailWhereInput[] = [
      { agencyId: caller.agencyId },
    ];
    if (query.kind) filters.push({ kind: query.kind });
    if (query.status) filters.push({ status: query.status });
    for (const [label, day] of [
      ['from', query.from],
      ['to', query.to],
    ] as const) {
      if (day !== undefined && !isRealDay(day)) {
        throw new BadRequestException(`Enter a real ${label} date.`);
      }
    }
    if (query.from && query.to && query.to < query.from) {
      throw new BadRequestException('The to date is before the from date.');
    }
    if (query.from) {
      filters.push({ createdAt: { gte: indiaDayStart(query.from) } });
    }
    if (query.to) {
      filters.push({ createdAt: { lt: indiaDayStart(addDays(query.to, 1)) } });
    }
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({
        OR: [
          { subject: contains },
          { user: { email: contains } },
          { user: { name: contains } },
          { vendorUser: { email: contains } },
          { vendorUser: { vendor: { name: contains } } },
        ],
      });
    }
    const where: Prisma.NotificationEmailWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.notificationEmail.findMany({
        where,
        select: EMAIL_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.notificationEmail.count({ where }),
    ]);
    return {
      items: rows.map(toLogItem),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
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

function toLogItem(row: EmailRow): NotificationEmailLogItem {
  const vendor = row.vendorUser;
  return {
    id: row.id,
    kind: row.kind,
    label: NOTIFICATION_KIND_LABEL[row.kind],
    reminder: row.reminder,
    subject: row.subject,
    recipientName: vendor
      ? (vendor.name ?? vendor.vendor.name)
      : (row.user?.name ?? ''),
    recipientEmail: vendor ? vendor.email : (row.user?.email ?? ''),
    toVendor: vendor !== null,
    ccCount: row.cc.length,
    status: row.status,
    // A FAILED row saved before T-2398a may hold the relay's raw reason; SKIPPED reasons are our own sentences.
    error: row.status === 'FAILED' ? staffMailError(row.error) : row.error,
    createdAt: row.createdAt.toISOString(),
    sentAt: row.sentAt?.toISOString() ?? null,
  };
}
