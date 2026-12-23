import {
  BadGatewayException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { joiningsReach } from '../joinings/joinings-reach.js';
import { fromDbDate } from '../common/date-only.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import {
  MAIL_NOT_SET_UP,
  MAIL_SEND_FAILED,
  MailSendError,
  MailService,
  type MailMessage,
} from '../mail/mail.service.js';
import { mailClientName } from '../mail/mail-recipients.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { replacementReminderMail } from './replacement-reminder-mail.js';

type Caller = Pick<
  SessionUser,
  'id' | 'role' | 'reportsToId' | 'agencyId' | 'recordScope' | 'branch'
>;

const NOT_FOUND = 'This replacement case was not found.';
const CLOSED = 'This replacement case is already closed.';
const TOO_SOON =
  'A reminder for this case was sent a moment ago. Wait a few minutes before sending another.';
/** A case gets at most one reminder in this window, keyed off the send history. */
export const REMINDER_WINDOW_MS = 5 * 60 * 1000;
const FAILED = 'The email could not be sent. Try again later.';
/** How long the locked check, send and history write may take; a second click waits at most this long. */
const REMINDER_SEND_TIMEOUT_MS = 60_000;

/**
 * Emails the people on an open replacement case when someone chooses to (T-1719, FLOW-043); never on a schedule.
 * The case is read through the caller's joining write scope (404 outside it), so a Recruiter can mail about their own
 * placement, a TL about their team's and the clients whose onboarding they own and a Manager about their clients'. The scope check comes first, so a caller outside
 * it gets 404 whether or not mail is set up (T-2402); then 409 when the case is closed or mail is not set up, 502 when
 * the relay refuses.
 */
@Injectable()
export class ReplacementReminderMailService {
  private readonly logger = new Logger(ReplacementReminderMailService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  async send(caller: Caller, id: string): Promise<{ recipients: number }> {
    const row = await this.prisma.replacementCase.findFirst({
      where: {
        AND: [
          { id },
          {
            originalJoining: {
              AND: [
                joiningsReach(caller, true),
                { submission: LIVE_SUBMISSION },
              ],
            },
          },
        ],
      },
      select: {
        id: true,
        status: true,
        deadlineOn: true,
        originalJoining: {
          select: {
            submission: {
              select: {
                owner: { select: { email: true } },
                candidate: {
                  select: {
                    name: true,
                    vendor: { select: { contactEmail: true } },
                  },
                },
                requirement: {
                  select: {
                    showClientName: true,
                    client: {
                      select: {
                        name: true,
                        manager: { select: { email: true, archivedAt: true } },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    if (row.status !== 'OPEN') throw new ConflictException(CLOSED);
    if (!this.mail.isSetUp()) throw new ConflictException(MAIL_NOT_SET_UP);
    const s = row.originalJoining.submission;
    const { client } = s.requirement;
    const vendorEmail = s.candidate.vendor?.contactEmail ?? null;
    const message = replacementReminderMail({
      candidate: s.candidate.name,
      client: mailClientName(s.requirement, { vendorEmail }),
      deadlineOn: fromDbDate(row.deadlineOn),
      recruiterEmail: s.owner.email,
      vendorEmail,
      managerEmail: client.manager.archivedAt ? null : client.manager.email,
    });
    // One reminder at a time per case (the payout audit): the case row is locked for the check, the send and the history
    // row, so a second click waits and then finds the first one's SENT row (409) instead of sending a second mail. `FOR
    // NO KEY UPDATE`, not `FOR UPDATE`: the history row, written on its own connection so it stays best effort, takes the
    // foreign key's `FOR KEY SHARE` on the case, which `FOR UPDATE` would block until this transaction ends.
    const failed = await this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "replacement_cases" WHERE "id" = ${row.id} FOR NO KEY UPDATE`;
        const current = await tx.replacementCase.findUnique({
          where: { id: row.id },
          select: { status: true },
        });
        if (current?.status !== 'OPEN') throw new ConflictException(CLOSED);
        const recent = await tx.replacementReminderEmail.findFirst({
          where: {
            replacementCaseId: row.id,
            status: 'SENT',
            createdAt: { gte: new Date(Date.now() - REMINDER_WINDOW_MS) },
          },
          select: { id: true },
        });
        if (recent) throw new ConflictException(TOO_SOON);
        let sent: { messageId?: string | null };
        try {
          sent = await this.mail.send(message);
        } catch (err) {
          // Only a MailSendError is a mail failure; anything else is a bug and must surface.
          if (!(err instanceof MailSendError)) throw err;
          this.logger.warn(`Replacement reminder email failed: ${err.message}`);
          // The reason stays in the log; the history staff read holds only the plain sentence (T-2414).
          await this.record(caller.id, row.id, message, 'FAILED', {
            error: MAIL_SEND_FAILED,
          });
          return true;
        }
        await this.record(caller.id, row.id, message, 'SENT', {
          providerMessageId: sent?.messageId ?? null,
        });
        return false;
      },
      { timeout: REMINDER_SEND_TIMEOUT_MS, maxWait: 10_000 },
    );
    if (failed) throw new BadGatewayException(FAILED);
    return {
      recipients: message.to.split(', ').length + (message.cc?.length ?? 0),
    };
  }

  /** The send history row (T-1719 round 2, D-1743). Best effort: a row that cannot be written is logged, never thrown. */
  private async record(
    sentById: string,
    replacementCaseId: string,
    message: MailMessage,
    status: 'SENT' | 'FAILED',
    extra: { error?: string; providerMessageId?: string | null },
  ): Promise<void> {
    try {
      await this.prisma.replacementReminderEmail.create({
        data: {
          replacementCaseId,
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
        `Replacement reminder send history not saved: ${String(err)}`,
      );
    }
  }
}
