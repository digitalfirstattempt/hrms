import { sentenceDay } from '../common/date-only.js';
import { formatInr } from '../common/pdf.js';
import type { InvoiceResponse } from '../invoices/dto/invoice.response.js';
import {
  invoiceCode,
  invoiceFileName,
  invoicePdf,
} from '../invoices/invoice-pdf.js';
import type { MailMessage } from './mail.service.js';

const COMPANY = 'First Attempt';

/** One line, so a name or code can never add a header or a blank line. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * The fixed mail that carries an invoice (T-511, D-099): a short note and the invoice PDF. It names
 * the invoice, the amount and the due date, and nothing about staff or candidates.
 */
export function invoiceMail(
  invoice: InvoiceResponse,
  contact: { name: string; email: string },
): MailMessage {
  const code = invoiceCode(invoice.code);
  const bytes = invoicePdf(invoice);
  const text = [
    `Hello ${oneLine(contact.name)},`,
    '',
    `Please find attached invoice ${code} from ${COMPANY} for ${formatInr(invoice.totalPaise)}, due on ${sentenceDay(invoice.dueDate)}.`,
    '',
    'If you have a question about it, reply to this email.',
    '',
    'Thank you,',
    COMPANY,
  ].join('\n');
  return {
    to: contact.email,
    subject: `Invoice ${code} from ${COMPANY}`,
    text,
    attachments: [
      {
        filename: invoiceFileName(invoice),
        content: bytes,
        contentType: 'application/pdf',
      },
    ],
  };
}
