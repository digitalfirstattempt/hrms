import type { InvoiceResponse } from '../invoices/dto/invoice.response.js';
import { invoiceMail } from './invoice-mail.js';

vi.mock('../invoices/invoice-pdf.js', () => ({
  invoiceFileName: (invoice: { number: string }) =>
    `invoice-${invoice.number.replaceAll('/', '-')}.pdf`,
  invoicePdf: () => Buffer.from('%PDF-1.4 test'),
}));

const INVOICE = {
  code: 7,
  number: 'FA/26-27/0007',
  dueDate: '2026-11-12',
  totalPaise: 4_248_000,
  client: { id: 'c', name: 'Deepa Textiles' },
  lines: [{ candidateName: 'Deepa Candidate', requirementTitle: 'Telecaller' }],
} as unknown as InvoiceResponse;

describe('invoiceMail', () => {
  const mail = invoiceMail(INVOICE, {
    name: 'Deepa',
    email: 'deepa@example.test',
  });

  it('is addressed to the contact with a fixed subject', () => {
    expect(mail.to).toBe('deepa@example.test');
    expect(mail.subject).toBe('Invoice FA/26-27/0007 from First Attempt');
  });

  it('names the invoice, the amount and the due date', () => {
    expect(mail.text).toContain('Hello Deepa,');
    expect(mail.text).toContain('invoice FA/26-27/0007 from First Attempt');
    expect(mail.text).toContain('INR 42,480.00');
    expect(mail.text).toContain('12 Nov 2026');
  });

  it('carries the PDF only: no candidate or job in the text', () => {
    expect(mail.text).not.toContain('Candidate');
    expect(mail.text).not.toContain('Telecaller');
    expect(mail.attachments).toEqual([
      {
        filename: 'invoice-FA-26-27-0007.pdf',
        content: Buffer.from('%PDF-1.4 test'),
        contentType: 'application/pdf',
      },
    ]);
  });

  it('keeps a contact name on one line', () => {
    const odd = invoiceMail(INVOICE, {
      name: 'Deepa\r\nBcc: x@example.test',
      email: 'deepa@example.test',
    });
    expect(odd.text.split('\n')[0]).toBe('Hello Deepa Bcc: x@example.test,');
  });
});
