import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { AgencyBrandingService } from '../agency-branding/agency-branding.service.js';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import {
  MAIL_SEND_FAILED,
  MailSendError,
  type MailService,
} from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { indiaDay } from '../common/date-only.js';
import { standingOf } from './gst.js';
import { InvoiceEmailsService } from './invoice-emails.service.js';
import type { InvoicesService } from './invoices.service.js';

vi.mock('../mail/invoice-mail.js', () => ({
  invoiceMail: (_: unknown, contact: { email: string }) => ({
    to: contact.email,
    subject: 'Invoice FA/26-27/0007 from First Attempt',
    text: 'Hello',
    attachments: [],
  }),
  reminderMail: (_: unknown, contact: { email: string }) => ({
    to: contact.email,
    subject: 'Reminder: invoice FA/26-27/0007 from First Attempt is overdue',
    text: 'Hello',
    attachments: [],
  }),
}));

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const INVOICE = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const CLIENT = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const ACCOUNTS = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role: 'ACCOUNTS' as const,
};

type Standing = 'OPEN' | 'PART_PAID' | 'PAID' | 'OVERDUE' | 'VOID';

const invoice = (
  status: 'ISSUED' | 'VOID' = 'ISSUED',
  standing: Standing = status === 'VOID' ? 'VOID' : 'OVERDUE',
) => ({
  id: INVOICE,
  number: 'FA/26-27/0007',
  status,
  standing,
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
  sentBy: {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ME,
    name: 'Deepa',
    role: 'ACCOUNTS',
  },
};

function setup(
  options: {
    invoice?: ReturnType<typeof invoice> | null;
    contact?: { name: string; email: string | null } | null;
    send?: () => Promise<{ messageId: string | null }>;
    lastReminder?: Date | null;
    minDays?: number;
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
      findFirst: vi
        .fn()
        .mockResolvedValue(
          options.lastReminder ? { createdAt: options.lastReminder } : null,
        ),
    },
    invoice: {
      findFirst: vi.fn().mockResolvedValue({ id: INVOICE }),
      count: vi.fn().mockResolvedValue(0),
    },
    $executeRaw: vi.fn().mockResolvedValue(1),
    $transaction: vi.fn(
      (arg: Promise<unknown>[] | ((tx: unknown) => Promise<unknown>)) =>
        typeof arg === 'function' ? arg(prisma) : Promise.all(arg),
    ),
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
  const settings = {
    get: vi.fn().mockResolvedValue(options.minDays ?? 3),
  };
  const branding = {
    wording: vi.fn().mockResolvedValue({
      agencyName: 'First Attempt',
      subject: 'S',
      body: 'B',
    }),
    invoiceBranding: vi.fn().mockResolvedValue(null),
  };
  const service = new InvoiceEmailsService(
    prisma as unknown as PrismaService,
    invoices as unknown as InvoicesService,
    mail as unknown as MailService,
    settings as unknown as AppSettingsService,
    branding as unknown as AgencyBrandingService,
  );
  return { service, prisma, invoices, mail, settings, branding };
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

  it('still answers SENT and logs the error name when the SENT row cannot be written', async () => {
    const { service, prisma, mail } = setup();
    prisma.invoiceEmail.create.mockRejectedValueOnce(new TypeError('db down'));
    const errorLog = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const row = await service.send(ACCOUNTS, INVOICE);
    expect(mail.send).toHaveBeenCalledTimes(1);
    expect(row).toMatchObject({
      invoiceId: INVOICE,
      kind: 'INVOICE',
      status: 'SENT',
      error: null,
      toEmail: 'deepa@example.test',
      sentBy: { id: ME, role: 'ACCOUNTS' },
    });
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('TypeError'));
    expect(errorLog).toHaveBeenCalledWith(
      expect.not.stringContaining('db down'),
    );
    errorLog.mockRestore();
  });

  it('still answers SENT for a reminder whose SENT row cannot be written', async () => {
    const { service, prisma } = setup();
    prisma.invoiceEmail.create.mockRejectedValueOnce('boom');
    const errorLog = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const row = await service.remind(ACCOUNTS, INVOICE);
    expect(row).toMatchObject({ kind: 'REMINDER', status: 'SENT' });
    expect(errorLog).toHaveBeenCalledWith(
      expect.stringContaining('unknown error'),
    );
    errorLog.mockRestore();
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
          error: MAIL_SEND_FAILED,
          toEmail: 'deepa@example.test',
        }),
      }),
    );
  });

  it('stores the plain sentence, never the relay host, port or driver text (T-2414)', async () => {
    const { service, prisma } = setup({
      send: () =>
        Promise.reject(
          new MailSendError('connect ECONNREFUSED 127.0.0.1:2599'),
        ),
    });
    await expect(service.send(ACCOUNTS, INVOICE)).rejects.toThrow(
      BadGatewayException,
    );
    const data = prisma.invoiceEmail.create.mock.calls[0]![0].data;
    expect(data.error).toBe('The email could not be sent.');
    expect(JSON.stringify(data)).not.toMatch(/ECONNREFUSED|127\.0\.0\.1|2599/);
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

  it('lists an old row raw relay reason as the plain sentence, and a sent row with no error (T-2414)', async () => {
    const { service, prisma } = setup();
    prisma.invoiceEmail.findMany.mockResolvedValue([
      {
        ...sentRow,
        id: 'old',
        status: 'FAILED',
        error: 'connect ECONNREFUSED 127.0.0.1:2599',
      },
      sentRow,
    ]);
    const page = await service.list(ACCOUNTS, INVOICE, query);
    expect(page.items.map((i) => i.error)).toEqual([
      'The email could not be sent.',
      null,
    ]);
    expect(JSON.stringify(page)).not.toMatch(/ECONNREFUSED|127\.0\.0\.1/);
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

describe('InvoiceEmailsService.remind', () => {
  // 30 Oct 2026, 19:00 UTC = 31 Oct 2026, 00:30 in India: the India day is the 31st.
  const NOW = new Date('2026-10-30T19:00:00Z');
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('mails a reminder for an overdue invoice and logs it as a SENT REMINDER by the caller', async () => {
    const { service, prisma, mail, settings } = setup();
    prisma.invoiceEmail.create.mockResolvedValue({
      ...sentRow,
      kind: 'REMINDER',
    });
    const row = await service.remind(ACCOUNTS, INVOICE);
    expect(row).toMatchObject({ kind: 'REMINDER', status: 'SENT' });
    expect(settings.get).toHaveBeenCalledWith(
      'invoices.reminderMinDays',
      '00000000-0000-4000-8000-000000000001',
    );
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    expect(prisma.invoiceEmail.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { invoiceId: INVOICE, kind: 'REMINDER', status: 'SENT' },
        orderBy: { createdAt: 'desc' },
      }),
    );
    expect(mail.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'deepa@example.test',
        subject:
          'Reminder: invoice FA/26-27/0007 from First Attempt is overdue',
      }),
    );
    expect(prisma.invoiceEmail.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          invoiceId: INVOICE,
          kind: 'REMINDER',
          toEmail: 'deepa@example.test',
          subject:
            'Reminder: invoice FA/26-27/0007 from First Attempt is overdue',
          sentById: ME,
          status: 'SENT',
          providerMessageId: '<id@relay>',
        },
      }),
    );
  });

  it.each([
    ['OPEN', 'open'],
    ['PART_PAID', 'part paid'],
    ['PAID', 'paid'],
  ] as const)(
    'refuses a %s invoice with 409 and sends nothing',
    async (standing, word) => {
      const { service, mail, prisma } = setup({
        invoice: invoice('ISSUED', standing),
      });
      await expect(service.remind(ACCOUNTS, INVOICE)).rejects.toThrow(
        new ConflictException(
          `Only an overdue invoice gets a reminder; FA/26-27/0007 is ${word}.`,
        ),
      );
      expect(mail.send).not.toHaveBeenCalled();
      expect(prisma.invoiceEmail.create).not.toHaveBeenCalled();
    },
  );

  it('refuses a void invoice with 409', async () => {
    const { service, mail } = setup({ invoice: invoice('VOID') });
    await expect(service.remind(ACCOUNTS, INVOICE)).rejects.toThrow(
      new ConflictException('A void invoice cannot be emailed.'),
    );
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('is 404 out of scope and 400 with no usable contact, before any mail', async () => {
    const outside = setup({ invoice: null });
    await expect(outside.service.remind(ACCOUNTS, INVOICE)).rejects.toThrow(
      NotFoundException,
    );
    const noContact = setup({ contact: null });
    await expect(noContact.service.remind(ACCOUNTS, INVOICE)).rejects.toThrow(
      BadRequestException,
    );
    expect(outside.mail.send).not.toHaveBeenCalled();
    expect(noContact.mail.send).not.toHaveBeenCalled();
  });

  it('refuses a second reminder inside the gap with 409 naming both India days', async () => {
    // Sent 29 Oct 2026 at 20:00 UTC = 30 Oct in India; gap 3 days, so the next one is 2 Nov.
    const { service, mail, prisma } = setup({
      lastReminder: new Date('2026-10-29T20:00:00Z'),
    });
    await expect(service.remind(ACCOUNTS, INVOICE)).rejects.toThrow(
      new ConflictException(
        'A reminder for FA/26-27/0007 went on 30 Oct 2026. The next one can go on 2 Nov 2026.',
      ),
    );
    expect(mail.send).not.toHaveBeenCalled();
    expect(prisma.invoiceEmail.create).not.toHaveBeenCalled();
  });

  it('allows the next reminder once the gap has passed, by the setting', async () => {
    // Last sent 28 Oct in India; with a 3 day gap the next is 31 Oct, today in India.
    const { service, mail } = setup({
      lastReminder: new Date('2026-10-28T06:00:00Z'),
    });
    await expect(service.remind(ACCOUNTS, INVOICE)).resolves.toMatchObject({
      status: 'SENT',
    });
    expect(mail.send).toHaveBeenCalledTimes(1);

    const longer = setup({
      lastReminder: new Date('2026-10-28T06:00:00Z'),
      minDays: 4,
    });
    await expect(longer.service.remind(ACCOUNTS, INVOICE)).rejects.toThrow(
      new ConflictException(
        'A reminder for FA/26-27/0007 went on 28 Oct 2026. The next one can go on 1 Nov 2026.',
      ),
    );
  });

  it('logs a FAILED REMINDER and answers 502 when the relay refuses', async () => {
    const { service, prisma } = setup({
      send: () => Promise.reject(new MailSendError('Invalid login')),
    });
    await expect(service.remind(ACCOUNTS, INVOICE)).rejects.toThrow(
      BadGatewayException,
    );
    expect(prisma.invoiceEmail.create).toHaveBeenCalledTimes(1);
    expect(prisma.invoiceEmail.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'REMINDER',
          status: 'FAILED',
          error: MAIL_SEND_FAILED,
        }),
      }),
    );
  });
});

describe('InvoiceEmailsService.remind: an invoice made overdue by the clock (T-2413)', () => {
  // 30 Oct 2026, 19:00 UTC is already 31 Oct in India: an invoice due on 30 Oct is overdue only by the India day.
  const NOW = new Date('2026-10-30T19:00:00Z');
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  /** The standing `InvoicesService.findOne` gives an unpaid invoice due on 30 Oct, at the pinned clock. */
  const dueOn30Oct = () =>
    invoice(
      'ISSUED',
      standingOf(
        {
          status: 'ISSUED',
          dueDate: '2026-10-30',
          totalPaise: 11_800_000,
          settledPaise: 0,
        },
        indiaDay(new Date()),
      ),
    );

  it('is overdue by the India day, sends the reminder and logs a SENT REMINDER', async () => {
    expect(dueOn30Oct().standing).toBe('OVERDUE');
    const { service, prisma, mail } = setup({ invoice: dueOn30Oct() });
    prisma.invoiceEmail.create.mockResolvedValue({
      ...sentRow,
      kind: 'REMINDER',
    });
    await expect(service.remind(ACCOUNTS, INVOICE)).resolves.toMatchObject({
      kind: 'REMINDER',
      status: 'SENT',
    });
    expect(mail.send).toHaveBeenCalledTimes(1);
    expect(prisma.invoiceEmail.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ kind: 'REMINDER', status: 'SENT' }),
      }),
    );
  });

  it('logs a FAILED REMINDER and answers 502 when the relay refuses', async () => {
    const { service, prisma } = setup({
      invoice: dueOn30Oct(),
      send: () => Promise.reject(new MailSendError('Invalid login')),
    });
    await expect(service.remind(ACCOUNTS, INVOICE)).rejects.toThrow(
      BadGatewayException,
    );
    expect(prisma.invoiceEmail.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'REMINDER',
          status: 'FAILED',
          error: MAIL_SEND_FAILED,
        }),
      }),
    );
  });

  it('refuses the same invoice a day earlier, when it is due today and still open', async () => {
    vi.setSystemTime(new Date('2026-10-29T19:00:00Z')); // 30 Oct in India
    const { service, mail } = setup({ invoice: dueOn30Oct() });
    await expect(service.remind(ACCOUNTS, INVOICE)).rejects.toThrow(
      new ConflictException(
        'Only an overdue invoice gets a reminder; FA/26-27/0007 is open.',
      ),
    );
    expect(mail.send).not.toHaveBeenCalled();
  });
});
