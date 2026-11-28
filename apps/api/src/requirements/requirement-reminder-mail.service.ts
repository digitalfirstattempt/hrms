import {
  BadGatewayException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { requirementScope } from '../common/data-scope.js';
import {
  MAIL_NOT_SET_UP,
  MAIL_SEND_FAILED,
  MailSendError,
  MailService,
  type MailMessage,
} from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { requirementReminderMail } from './requirement-reminder-mail.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const NOT_FOUND = 'This requirement was not found.';
const NOT_ASSIGNED =
  'Only the people assigned to this requirement now can send the reminder.';
const NOBODY = 'Nobody else is assigned to this requirement.';
const FAILED = 'The email could not be sent. Try again later.';

/**
 * The optional reminder email on a requirement (T-1768, Excel FLOW-052, D-1768). Only a person assigned to it at this
 * moment may send it, so a covered-in person can and the person they cover cannot, and an Owner or Manager who is not
 * assigned cannot either. It goes to the other people assigned now, the client's Manager in CC; every attempt is a row.
 */
@Injectable()
export class RequirementReminderMailService {
  private readonly logger = new Logger(RequirementReminderMailService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  async send(caller: Caller, id: string): Promise<{ recipients: number }> {
    if (!this.mail.isSetUp()) throw new ConflictException(MAIL_NOT_SET_UP);
    const row = await this.prisma.requirement.findFirst({
      where: { AND: [{ id }, requirementScope(caller), { archivedAt: null }] },
      select: {
        id: true,
        code: true,
        title: true,
        openings: true,
        client: {
          select: {
            name: true,
            manager: { select: { email: true, archivedAt: true } },
          },
        },
        assignments: {
          select: {
            user: {
              select: { id: true, name: true, email: true, archivedAt: true },
            },
          },
        },
      },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    const me = row.assignments.find((a) => a.user.id === caller.id);
    if (!me) throw new ForbiddenException(NOT_ASSIGNED);
    const message = requirementReminderMail({
      code: row.code,
      title: row.title,
      client: row.client.name,
      openings: row.openings,
      senderName: me.user.name,
      assigneeEmails: row.assignments
        .filter((a) => a.user.id !== caller.id && !a.user.archivedAt)
        .map((a) => a.user.email),
      managerEmail: row.client.manager.archivedAt
        ? null
        : row.client.manager.email,
    });
    if (!message) throw new ConflictException(NOBODY);
    let sent: { messageId?: string | null };
    try {
      sent = await this.mail.send(message);
    } catch (err) {
      if (err instanceof ConflictException) throw err;
      const reason =
        err instanceof MailSendError ? err.message : 'unknown error';
      this.logger.warn(`Requirement reminder email failed: ${reason}`);
      // The relay's reason (host, port, driver text) stays in the log, like every mail attempt row (T-2398a).
      await this.record(caller.id, row.id, message, 'FAILED', {
        error: MAIL_SEND_FAILED,
      });
      throw new BadGatewayException(FAILED);
    }
    await this.record(caller.id, row.id, message, 'SENT', {
      providerMessageId: sent?.messageId ?? null,
    });
    return {
      recipients: message.to.split(', ').length + (message.cc?.length ?? 0),
    };
  }

  /** The send history row. Best effort: a row that cannot be written is logged, never thrown. */
  private async record(
    sentById: string,
    requirementId: string,
    message: MailMessage,
    status: 'SENT' | 'FAILED',
    extra: { error?: string; providerMessageId?: string | null },
  ): Promise<void> {
    try {
      await this.prisma.requirementReminderEmail.create({
        data: {
          requirementId,
          sentById,
          toEmails: message.to,
          ccEmails: (message.cc ?? []).join(', '),
          subject: message.subject,
          status,
          error: extra.error ?? null,
          providerMessageId: extra.providerMessageId ?? null,
        },
      });
    } catch (err) {
      this.logger.warn(
        `Requirement reminder send history not saved: ${String(err)}`,
      );
    }
  }
}
