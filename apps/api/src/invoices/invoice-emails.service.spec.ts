import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { MailSendError, type MailService } from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { InvoiceEmailsService } from './invoice-emails.service.js';
import type { InvoicesService } from './invoices.service.js';

vi.mock('../mail/invoice-mail.js', () => ({
  invoiceMail: (_: unknown, contact: { email: string }) => ({
    to: contact.email,
    subject: 'Invoice FA/26-27/0007 from First Attempt',
    text: 'Hello',
    attachments: [],
  }),
}));

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const INVOICE = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const CLIENT = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const ACCOUNTS = { id: ME, role: 'ACCOUNTS' as const };

const invoice = (status: 'ISSUED' | 'VOID' = 'ISSUED') => ({
  id: INVOICE,
  status,
  client: { id: CLIENT, name: 'Deepa Textiles' },
});

const sentRow = {
  id: 'row',
  invoiceId: INVOICE,
  kind: 'INVOICE',
  toEmail: 'deepa@example.test',
  subject: 'Invoice FA/26-27/0007 from First Attempt',
  status: 'SENT',
  error: null,
  createdAt: new Date('2026-10-29T07:00:00Z'),
  sentBy: { id: ME, name: 'Deepa', role: 'ACCOUNTS' },
};

function setup(
  options: {
    invoice?: ReturnType<typeof invoice> | null;
    contact?: { name: string; email: string | null } | null;
    send?: () => Promise<{ messageId: string | null }>;
  } = {},
) {
  const prisma = {
    clientContact: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          options.contact === undefined
            ? { name: 'Deepa', email: ' deepa@example.test ' }
            : options.contact,
        ),
    },
    invoiceEmail: {
      create: vi.fn().mockResolvedValue(sentRow),
      findMany: vi.fn().mockResolvedValue([sentRow]),
      count: vi.fn().mockResolvedValue(1),
    },
    invoice: { findFirst: vi.fn().mockResolvedValue({ id: INVOICE }) },
    $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  const invoices = {
    findOne: vi.fn(() =>
      options.invoice === null
        ? Promise.reject(new NotFoundException('This invoice was not found.'))
        : Promise.resolve(options.invoice ?? invoice()),
    ),
  };
  const mail = {
    send: vi.fn(
      options.send ?? (() => Promise.resolve({ messageId: '<id@relay>' })),
    ),
  };
  const service = new InvoiceEmailsService(
    prisma as unknown as PrismaService,
    invoices as unknown as InvoicesService,
    mail as unknown as MailService,
  );
  return { service, prisma, invoices, mail };
}

describe('InvoiceEmailsService.send', () => {
  it('mails the primary contact and logs the attempt as SENT with the relay id and the caller', async () => {
    const { service, prisma, mail } = setup();
    const row = await service.send(ACCOUNTS, INVOICE);
    expect(row).toMatchObject({
      status: 'SENT',
      toEmail: 'deepa@example.test',
    });
    expect(row.createdAt).toBe('2026-10-29T07:00:00.000Z');
    expect(prisma.clientContact.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clientId: CLIENT, isPrimary: true, archivedAt: null },
      }),
    );
    expect(mail.send).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'deepa@example.test' }),
    );
    expect(prisma.invoiceEmail.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          invoiceId: INVOICE,
          kind: 'INVOICE',
          toEmail: 'deepa@example.test',
          subject: 'Invoice FA/26-27/0007 from First Attempt',
          sentById: ME,
          status: 'SENT',
          providerMessageId: '<id@relay>',
        },
      }),
    );
  });

  it('is 404 for an invoice outside the caller scope, before any mail', async () => {
    const { service, mail } = setup({ invoice: null });
    await expect(service.send(ACCOUNTS, INVOICE)).rejects.toThrow(
      NotFoundException,
    );
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('refuses a void invoice with 409', async () => {
    const { service, mail } = setup({ invoice: invoice('VOID') });
    await expect(service.send(ACCOUNTS, INVOICE)).rejects.toThrow(
      new ConflictException('A void invoice cannot be emailed.'),
    );
    expect(mail.send).not.toHaveBeenCalled();
  });

  it.each([
    ['no primary contact', null],
    ['no email on the contact', { name: 'Deepa', email: null }],
    ['a blank email', { name: 'Deepa', email: '  ' }],
    ['an address that is not one', { name: 'Deepa', email: 'deepa at home' }],
  ])('is 400 naming the client with %s', async (_, contact) => {
    const { service, mail, prisma } = setup({ contact });
    await expect(service.send(ACCOUNTS, INVOICE)).rejects.toThrow(
      new BadRequestException(
        'Deepa Textiles has no primary contact with a valid email address. Add one on the client first.',
      ),
    );
    expect(mail.send).not.toHaveBeenCalled();
    expect(prisma.invoiceEmail.create).not.toHaveBeenCalled();
  });

  it('logs a FAILED row and answers 502 when the relay refuses', async () => {
    const { service, prisma } = setup({
      send: () => Promise.reject(new MailSendError('Invalid login')),
    });
    await expect(service.send(ACCOUNTS, INVOICE)).rejects.toThrow(
      BadGatewayException,
    );
    expect(prisma.invoiceEmail.create).toHaveBeenCalledTimes(1);
    expect(prisma.invoiceEmail.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'FAILED',
          error: 'Invalid login',
          toEmail: 'deepa@example.test',
        }),
      }),
    );
  });

  it('writes no row when mail is not set up (409 passes through)', async () => {
    const { service, prisma } = setup({
      send: () => Promise.reject(new ConflictException('Email is not set up.')),
    });
    await expect(service.send(ACCOUNTS, INVOICE)).rejects.toThrow(
      new ConflictException('Email is not set up.'),
    );
    expect(prisma.invoiceEmail.create).not.toHaveBeenCalled();
  });
});

describe('InvoiceEmailsService.list', () => {
  const query = { page: 1, pageSize: 10 };

  it('returns the page newest first, under the invoice scope', async () => {
    const { service, prisma } = setup();
    const page = await service.list(ACCOUNTS, INVOICE, query);
    expect(page).toMatchObject({ total: 1, page: 1, pageSize: 10 });
    expect(page.items).toHaveLength(1);
    expect(prisma.invoiceEmail.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 0,
        take: 10,
      }),
    );
  });

  it('is an empty page for a visible invoice with no mail yet', async () => {
    const { service, prisma } = setup();
    prisma.invoiceEmail.findMany.mockResolvedValue([]);
    prisma.invoiceEmail.count.mockResolvedValue(0);
    await expect(service.list(ACCOUNTS, INVOICE, query)).resolves.toEqual({
      items: [],
      total: 0,
      page: 1,
      pageSize: 10,
    });
  });

  it('is 404 for an invoice the caller cannot see', async () => {
    const { service, prisma } = setup();
    prisma.invoiceEmail.findMany.mockResolvedValue([]);
    prisma.invoiceEmail.count.mockResolvedValue(0);
    prisma.invoice.findFirst.mockResolvedValue(null);
    await expect(service.list(ACCOUNTS, INVOICE, query)).rejects.toThrow(
      NotFoundException,
    );
  });
});
