import { Injectable, Logger } from '@nestjs/common';
import { fromDbDate } from '../common/date-only.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { joiningConfirmationMail } from './joining-confirmation-mail.js';
import {
  MAIL_SEND_FAILED,
  MailSendError,
  MailService,
  type MailMessage,
} from './mail.service.js';

/**
 * The confirmation a move to Joined emails (T-1639): recruiter, the vendor's mapped recruiter (T-2045) and vendor, the recruiter's reporting manager in CC. Every attempt, sent or refused, is a `joining_emails` row (T-1728). Best effort and
 * after the move has committed: mail not set up or a refused send is logged and never undoes or fails the
 * move. Call it once per move to Joined, from the controllers.
 */
@Injectable()
export class JoiningConfirmationService {
  private readonly logger = new Logger(JoiningConfirmationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  async send(submissionId: string): Promise<void> {
    // Mail not set up is a choice, not an attempt: nothing is sent, so no history row (D-1728b).
    if (!this.mail.isSetUp()) return;
    try {
      const s = await this.prisma.submission.findUnique({
        where: { id: submissionId },
        select: {
          owner: {
            select: {
              email: true,
              reportsTo: { select: { email: true, archivedAt: true } },
            },
          },
          joining: { select: { joiningDate: true } },
          candidate: {
            select: {
              name: true,
              vendor: {
                select: {
                  contactEmail: true,
                  recruiter: { select: { email: true, archivedAt: true } },
                },
              },
            },
          },
          requirement: {
            select: {
              title: true,
              client: {
                select: {
                  name: true,
                  manager: { select: { email: true, archivedAt: true } },
                },
              },
            },
          },
        },
      });
      if (!s) {
        // No submission, so no row can point at it (the history has a foreign key): the log is all there is.
        this.logger.warn(
          `Joining confirmation email skipped: submission ${submissionId} not found`,
        );
        return;
      }
      const { client } = s.requirement;
      // CC the recruiter's reporting manager (FLOW-040). Without one, or an archived one, fall back to the
      // client's Manager so the line is never left uncopied.
      const reporting = s.owner.reportsTo;
      const manager =
        reporting && !reporting.archivedAt ? reporting : client.manager;
      // The vendor's mapped recruiter now (T-2045, D-2113), not the one credited when the candidate was submitted.
      const mapped = s.candidate.vendor?.recruiter ?? null;
      const message = joiningConfirmationMail({
        candidate: s.candidate.name,
        client: client.name,
        position: s.requirement.title,
        joiningDate: s.joining ? fromDbDate(s.joining.joiningDate) : null,
        recruiterEmail: s.owner.email,
        vendorEmail: s.candidate.vendor?.contactEmail ?? null,
        mappedRecruiterEmail:
          mapped && !mapped.archivedAt ? mapped.email : null,
        managerEmail: manager.archivedAt ? null : manager.email,
      });
      try {
        const receipt = await this.mail.send(message);
        await this.record(submissionId, message, 'SENT', {
          providerMessageId: receipt.messageId,
        });
      } catch (err) {
        const reason = err instanceof MailSendError ? err.message : String(err);
        this.logger.warn(`Joining confirmation email failed: ${reason}`);
        // Staff read this row (GET /submissions/:id/joining-emails): the relay's reason stays in the log (T-2398a).
        await this.record(submissionId, message, 'FAILED', {
          error: MAIL_SEND_FAILED,
        });
      }
    } catch (err) {
      // Failed before there was a message (lookup or building it): a FAILED row with no addresses.
      const reason = err instanceof MailSendError ? err.message : String(err);
      this.logger.warn(`Joining confirmation email failed: ${reason}`);
      await this.record(
        submissionId,
        { to: '', subject: 'Joining confirmation (not built)', text: '' },
        'FAILED',
        { error: MAIL_SEND_FAILED },
      );
    }
  }

  /** The send history row (T-1728). Best effort too: a row that cannot be written is logged, never thrown. */
  private async record(
    submissionId: string,
    message: MailMessage,
    status: 'SENT' | 'FAILED',
    extra: { error?: string; providerMessageId?: string | null },
  ): Promise<void> {
    try {
      await this.prisma.joiningEmail.create({
        data: {
          submissionId,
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
        `Joining confirmation send history not saved: ${String(err)}`,
      );
    }
  }
}
