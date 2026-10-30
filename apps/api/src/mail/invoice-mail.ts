import { sentenceDay } from '../common/date-only.js';
import { formatInr } from '../common/pdf.js';
import type { InvoiceResponse } from '../invoices/dto/invoice.response.js';
import { invoiceFileName, invoicePdf } from '../invoices/invoice-pdf.js';
import type { MailMessage } from './mail.service.js';

const COMPANY = 'First Attempt';

/** One line, so a name or code can never add a header or a blank line. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** A fixed note to the contact, signed by the company, with the invoice PDF attached. */
function withInvoicePdf(
  invoice: InvoiceResponse,
  contact: { name: string; email: string },
  subject: string,
  body: string[],
): MailMessage {
  const text = [
    `Hello ${oneLine(contact.name)},`,
    '',
    ...body,
    '',
    'Thank you,',
    COMPANY,
  ].join('\n');
  return {
    to: contact.email,
    subject,
    text,
    attachments: [
      {
        filename: invoiceFileName(invoice),
        content: invoicePdf(invoice),
        contentType: 'application/pdf',
      },
    ],
  };
}

/**
 * The fixed mail that carries an invoice (T-511, D-099): a short note and the invoice PDF. It names
 * the invoice, the amount and the due date, and nothing about staff or candidates.
 */
export function invoiceMail(
  invoice: InvoiceResponse,
  contact: { name: string; email: string },
): MailMessage {
  const { number } = invoice;
  return withInvoicePdf(invoice, contact, `Invoice ${number} from ${COMPANY}`, [
    `Please find attached invoice ${number} from ${COMPANY} for ${formatInr(invoice.totalPaise)}, due on ${sentenceDay(invoice.dueDate)}.`,
    '',
    'If you have a question about it, reply to this email.',
  ]);
}

/**
 * The fixed reminder for an overdue invoice (T-517, D-099): the due date, what is still owed and the
 * invoice PDF again. Like the invoice mail, nothing about staff or candidates.
 */
export function reminderMail(
  invoice: InvoiceResponse,
  contact: { name: string; email: string },
): MailMessage {
  const { number } = invoice;
  return withInvoicePdf(
    invoice,
    contact,
    `Reminder: invoice ${number} from ${COMPANY} is overdue`,
    [
      `This is a reminder that invoice ${number} from ${COMPANY} was due on ${sentenceDay(invoice.dueDate)}. ${formatInr(invoice.outstandingPaise)} of ${formatInr(invoice.totalPaise)} is still to be paid.`,
      '',
      'The invoice is attached again. If you have paid it already, reply to this email with the payment details and we will update our records.',
    ],
  );
}
