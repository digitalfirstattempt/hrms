import { Injectable, Logger } from '@nestjs/common';
import { fromDbDate } from '../common/date-only.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { joiningConfirmationMail } from './joining-confirmation-mail.js';
import { MailSendError, MailService } from './mail.service.js';

/**
 * The confirmation a move to Joined emails (T-1639): recruiter and vendor, Manager in CC. Best effort and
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
    if (!this.mail.isSetUp()) return;
    try {
      const s = await this.prisma.submission.findUnique({
        where: { id: submissionId },
        select: {
          owner: { select: { email: true } },
          joining: { select: { joiningDate: true } },
          candidate: {
            select: { name: true, vendor: { select: { contactEmail: true } } },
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
      if (!s) return;
      const { client } = s.requirement;
      await this.mail.send(
        joiningConfirmationMail({
          candidate: s.candidate.name,
          client: client.name,
          position: s.requirement.title,
          joiningDate: s.joining ? fromDbDate(s.joining.joiningDate) : null,
          recruiterEmail: s.owner.email,
          vendorEmail: s.candidate.vendor?.contactEmail ?? null,
          managerEmail: client.manager.archivedAt ? null : client.manager.email,
        }),
      );
    } catch (err) {
      this.logger.warn(
        `Joining confirmation email failed: ${err instanceof MailSendError ? err.message : String(err)}`,
      );
    }
  }
}
