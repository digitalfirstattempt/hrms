import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import { createNotifications } from '../common/create-notifications.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { MailService } from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { PlatformInvoiceResponse } from './dto/platform-billing.response.js';
import {
  platformInvoiceIssuedMessage,
  platformInvoiceMail,
  platformInvoiceOverdueMessage,
} from './platform-invoice-mail.js';

/** How many overdue invoices one tick tells; the next tick takes the rest. */
const BATCH = 100;

export function platformInvoiceNoticeKey(
  kind: 'ISSUED' | 'OVERDUE',
  invoiceId: string,
): string {
  return `platform-invoice:${kind}:${invoiceId}`;
}

/**
 * Notices for platform invoices (T-1581, D-845): the agency's Owners get one required bell notice when an invoice is
 * issued (with the PDF by email) and one when it is overdue. Once per invoice and person is `notifications.documentKey`
 * (unique with `userId`). The mail goes only with the run that wrote the bell row, so a repeat issue call mails nothing.
 * Mail is best effort: a missing mail setup never fails an issue.
 */
@Injectable()
export class PlatformInvoiceNoticesService {
  private readonly logger = new Logger(PlatformInvoiceNoticesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  /** Tell the Owners of the invoice's agency that it was issued. Never throws. */
  async issued(invoice: PlatformInvoiceResponse): Promise<void> {
    try {
      if (invoice.agencyId === PLATFORM_AGENCY_ID) return;
      const owners = await this.owners(invoice.agencyId);
      const written = await createNotifications(
        this.prisma,
        owners.map((o) => ({
          userId: o.id,
          kind: 'PLATFORM_INVOICE_ISSUED' as const,
          documentKey: platformInvoiceNoticeKey('ISSUED', invoice.id),
          message: platformInvoiceIssuedMessage(invoice),
        })),
        { skipDuplicates: true },
      );
      if (written === 0) return;
      const link = `${this.config.getOrThrow<string>('WEB_ORIGIN')}/plan-billing`;
      for (const owner of owners) {
        try {
          await this.mail.send(
            platformInvoiceMail({
              to: owner.email,
              ownerName: owner.name,
              invoice,
              link,
            }),
          );
        } catch (error) {
          this.logger.warn(
            `Platform invoice ${invoice.number} was not mailed: ${error instanceof Error ? error.constructor.name : 'unknown error'}.`,
          );
        }
      }
    } catch (error) {
      this.logger.warn(
        `Platform invoice ${invoice.number} notice failed: ${error instanceof Error ? error.constructor.name : 'unknown error'}.`,
      );
    }
  }

  /** Tell the Owners of every issued, unpaid invoice past its due day that has no overdue notice yet. */
  async overdueDue(now: Date = new Date()): Promise<{ told: number }> {
    const today = indiaDay(now);
    const rows = await this.prisma.$queryRaw<
      {
        id: string;
        agencyId: string;
        number: string;
        totalPaise: number;
        dueDate: Date;
      }[]
    >`
      SELECT i."id", i."agencyId", i."number", i."totalPaise", i."dueDate"
      FROM "platform_invoices" i
      WHERE i."status" = 'ISSUED'
        AND i."agencyId" <> ${PLATFORM_AGENCY_ID}
        AND i."dueDate" < ${toDbDate(today)}
        AND i."totalPaise" > (
          SELECT COALESCE(SUM(x."amountPaise"), 0)
          FROM "platform_payments" x
          WHERE x."invoiceId" = i."id" AND x."reversedAt" IS NULL
        )
        AND NOT EXISTS (
          SELECT 1 FROM "notifications" n
          WHERE n."kind" = 'PLATFORM_INVOICE_OVERDUE'
            AND n."documentKey" = 'platform-invoice:OVERDUE:' || i."id"
        )
      ORDER BY i."dueDate" ASC
      LIMIT ${BATCH}`;
    let told = 0;
    for (const row of rows) {
      const owners = await this.owners(row.agencyId);
      told += await createNotifications(
        this.prisma,
        owners.map((o) => ({
          userId: o.id,
          kind: 'PLATFORM_INVOICE_OVERDUE' as const,
          documentKey: platformInvoiceNoticeKey('OVERDUE', row.id),
          message: platformInvoiceOverdueMessage({
            number: row.number,
            totalPaise: row.totalPaise,
            dueDate: fromDbDate(row.dueDate),
          }),
        })),
        { skipDuplicates: true },
      );
    }
    return { told };
  }

  private owners(agencyId: string) {
    return this.prisma.user.findMany({
      where: { agencyId, role: 'BOSS', archivedAt: null },
      select: { id: true, name: true, email: true },
    });
  }
}
