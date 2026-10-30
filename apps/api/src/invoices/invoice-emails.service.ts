import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { isEmail } from 'class-validator';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { invoiceScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { invoiceMail } from '../mail/invoice-mail.js';
import { MailSendError, MailService } from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  InvoiceEmailPage,
  InvoiceEmailResponse,
} from './dto/invoice-email.response.js';
import type { ListInvoiceEmailsQuery } from './dto/list-invoice-emails.query.js';
import { InvoicesService } from './invoices.service.js';

type Caller = Pick<SessionUser, 'id' | 'role'>;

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

function toResponse(row: Row): InvoiceEmailResponse {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

/**
 * Mailing an invoice to its client (T-511, D-099): the invoice PDF goes to the client's primary
 * contact through `MailService`, and every attempt, sent or failed, is a row in `invoice_emails`.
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
    const message = invoiceMail(invoice, { name: contact.name, email });
    const base = {
      invoiceId,
      kind: 'INVOICE',
      toEmail: email,
      subject: message.subject,
      sentById: caller.id,
    } as const;
    let messageId: string | null;
    try {
      ({ messageId } = await this.mail.send(message));
    } catch (err) {
      // "Email is not set up" (409) is not an attempt, so nothing is logged.
      if (!(err instanceof MailSendError)) throw err;
      await this.prisma.invoiceEmail.create({
        data: { ...base, status: 'FAILED', error: err.message },
        select: { id: true },
      });
      throw new BadGatewayException(FAILED);
    }
    const row = await this.prisma.invoiceEmail
      .create({
        data: { ...base, status: 'SENT', providerMessageId: messageId },
        select: SELECT,
      })
      .catch((err: unknown) => {
        // The relay has the mail already; say so in the log rather than telling the user it failed.
        this.logger.error(
          `Mail for invoice ${invoiceId} was sent but its log row was not written.`,
        );
        throw err;
      });
    return toResponse(row);
  }

  private async assertVisible(caller: Caller, invoiceId: string) {
    const found = await this.prisma.invoice.findFirst({
      where: { AND: [{ id: invoiceId }, invoiceScope(caller)] },
      select: { id: true },
    });
    if (!found) throw new NotFoundException(NOT_FOUND);
  }
}
