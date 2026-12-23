import { Injectable, Logger } from '@nestjs/common';
import { JOB_TEAM_SELECT, jobTeamOf } from '../common/vendor-row-lead.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { mailClientName, mailRecipients } from './mail-recipients.js';
import { MailSendError, MailService } from './mail.service.js';
import { selectedMail } from './selected-mail.js';

/**
 * The email a move to Selected sends (T-2364, D-22364): the same recipients as the joining confirmation (T-1639) —
 * the recruiter, the vendor's mapped recruiter and the vendor in To, the recruiter's reporting manager (else the
 * client's Manager) in CC. Sent once per submission: only when the submission's latest stage change is its first
 * move into Selected (a status change within Selected, a repeat move into Selected after leaving it, or a call with
 * no new move sends nothing). Best effort and after the move has committed: mail not set up, a lookup error or a
 * refused send is logged and never undoes or fails the move.
 */
@Injectable()
export class SelectedConfirmationService {
  private readonly logger = new Logger(SelectedConfirmationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  async send(submissionId: string): Promise<void> {
    if (!this.mail.isSetUp()) return;
    try {
      if (!(await this.isFirstMoveToSelected(submissionId))) return;
      const s = await this.prisma.submission.findUnique({
        where: { id: submissionId },
        select: {
          owner: {
            select: {
              email: true,
              reportsTo: {
                select: { id: true, role: true, email: true, archivedAt: true },
              },
            },
          },
          candidate: {
            select: {
              name: true,
              vendorId: true,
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
              ...JOB_TEAM_SELECT,
              title: true,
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
      });
      if (!s) {
        this.logger.warn(
          `Selected email skipped: submission ${submissionId} not found`,
        );
        return;
      }
      const { client } = s.requirement;
      const recipients = mailRecipients({
        owner: s.owner,
        vendorId: s.candidate.vendorId,
        jobTeam: jobTeamOf(s.requirement),
        vendor: s.candidate.vendor,
        clientManager: client.manager,
      });
      await this.mail.send(
        selectedMail({
          candidate: s.candidate.name,
          client: mailClientName(s.requirement, recipients),
          position: s.requirement.title,
          ...recipients,
        }),
      );
    } catch (err) {
      const reason = err instanceof MailSendError ? err.message : String(err);
      this.logger.warn(`Selected email failed: ${reason}`);
    }
  }

  /**
   * True when the submission's latest stage change moved it into Selected from another stage and no earlier change
   * did (the "not resent" rule, D-22364): the stage log is the record, so no history table is needed.
   */
  private async isFirstMoveToSelected(submissionId: string): Promise<boolean> {
    const latest = await this.prisma.submissionStageChange.findFirst({
      where: { submissionId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { fromStage: true, toStage: true },
    });
    if (
      !latest ||
      latest.toStage !== 'SELECTED' ||
      latest.fromStage === 'SELECTED'
    ) {
      return false;
    }
    const entries = await this.prisma.submissionStageChange.count({
      where: {
        submissionId,
        toStage: 'SELECTED',
        OR: [{ fromStage: null }, { fromStage: { not: 'SELECTED' } }],
      },
    });
    return entries === 1;
  }
}
