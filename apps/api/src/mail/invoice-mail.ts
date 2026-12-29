import { renderTemplate } from '@fa/shared';
import type { InvoiceBranding } from '../agency-branding/invoice-branding.js';
import { sentenceDay } from '../common/date-only.js';
import { formatInr } from '../common/pdf.js';
import type { InvoiceResponse } from '../invoices/dto/invoice.response.js';
import { invoiceFileName, invoicePdf } from '../invoices/invoice-pdf.js';
import type { MailMessage } from './mail.service.js';

/**
 * The agency's wording of one mail (T-827, D-691): its name and the subject and body with their
 * `{{placeholders}}` (`AgencyTemplatesService.wording` reads the agency's own or the shipped default).
 */
export type MailWording = { agencyName: string; subject: string; body: string };

/** One line, so a name or code can never add a header or a blank line. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** The agency's wording filled with this invoice's values, and the invoice PDF attached. */
function withInvoicePdf(
  invoice: InvoiceResponse,
  contact: { name: string; email: string },
  wording: MailWording,
  branding: InvoiceBranding | null,
): MailMessage {
  const values = {
    contactName: oneLine(contact.name),
    agencyName: oneLine(wording.agencyName),
    invoiceNumber: invoice.number,
    amount: formatInr(invoice.totalPaise),
    outstanding: formatInr(invoice.outstandingPaise),
    dueDate: sentenceDay(invoice.dueDate),
  };
  return {
    to: contact.email,
    subject: oneLine(renderTemplate(wording.subject, values)),
    text: renderTemplate(wording.body, values),
    attachments: [
      {
        filename: invoiceFileName(invoice),
        content: invoicePdf(invoice, values.agencyName, branding),
        contentType: 'application/pdf',
      },
    ],
  };
}

/**
 * The mail that carries an invoice (T-511, D-099): the agency's note and the invoice PDF. The wording may
 * name the invoice, the amount and the due date, and nothing about staff or candidates.
 */
export function invoiceMail(
  invoice: InvoiceResponse,
  contact: { name: string; email: string },
  wording: MailWording,
  branding: InvoiceBranding | null = null,
): MailMessage {
  return withInvoicePdf(invoice, contact, wording, branding);
}

/**
 * The reminder for an overdue invoice (T-517, D-099): the agency's wording with what is still owed, and
 * the invoice PDF again. Like the invoice mail, nothing about staff or candidates.
 */
export function reminderMail(
  invoice: InvoiceResponse,
  contact: { name: string; email: string },
  wording: MailWording,
  branding: InvoiceBranding | null = null,
): MailMessage {
  return withInvoicePdf(invoice, contact, wording, branding);
}
