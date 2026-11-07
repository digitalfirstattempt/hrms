import type { MailMessage } from '../mail/mail.service.js';
import { formatRupees } from '../payments/rupees.js';
import { sentenceDay } from '../common/date-only.js';
import type { PlatformInvoiceResponse } from './dto/platform-billing.response.js';
import {
  platformInvoiceFileName,
  platformInvoicePdf,
} from './platform-invoice-pdf.js';

/** The bell sentence for an issued invoice (T-1581, D-845). */
export function platformInvoiceIssuedMessage(
  invoice: Pick<PlatformInvoiceResponse, 'number' | 'totalPaise' | 'dueDate'>,
): string {
  return `Invoice ${invoice.number} for ${formatRupees(invoice.totalPaise)} was issued to your agency. It is due on ${sentenceDay(invoice.dueDate)}.`;
}

/** The bell sentence for an unpaid invoice past its due day. */
export function platformInvoiceOverdueMessage(input: {
  number: string;
  totalPaise: number;
  dueDate: string;
}): string {
  return `Invoice ${input.number} for ${formatRupees(input.totalPaise)} was due on ${sentenceDay(input.dueDate)} and is not paid. Pay it to keep the workspace open.`;
}

/** The mail to the Owner with the invoice PDF attached (T-1581, D-845). Plain text. */
export function platformInvoiceMail(input: {
  to: string;
  ownerName: string;
  invoice: PlatformInvoiceResponse;
  link: string;
}): MailMessage {
  const { invoice } = input;
  return {
    to: input.to,
    subject: `Invoice ${invoice.number} for ${invoice.agencyName}`,
    text: [
      `Hello ${input.ownerName},`,
      '',
      `Invoice ${invoice.number} for the ${invoice.planName} plan of ${invoice.agencyName} is attached.`,
      `Amount: ${formatRupees(invoice.totalPaise)}. Due on ${sentenceDay(invoice.dueDate)}.`,
      '',
      `See it on the Plan billing page: ${input.link}`,
    ].join('\n'),
    attachments: [
      {
        filename: platformInvoiceFileName(invoice),
        content: platformInvoicePdf(invoice),
        contentType: 'application/pdf',
      },
    ],
  };
}
