import type { InvoiceResponse } from '../invoices/dto/invoice.response.js';
import { NOTIFICATION_TEMPLATE_DEFAULTS } from '@fa/shared';
import { invoicePdf } from '../invoices/invoice-pdf.js';
import { invoiceMail, reminderMail, type MailWording } from './invoice-mail.js';

const WORDING = (
  key: 'INVOICE_EMAIL' | 'INVOICE_REMINDER_EMAIL',
): MailWording => ({
  agencyName: 'First Attempt',
  ...NOTIFICATION_TEMPLATE_DEFAULTS[key],
});

vi.mock('../invoices/invoice-pdf.js', () => ({
  invoiceFileName: (invoice: { number: string }) =>
    `invoice-${invoice.number.replaceAll('/', '-')}.pdf`,
  invoicePdf: vi.fn(() => Buffer.from('%PDF-1.4 test')),
}));

const INVOICE = {
  code: 7,
  number: 'FA/26-27/0007',
  dueDate: '2026-11-12',
  totalPaise: 4_248_000,
  outstandingPaise: 1_248_000,
  client: { id: 'c', name: 'Deepa Textiles' },
  lines: [{ candidateName: 'Deepa Candidate', requirementTitle: 'Telecaller' }],
} as unknown as InvoiceResponse;

describe('invoiceMail', () => {
  const mail = invoiceMail(
    INVOICE,
    { name: 'Deepa', email: 'deepa@example.test' },
    WORDING('INVOICE_EMAIL'),
  );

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
    const odd = invoiceMail(
      INVOICE,
      { name: 'Deepa\r\nBcc: x@example.test', email: 'deepa@example.test' },
      WORDING('INVOICE_EMAIL'),
    );
    expect(odd.text.split('\n')[0]).toBe('Hello Deepa Bcc: x@example.test,');
  });
});

describe("an agency's own wording", () => {
  it('fills its name and the invoice values, and keeps the subject on one line', () => {
    const mail = invoiceMail(
      INVOICE,
      { name: 'Deepa', email: 'deepa@example.test' },
      {
        agencyName: 'Deepa Staffing\nBcc: x@example.test',
        subject: 'Bill {{invoiceNumber}}\r\nfrom {{agencyName}}',
        body: 'Hi {{contactName}}, pay {{amount}} by {{dueDate}}. {{unknown}}',
      },
    );
    expect(mail.subject).toBe(
      'Bill FA/26-27/0007 from Deepa Staffing Bcc: x@example.test',
    );
    expect(mail.text).toBe(
      'Hi Deepa, pay INR 42,480.00 by 12 Nov 2026. {{unknown}}',
    );
  });
});

describe('reminderMail', () => {
  const mail = reminderMail(
    INVOICE,
    { name: 'Deepa', email: 'deepa@example.test' },
    WORDING('INVOICE_REMINDER_EMAIL'),
  );

  it('is addressed to the contact with a fixed subject that says it is overdue', () => {
    expect(mail.to).toBe('deepa@example.test');
    expect(mail.subject).toBe(
      'Reminder: invoice FA/26-27/0007 from First Attempt is overdue',
    );
  });

  it('names the due date, what is still owed and the total', () => {
    expect(mail.text).toContain('Hello Deepa,');
    expect(mail.text).toContain('was due on 12 Nov 2026');
    expect(mail.text).toContain('INR 12,480.00 of INR 42,480.00');
    expect(mail.text.endsWith('Thank you,\nFirst Attempt')).toBe(true);
  });

  it('attaches the PDF again and names no candidate or job', () => {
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
});

describe("another agency's invoice mails (T-2508d)", () => {
  it.each([
    [invoiceMail, 'INVOICE_EMAIL'],
    [reminderMail, 'INVOICE_REMINDER_EMAIL'],
  ] as const)('gives the PDF the agency name (%#)', (build, key) => {
    vi.mocked(invoicePdf).mockClear();
    const mail = build(
      INVOICE,
      { name: 'Deepa', email: 'deepa@example.test' },
      { ...WORDING(key), agencyName: 'Deepa Staffing' },
    );
    expect(invoicePdf).toHaveBeenCalledWith(INVOICE, 'Deepa Staffing', null);
    expect(mail.text).not.toContain('First Attempt');
  });
});
