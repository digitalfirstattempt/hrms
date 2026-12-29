import { randomUUID } from 'node:crypto';
import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { renderTemplate } from '@fa/shared';
import { isEmail } from 'class-validator';
import { AgencyBrandingService } from '../agency-branding/agency-branding.service.js';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { offerLetterScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { offerLetterMail } from '../mail/offer-letter-mail.js';
import {
  MAIL_SEND_FAILED,
  MailSendError,
  MailService,
  staffMailError,
} from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ListOfferLetterEmailsQuery } from './dto/list-offer-letter-emails.query.js';
import type {
  OfferLetterEmailPage,
  OfferLetterEmailResponse,
} from './dto/offer-letter-email.response.js';
import { OfferLettersService } from './offer-letters.service.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

export const NO_CANDIDATE_EMAIL =
  'The candidate has no email address. Add one on the candidate first.';
const FAILED =
  'The email could not be sent. Check the email settings on the server, then try again.';

const SELECT = {
  id: true,
  offerLetterId: true,
  offerLetter: { select: { version: true } },
  toEmail: true,
  subject: true,
  status: true,
  error: true,
  createdAt: true,
  sentBy: { select: PERSON_SELECT },
} satisfies Prisma.OfferLetterEmailSelect;

type Row = Prisma.OfferLetterEmailGetPayload<{ select: typeof SELECT }>;

function toResponse({ offerLetter, ...row }: Row): OfferLetterEmailResponse {
  return {
    ...row,
    version: offerLetter.version,
    error: staffMailError(row.error),
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Mailing an offer letter version to its candidate (T-790, D-123): the letter's PDF goes to the
 * candidate's email through `MailService`, and every attempt, sent or failed, is a row in
 * `offer_letter_emails` (who, when, to which address, which version, the result). That row is the audit
 * entry. The subject and note are the Owner's settings `offerLetters.emailSubject` and `offerLetters.emailText` (T-803),
 * read on each send. A person sends it by hand; nothing is sent automatically, and sending a version again is
 * allowed. Reading and sending follow the letter's scope (`offerLetterScope`, out of scope 404); the
 * controller limits both to `OFFER_LETTER_ROLES`. A mail failure never changes the letter.
 */
@Injectable()
export class OfferLetterEmailsService {
  private readonly logger = new Logger(OfferLetterEmailsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly letters: OfferLettersService,
    private readonly mail: MailService,
    private readonly settings: AppSettingsService,
    private readonly branding: AgencyBrandingService,
  ) {}

  /** The version's mail attempts, latest first. 404 when the letter is out of the caller's scope. */
  async list(
    caller: Caller,
    offerLetterId: string,
    query: ListOfferLetterEmailsQuery,
  ): Promise<OfferLetterEmailPage> {
    await this.letters.findOne(caller, offerLetterId);
    const where: Prisma.OfferLetterEmailWhereInput = {
      AND: [{ offerLetterId }, { offerLetter: offerLetterScope(caller) }],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.offerLetterEmail.findMany({
        where,
        select: SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.offerLetterEmail.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Mails the letter's PDF to the candidate. 404 out of scope, 409 while mail is not set up, 400 when
   * the candidate has no valid email, 502 (and a FAILED row) when the relay does not accept it.
   */
  async send(
    caller: Caller,
    offerLetterId: string,
  ): Promise<OfferLetterEmailResponse> {
    const letter = await this.letters.findOne(caller, offerLetterId, true);
    const { submission } = await this.prisma.offerLetter.findUniqueOrThrow({
      where: { id: offerLetterId },
      select: {
        submission: { select: { candidate: { select: { email: true } } } },
      },
    });
    const to = submission.candidate.email?.trim() ?? '';
    if (!isEmail(to)) throw new BadRequestException(NO_CANDIDATE_EMAIL);

    // The agency's own template; without one the retired Owner settings read as its default (T-1530).
    const wording = await this.branding.wording(caller, 'OFFER_LETTER_EMAIL', {
      subject: await this.settings.get(
        'offerLetters.emailSubject',
        caller.agencyId,
      ),
      body: await this.settings.get('offerLetters.emailText', caller.agencyId),
    });
    const values = {
      agencyName: wording.agencyName.replace(/\s+/g, ' ').trim(),
    };
    const message = offerLetterMail(
      letter,
      to,
      {
        ...values,
        subject: renderTemplate(wording.subject, values),
        body: renderTemplate(wording.body, values),
      },
      await this.branding.invoiceBranding(caller),
    );
    const base = {
      offerLetterId,
      toEmail: message.to,
      subject: message.subject,
      sentById: caller.id,
    };
    let messageId: string | null;
    try {
      ({ messageId } = await this.mail.send(message));
    } catch (err) {
      // "Email is not set up" (409) is not an attempt: it logs nothing and passes through.
      if (!(err instanceof MailSendError)) throw err;
      // The relay's reason is in the server log (MailService); staff see only the plain sentence (T-2414).
      // Best effort: a failed history write must not replace the 502 the user needs to see.
      await this.prisma.offerLetterEmail
        .create({
          data: { ...base, status: 'FAILED', error: MAIL_SEND_FAILED },
          select: { id: true },
        })
        .catch((writeErr: unknown) => {
          this.logger.error(
            `The failed mail for offer letter ${offerLetterId} was not logged (${writeErr instanceof Error ? writeErr.name : 'unknown error'}).`,
          );
        });
      throw new BadGatewayException(FAILED);
    }
    try {
      const row = await this.prisma.offerLetterEmail.create({
        data: { ...base, status: 'SENT', providerMessageId: messageId },
        select: SELECT,
      });
      return toResponse(row);
    } catch (err) {
      // The relay has the mail already: log the lost history row and still report success.
      this.logger.error(
        `Mail for offer letter ${offerLetterId} was sent but its log row was not written (${err instanceof Error ? err.name : 'unknown error'}).`,
      );
      return {
        id: randomUUID(),
        offerLetterId,
        version: letter.version,
        toEmail: message.to,
        subject: message.subject,
        status: 'SENT',
        error: null,
        sentBy: { id: caller.id, name: '', role: caller.role },
        createdAt: new Date().toISOString(),
      };
    }
  }
}
