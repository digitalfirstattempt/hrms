import { randomUUID } from 'node:crypto';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { isEmail } from 'class-validator';
import { INVOICE_STANDING_LABEL } from '@fa/shared';
import { AgencyBrandingService } from '../agency-branding/agency-branding.service.js';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { invoiceScope } from '../common/data-scope.js';
import { addDays, indiaDay, sentenceDay } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { LIVE_DISPUTE_WHERE } from '../billing-disputes/dispute-totals.js';
import { invoiceMail, reminderMail } from '../mail/invoice-mail.js';
import {
  MAIL_SEND_FAILED,
  MAIL_TIMEOUT_MS,
  MailSendError,
  MailService,
  staffMailError,
  type MailMessage,
} from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  InvoiceEmailPage,
  InvoiceEmailResponse,
} from './dto/invoice-email.response.js';
import type { InvoiceResponse } from './dto/invoice.response.js';
import type { ListInvoiceEmailsQuery } from './dto/list-invoice-emails.query.js';
import { InvoicesService } from './invoices.service.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const NOT_FOUND = 'This invoice was not found.';
const VOID = 'A void invoice cannot be emailed.';
const FAILED =
  'The email could not be sent. Check the email settings on the server, then try again.';

const SELECT = {
  id: true,
  invoiceId: true,
  kind: true,
  toEmail: true,
  subject: true,
  status: true,
  error: true,
  createdAt: true,
  sentBy: { select: PERSON_SELECT },
} as const;

type Row = Prisma.InvoiceEmailGetPayload<{ select: typeof SELECT }>;

type Db = Prisma.TransactionClient;

/** The log fields an attempt has before the relay answers. */
type Attempt = Pick<
  Prisma.InvoiceEmailUncheckedCreateInput,
  'invoiceId' | 'kind' | 'toEmail' | 'subject' | 'sentById'
>;

/**
 * A reminder holds its lock while the relay answers, so the transaction outlives the mail timeout
 * (Prisma's default is 5 s).
 */
const REMINDER_TRANSACTION = {
  timeout: MAIL_TIMEOUT_MS + 10_000,
  maxWait: 10_000,
} as const;

function toResponse(row: Row): InvoiceEmailResponse {
  return {
    ...row,
    error: staffMailError(row.error),
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Mailing an invoice to its client (T-511, D-099) and reminding them of it once overdue (T-517): the
 * invoice PDF goes to the client's primary contact through `MailService`, and every attempt, sent or
 * failed, is a row in `invoice_emails` (`kind` INVOICE or REMINDER).
 * Reading and sending follow the invoice's scope (`invoiceScope`); the controller limits both to
 * `INVOICE_WRITE_ROLES`. A mail failure never changes the invoice.
 */
@Injectable()
export class InvoiceEmailsService {
  private readonly logger = new Logger(InvoiceEmailsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly invoices: InvoicesService,
    private readonly mail: MailService,
    private readonly settings: AppSettingsService,
    private readonly branding: AgencyBrandingService,
  ) {}

  /** The invoice's mail attempts, latest first. 404 when the invoice is out of the caller's scope. */
  async list(
    caller: Caller,
    invoiceId: string,
    query: ListInvoiceEmailsQuery,
  ): Promise<InvoiceEmailPage> {
    const where = { AND: [{ invoiceId }, { invoice: invoiceScope(caller) }] };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.invoiceEmail.findMany({
        where,
        select: SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.invoiceEmail.count({ where }),
    ]);
    if (total === 0) await this.assertVisible(caller, invoiceId);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Mails the invoice PDF to the client's primary contact. 404 out of scope, 409 for a void
   * invoice or while mail is not set up, 400 when the client has no primary contact with a valid
   * address, 502 (and a FAILED row) when the relay does not accept it.
   */
  async send(caller: Caller, invoiceId: string): Promise<InvoiceEmailResponse> {
    const invoice = await this.invoices.findOne(caller, invoiceId);
    if (invoice.status !== 'ISSUED') throw new ConflictException(VOID);
    const contact = await this.recipient(invoice);
    const message = invoiceMail(
      invoice,
      contact,
      await this.branding.wording(caller, 'INVOICE_EMAIL'),
      await this.branding.invoiceBranding(caller),
    );
    const row = await this.attempt(
      this.prisma,
      caller,
      this.attemptOf(caller, invoice, 'INVOICE', message),
      message,
    );
    if (!row) throw new BadGatewayException(FAILED);
    return toResponse(row);
  }

  /**
   * Reminds the client's primary contact of an overdue invoice (T-517, D-099), with the PDF again.
   * The rules of `send`, plus: 409 unless the invoice is overdue, and 409 while the last SENT
   * reminder is fewer than `invoices.reminderMinDays` India days old (a failed attempt does not
   * count). Reminders of one invoice queue on an advisory lock held until the attempt is logged,
   * so two at once can never both pass the gap.
   */
  async remind(
    caller: Caller,
    invoiceId: string,
  ): Promise<InvoiceEmailResponse> {
    const invoice = await this.invoices.findOne(caller, invoiceId);
    if (invoice.status !== 'ISSUED') throw new ConflictException(VOID);
    if (invoice.standing !== 'OVERDUE') {
      throw new ConflictException(
        `Only an overdue invoice gets a reminder; ${invoice.number} is ${INVOICE_STANDING_LABEL[invoice.standing].toLowerCase()}.`,
      );
    }
    // Early refusal so a disputed invoice never reaches mail setup; repeated under the lock below.
    await this.refuseWhileDisputed(this.prisma, invoiceId, invoice.number);
    const contact = await this.recipient(invoice);
    const minDays = await this.settings.get(
      'invoices.reminderMinDays',
      caller.agencyId,
    );
    const message = reminderMail(
      invoice,
      contact,
      await this.branding.wording(caller, 'INVOICE_REMINDER_EMAIL'),
      await this.branding.invoiceBranding(caller),
    );
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invoice_reminder:${invoiceId}`}))`;
      await this.refuseWhileDisputed(tx, invoiceId, invoice.number);
      const last = await tx.invoiceEmail.findFirst({
        where: { invoiceId, kind: 'REMINDER', status: 'SENT' },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      });
      if (last) {
        const lastDay = indiaDay(last.createdAt);
        const nextDay = addDays(lastDay, minDays);
        if (nextDay > indiaDay(new Date())) {
          throw new ConflictException(
            `A reminder for ${invoice.number} went on ${sentenceDay(lastDay)}. The next one can go on ${sentenceDay(nextDay)}.`,
          );
        }
      }
      return this.attempt(
        tx,
        caller,
        this.attemptOf(caller, invoice, 'REMINDER', message),
        message,
      );
    }, REMINDER_TRANSACTION);
    if (!row) throw new BadGatewayException(FAILED);
    return toResponse(row);
  }

  /** 409 while the invoice has a live dispute: collections is paused until it ends (T-1174, D-935). */
  private async refuseWhileDisputed(
    tx: Pick<PrismaService, 'invoice'> | Prisma.TransactionClient,
    invoiceId: string,
    number: string,
  ) {
    const disputed = await tx.invoice.count({
      where: { AND: [{ id: invoiceId }, LIVE_DISPUTE_WHERE] },
    });
    if (disputed > 0) {
      throw new ConflictException(
        `${number} is disputed. No reminder goes out until the dispute ends.`,
      );
    }
  }

  /** The client's primary, unarchived contact with a valid address; 400 naming the client otherwise. */
  private async recipient(
    invoice: InvoiceResponse,
  ): Promise<{ name: string; email: string }> {
    const contact = await this.prisma.clientContact.findFirst({
      where: { clientId: invoice.client.id, isPrimary: true, archivedAt: null },
      select: { name: true, email: true },
    });
    const email = contact?.email?.trim() ?? '';
    if (!contact || !isEmail(email)) {
      throw new BadRequestException(
        `${invoice.client.name} has no primary contact with a valid email address. Add one on the client first.`,
      );
    }
    return { name: contact.name, email };
  }

  private attemptOf(
    caller: Caller,
    invoice: InvoiceResponse,
    kind: Attempt['kind'],
    message: MailMessage,
  ): Attempt {
    return {
      invoiceId: invoice.id,
      kind,
      toEmail: message.to,
      subject: message.subject,
      sentById: caller.id,
    };
  }

  /**
   * Hands the mail to the relay and logs the attempt: the SENT row, or `null` once a FAILED row is
   * written (the caller answers 502). "Email is not set up" (409) is not an attempt, so it logs
   * nothing and passes through. If the mail went out but its SENT row cannot be written, the error
   * is logged and a SENT result is still returned (the user must not see a failure for a sent mail).
   */
  private async attempt(
    db: Db,
    caller: Caller,
    base: Attempt,
    message: MailMessage,
  ): Promise<Row | null> {
    let messageId: string | null;
    try {
      ({ messageId } = await this.mail.send(message));
    } catch (err) {
      if (!(err instanceof MailSendError)) throw err;
      // The relay's reason is in the server log (MailService); staff see only the plain sentence (T-2414).
      await db.invoiceEmail.create({
        data: { ...base, status: 'FAILED', error: MAIL_SEND_FAILED },
        select: { id: true },
      });
      return null;
    }
    return db.invoiceEmail
      .create({
        data: { ...base, status: 'SENT', providerMessageId: messageId },
        select: SELECT,
      })
      .catch((err: unknown): Row => {
        // The relay has the mail already; say so in the log rather than telling the user it failed.
        this.logger.error(
          `Mail for invoice ${base.invoiceId} was sent but its log row was not written (${err instanceof Error ? err.name : 'unknown error'}).`,
        );
        return {
          id: randomUUID(),
          invoiceId: base.invoiceId,
          kind: base.kind ?? 'INVOICE',
          toEmail: base.toEmail,
          subject: base.subject,
          status: 'SENT',
          error: null,
          createdAt: new Date(),
          sentBy: { id: caller.id, name: 'You', role: caller.role },
        };
      });
  }

  private async assertVisible(caller: Caller, invoiceId: string) {
    const found = await this.prisma.invoice.findFirst({
      where: { AND: [{ id: invoiceId }, invoiceScope(caller)] },
      select: { id: true },
    });
    if (!found) throw new NotFoundException(NOT_FOUND);
  }
}
