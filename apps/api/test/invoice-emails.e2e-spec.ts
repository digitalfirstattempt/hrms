import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import {
  createTransport,
  type SendMailOptions,
  type Transporter,
} from 'nodemailer';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import {
  MAIL_TRANSPORT_FACTORY,
  type MailTransportFactory,
} from './../src/mail/mail.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { ensureCompanySettings } from './company-settings-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

type InvoiceEmail = {
  id: string;
  invoiceId: string;
  kind: string;
  toEmail: string;
  subject: string;
  status: string;
  error: string | null;
  sentBy: { id: string; name: string; role: string };
  createdAt: string;
};

const MAIL_ENV = {
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_USER: 'accounts@example.test',
  SMTP_PASSWORD: 'e2e-secret-password',
  MAIL_FROM: 'First Attempt <accounts@example.test>',
  MAIL_REPLY_TO: 'help@example.test',
};

function randomPhone(): string {
  return `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-511 (D-099): mailing an invoice to the client's primary contact, and T-517 reminding them of an
// overdue one. No network: the transport is nodemailer's jsonTransport, or one that refuses.
describe('Invoice emails (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const clientIds: string[] = [];
  const TODAY = indiaDay(new Date());
  const savedEnv = new Map<string, string | undefined>();

  /** The options each send was built with, and the JSON the fake relay was handed. */
  const transports: { options: unknown; sent: Record<string, unknown>[] }[] =
    [];
  let relayRefuses = false;

  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let cookies: Record<
    'boss' | 'manager' | 'accounts' | 'tl' | 'recruiter',
    string
  >;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  const factory: MailTransportFactory = (options): Transporter => {
    const record = { options, sent: [] as Record<string, unknown>[] };
    transports.push(record);
    if (relayRefuses) {
      return {
        sendMail: () =>
          Promise.reject(
            new Error(
              `535 Authentication failed for ${MAIL_ENV.SMTP_PASSWORD}`,
            ),
          ),
        close: () => undefined,
      } as unknown as Transporter;
    }
    const json = createTransport({ jsonTransport: true });
    return {
      sendMail: async (message: SendMailOptions) => {
        const info = (await json.sendMail(message)) as unknown as {
          message: string;
        };
        record.sent.push(JSON.parse(info.message) as Record<string, unknown>);
        return info;
      },
      close: () => undefined,
    } as unknown as Transporter;
  };

  /** A client with a GSTIN in the company's state, an optional primary contact, and one joining ready to bill. */
  async function makeInvoice(
    contact: {
      email: string | null;
      isPrimary?: boolean;
      archived?: boolean;
    } | null = { email: 'billing@deepa-textiles.example.test' },
  ) {
    const client = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        gstin: '27BBBBB1111B1Z5',
        address: '7 Sample Lane, Pune, Maharashtra 411002',
        feePaise: 3_600_000,
        billingDays: 0,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    clientIds.push(client.id);
    if (contact) {
      await prisma.clientContact.create({
        data: {
          clientId: client.id,
          name: 'Deepa Billing',
          email: contact.email,
          isPrimary: contact.isPrimary ?? true,
          archivedAt: contact.archived ? new Date() : null,
        },
      });
    }
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Secret ${randomUUID().slice(0, 8)}`,
        phone: randomPhone(),
        ownerId: recruiter.id,
      },
      select: { id: true, name: true },
    });
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: `Telecaller ${randomUUID().slice(0, 8)}`,
        createdById: manager.id,
      },
      select: { id: true },
    });
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId: requirement.id,
        ownerId: recruiter.id,
        stage: 'JOINED',
      },
      select: { id: true },
    });
    const joining = await prisma.joining.create({
      data: {
        submissionId: submission.id,
        joiningDate: toDbDate(addDays(TODAY, -5)),
        createdById: manager.id,
      },
      select: { id: true },
    });
    const res = await post(cookies.accounts, '/invoices', {
      clientId: client.id,
      joiningIds: [joining.id],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return {
      client,
      candidateName: candidate.name,
      invoice: res.body as { id: string; code: number; number: string },
    };
  }

  const history = (cookie: string, id: string) =>
    get(cookie, `/invoices/${id}/emails`);

  beforeAll(async () => {
    for (const key of Object.keys(MAIL_ENV)) {
      savedEnv.set(key, process.env[key]);
    }
    Object.assign(process.env, MAIL_ENV);
    ({ app, prisma } = await bootApp({
      overrides: [{ provide: MAIL_TRANSPORT_FACTORY, useValue: factory }],
    }));
    await ensureCompanySettings(prisma);
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
    cookies = {
      boss: await sessionFor(boss),
      manager: await sessionFor(manager),
      accounts: await sessionFor(accounts),
      tl: await sessionFor(tl),
      recruiter: await sessionFor(recruiter),
    };
  });

  beforeEach(() => {
    relayRefuses = false;
    Object.assign(process.env, MAIL_ENV);
  });

  afterAll(async () => {
    const mine = { clientId: { in: clientIds } };
    await prisma.invoiceEmail.deleteMany({ where: { invoice: mine } });
    await prisma.payment.deleteMany({ where: { invoice: mine } });
    await prisma.receipt.deleteMany({ where: { clientId: { in: clientIds } } });
    await prisma.invoiceVoid.deleteMany({ where: { invoice: mine } });
    await prisma.invoiceLine.deleteMany({ where: { invoice: mine } });
    await prisma.invoice.deleteMany({ where: mine });
    const submissions = { requirement: { clientId: { in: clientIds } } };
    await prisma.joining.deleteMany({ where: { submission: submissions } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: submissions },
    });
    await prisma.submission.deleteMany({ where: submissions });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.requirement.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.clientContact.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('mails the invoice PDF to the primary contact and logs who sent it', async () => {
    const { invoice, candidateName } = await makeInvoice();
    const before = transports.length;
    const res = await post(cookies.accounts, `/invoices/${invoice.id}/email`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const row = res.body as InvoiceEmail;
    expect(row).toMatchObject({
      invoiceId: invoice.id,
      kind: 'INVOICE',
      toEmail: 'billing@deepa-textiles.example.test',
      subject: `Invoice ${invoice.number} from First Attempt`,
      status: 'SENT',
      error: null,
      sentBy: { id: accounts.id, role: 'ACCOUNTS' },
    });

    // What reached the relay: addresses, a plain note and the PDF, nothing about the candidate.
    expect(transports).toHaveLength(before + 1);
    const used = transports.at(-1)!;
    expect(used.options).toMatchObject({
      host: 'smtp.example.test',
      port: 587,
      secure: false,
      auth: { user: 'accounts@example.test', pass: 'e2e-secret-password' },
    });
    const message = used.sent[0]!;
    expect(message).toMatchObject({
      subject: row.subject,
      from: { address: 'accounts@example.test', name: 'First Attempt' },
      to: [{ address: 'billing@deepa-textiles.example.test' }],
      replyTo: [{ address: 'help@example.test' }],
    });
    expect(String(message.text)).toContain(invoice.number);
    expect(JSON.stringify(message)).not.toContain(candidateName);
    const attachments = message.attachments as {
      filename: string;
      contentType: string;
      content: string;
    }[];
    expect(attachments).toHaveLength(1);
    expect(attachments[0]).toMatchObject({
      filename: `invoice-${invoice.number.replaceAll('/', '-')}.pdf`,
      contentType: 'application/pdf',
    });
    expect(
      Buffer.from(attachments[0]!.content, 'base64')
        .subarray(0, 5)
        .toString('latin1'),
    ).toBe('%PDF-');

    const stored = await prisma.invoiceEmail.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(stored.providerMessageId).toEqual(expect.any(String));

    const list = await history(cookies.boss, invoice.id).expect(200);
    expect(list.body).toMatchObject({ total: 1, page: 1 });
    expect((list.body.items as InvoiceEmail[]).map((i) => i.id)).toEqual([
      row.id,
    ]);
  });

  it('lets the Owner send too and lists attempts newest first, in pages', async () => {
    const { invoice } = await makeInvoice();
    expect(
      (await history(cookies.accounts, invoice.id).expect(200)).body,
    ).toEqual({ items: [], total: 0, page: 1, pageSize: 20 });
    const first = await post(cookies.accounts, `/invoices/${invoice.id}/email`);
    const second = await post(cookies.boss, `/invoices/${invoice.id}/email`);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const list = await history(cookies.accounts, invoice.id).expect(200);
    expect((list.body.items as InvoiceEmail[]).map((i) => i.id)).toEqual([
      second.body.id,
      first.body.id,
    ]);
    const page = await get(
      cookies.accounts,
      `/invoices/${invoice.id}/emails?page=2&pageSize=1`,
    ).expect(200);
    expect(page.body.total).toBe(2);
    expect((page.body.items as InvoiceEmail[]).map((i) => i.id)).toEqual([
      first.body.id,
    ]);
  });

  it('logs a FAILED attempt and answers 502 when the relay refuses, without the password', async () => {
    const { invoice } = await makeInvoice();
    relayRefuses = true;
    const res = await post(cookies.accounts, `/invoices/${invoice.id}/email`);
    expect(res.status).toBe(502);
    expect(res.body.message).toBe(
      'The email could not be sent. Check the email settings on the server, then try again.',
    );
    expect(JSON.stringify(res.body)).not.toContain(MAIL_ENV.SMTP_PASSWORD);
    const list = await history(cookies.accounts, invoice.id).expect(200);
    const [row] = list.body.items as InvoiceEmail[];
    expect(row).toMatchObject({
      status: 'FAILED',
      kind: 'INVOICE',
      toEmail: 'billing@deepa-textiles.example.test',
    });
    expect(row!.error).toContain('535 Authentication failed');
    expect(row!.error).not.toContain(MAIL_ENV.SMTP_PASSWORD);
    // The invoice itself is untouched.
    const invoiceRes = await get(
      cookies.accounts,
      `/invoices/${invoice.id}`,
    ).expect(200);
    expect(invoiceRes.body.status).toBe('ISSUED');
  });

  it.each([
    ['blank', { SMTP_HOST: '' }],
    ['missing', { SMTP_PASSWORD: undefined }],
  ])(
    'is 409 "Email is not set up." with a %s setting, and logs nothing',
    async (_, change) => {
      const { invoice } = await makeInvoice();
      for (const [key, value] of Object.entries(change)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      const before = transports.length;
      const res = await post(cookies.accounts, `/invoices/${invoice.id}/email`);
      expect(res.status).toBe(409);
      expect(res.body.message).toBe('Email is not set up.');
      expect(transports).toHaveLength(before);
      expect(
        (await history(cookies.accounts, invoice.id).expect(200)).body.total,
      ).toBe(0);
    },
  );

  it('never mails a void invoice (409), and writes no row', async () => {
    const { invoice } = await makeInvoice();
    await post(cookies.accounts, `/invoices/${invoice.id}/void`, {
      reason: 'Wrong client',
    }).expect(200);
    const before = transports.length;
    const res = await post(cookies.accounts, `/invoices/${invoice.id}/email`);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe('A void invoice cannot be emailed.');
    expect(transports).toHaveLength(before);
    expect(
      (await history(cookies.accounts, invoice.id).expect(200)).body.total,
    ).toBe(0);
  });

  it.each([
    ['no contact at all', null],
    ['a primary contact with no email', { email: null }],
    ['a primary contact whose email is not an address', { email: 'call me' }],
    [
      'only a contact that is not primary',
      { email: 'a@b.test', isPrimary: false },
    ],
    ['an archived primary contact', { email: 'a@b.test', archived: true }],
  ])('is 400 naming the client for %s', async (_, contact) => {
    const { invoice, client } = await makeInvoice(contact);
    const before = transports.length;
    const res = await post(cookies.accounts, `/invoices/${invoice.id}/email`);
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(
      `${client.name} has no primary contact with a valid email address. Add one on the client first.`,
    );
    expect(transports).toHaveLength(before);
    expect(
      (await history(cookies.accounts, invoice.id).expect(200)).body.total,
    ).toBe(0);
  });

  it('answers Manager, Team Lead and Recruiter with 403 on both routes', async () => {
    const { invoice } = await makeInvoice();
    for (const role of ['manager', 'tl', 'recruiter'] as const) {
      expect(
        (await post(cookies[role], `/invoices/${invoice.id}/email`)).status,
        `send as ${role}`,
      ).toBe(403);
      expect(
        (await history(cookies[role], invoice.id)).status,
        `history as ${role}`,
      ).toBe(403);
    }
    expect(
      (await history(cookies.accounts, invoice.id).expect(200)).body.total,
    ).toBe(0);
  });

  it('is 404 for an unknown invoice, 400 for a bad id, 403 without X-Requested-With', async () => {
    const unknown = randomUUID();
    expect(
      (await post(cookies.accounts, `/invoices/${unknown}/email`)).status,
    ).toBe(404);
    expect((await history(cookies.accounts, unknown)).status).toBe(404);
    expect(
      (await post(cookies.accounts, '/invoices/not-an-id/email')).status,
    ).toBe(400);
    const { invoice } = await makeInvoice();
    await http()
      .post(`/api/v1/invoices/${invoice.id}/email`)
      .set('Cookie', cookies.accounts)
      .expect(403);
    expect(
      (await history(cookies.accounts, invoice.id).expect(200)).body.total,
    ).toBe(0);
  });

  it('validates the history query', async () => {
    const { invoice } = await makeInvoice();
    for (const query of ['pageSize=0', 'page=0', 'q=x']) {
      expect(
        (await get(cookies.accounts, `/invoices/${invoice.id}/emails?${query}`))
          .status,
        query,
      ).toBe(400);
    }
  });
  describe('reminders (T-517)', () => {
    /**
     * An invoice due yesterday, so overdue today. The dates are moved in the database rather than
     * raised backdated, which would clash with other files' invoices of this financial year.
     */
    async function makeOverdue(contact?: Parameters<typeof makeInvoice>[0]) {
      const made = await makeInvoice(contact);
      await prisma.invoice.update({
        where: { id: made.invoice.id },
        data: {
          invoiceDate: toDbDate(addDays(TODAY, -30)),
          dueDate: toDbDate(addDays(TODAY, -1)),
        },
      });
      return made;
    }
    const remind = (cookie: string, id: string) =>
      post(cookie, `/invoices/${id}/remind`);

    it('sends a reminder for an overdue invoice and logs who sent it and when', async () => {
      const { invoice, candidateName } = await makeOverdue();
      // Part paid and overdue: the reminder names what is still owed.
      await post(cookies.accounts, '/payments', {
        invoiceId: invoice.id,
        amountPaise: 1_000_000,
        receivedOn: TODAY,
        method: 'BANK_TRANSFER',
      }).expect(201);
      const before = transports.length;
      const started = Date.now();
      const res = await remind(cookies.accounts, invoice.id);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const row = res.body as InvoiceEmail;
      expect(row).toMatchObject({
        invoiceId: invoice.id,
        kind: 'REMINDER',
        toEmail: 'billing@deepa-textiles.example.test',
        subject: `Reminder: invoice ${invoice.number} from First Attempt is overdue`,
        status: 'SENT',
        error: null,
        sentBy: { id: accounts.id, name: accounts.name, role: 'ACCOUNTS' },
      });
      const at = Date.parse(row.createdAt);
      expect(at).toBeGreaterThanOrEqual(started - 1000);
      expect(at).toBeLessThanOrEqual(Date.now() + 1000);

      expect(transports).toHaveLength(before + 1);
      const message = transports.at(-1)!.sent[0]!;
      expect(message).toMatchObject({
        subject: row.subject,
        to: [{ address: 'billing@deepa-textiles.example.test' }],
      });
      // Total 42,480.00 (36,000 + 18% GST), 10,000.00 paid.
      expect(String(message.text)).toContain('INR 32,480.00 of INR 42,480.00');
      expect(JSON.stringify(message)).not.toContain(candidateName);
      expect(
        (message.attachments as { contentType: string }[]).map(
          (a) => a.contentType,
        ),
      ).toEqual(['application/pdf']);

      const list = await history(cookies.boss, invoice.id).expect(200);
      expect(list.body.items).toEqual([row]);
    });

    it('refuses a second reminder inside the gap (default 3 days) and allows it after', async () => {
      const { invoice } = await makeOverdue();
      const first = await remind(cookies.accounts, invoice.id);
      expect(first.status).toBe(200);
      const before = transports.length;
      const again = await remind(cookies.boss, invoice.id);
      expect(again.status).toBe(409);
      expect(again.body.message).toMatch(
        new RegExp(
          `^A reminder for ${invoice.number.replaceAll('/', '\\/')} went on .+\\. The next one can go on .+\\.$`,
        ),
      );
      expect(transports).toHaveLength(before);

      // Three days later (the first reminder moved back), the next one goes.
      await prisma.invoiceEmail.update({
        where: { id: (first.body as InvoiceEmail).id },
        data: { createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) },
      });
      const later = await remind(cookies.boss, invoice.id);
      expect(later.status, JSON.stringify(later.body)).toBe(200);
      expect((later.body as InvoiceEmail).sentBy.id).toBe(boss.id);
      expect(
        (await history(cookies.accounts, invoice.id).expect(200)).body.total,
      ).toBe(2);
    });

    it('lets only one of two reminders sent at once through', async () => {
      const { invoice } = await makeOverdue();
      const results = await Promise.all([
        remind(cookies.accounts, invoice.id),
        remind(cookies.boss, invoice.id),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      const rows = await prisma.invoiceEmail.count({
        where: { invoiceId: invoice.id, kind: 'REMINDER' },
      });
      expect(rows).toBe(1);
    });

    it('does not count a failed attempt against the gap', async () => {
      const { invoice } = await makeOverdue();
      relayRefuses = true;
      expect((await remind(cookies.accounts, invoice.id)).status).toBe(502);
      relayRefuses = false;
      const res = await remind(cookies.accounts, invoice.id);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const list = await history(cookies.accounts, invoice.id).expect(200);
      expect(
        (list.body.items as InvoiceEmail[]).map((i) => [i.kind, i.status]),
      ).toEqual([
        ['REMINDER', 'SENT'],
        ['REMINDER', 'FAILED'],
      ]);
    });

    it('does not count an invoice mail against the gap', async () => {
      const { invoice } = await makeOverdue();
      await post(cookies.accounts, `/invoices/${invoice.id}/email`).expect(200);
      expect((await remind(cookies.accounts, invoice.id)).status).toBe(200);
    });

    it('refuses an invoice that is not overdue, a paid one and a void one (409), logging nothing', async () => {
      const open = await makeInvoice();
      const res = await remind(cookies.accounts, open.invoice.id);
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(
        `Only an overdue invoice gets a reminder; ${open.invoice.number} is open.`,
      );

      const paid = await makeOverdue();
      await post(cookies.accounts, '/payments', {
        invoiceId: paid.invoice.id,
        amountPaise: 4_248_000,
        receivedOn: TODAY,
        method: 'BANK_TRANSFER',
      }).expect(201);
      const paidRes = await remind(cookies.accounts, paid.invoice.id);
      expect(paidRes.status).toBe(409);
      expect(paidRes.body.message).toBe(
        `Only an overdue invoice gets a reminder; ${paid.invoice.number} is paid.`,
      );

      const voided = await makeOverdue();
      await post(cookies.accounts, `/invoices/${voided.invoice.id}/void`, {
        reason: 'Wrong client',
      }).expect(200);
      const voidRes = await remind(cookies.accounts, voided.invoice.id);
      expect(voidRes.status).toBe(409);
      expect(voidRes.body.message).toBe('A void invoice cannot be emailed.');

      for (const id of [open, paid, voided].map((m) => m.invoice.id)) {
        expect(
          (await history(cookies.accounts, id).expect(200)).body.total,
        ).toBe(0);
      }
    });

    it('is 400 naming the client without a primary contact, and 409 while email is not set up', async () => {
      const { invoice, client } = await makeOverdue(null);
      const res = await remind(cookies.accounts, invoice.id);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        `${client.name} has no primary contact with a valid email address. Add one on the client first.`,
      );

      const other = await makeOverdue();
      process.env.SMTP_HOST = '';
      const off = await remind(cookies.accounts, other.invoice.id);
      expect(off.status).toBe(409);
      expect(off.body.message).toBe('Email is not set up.');
      expect(
        (await history(cookies.accounts, other.invoice.id).expect(200)).body
          .total,
      ).toBe(0);
    });

    it('answers Manager, Team Lead and Recruiter with 403, an unknown invoice with 404, a bad id with 400', async () => {
      const { invoice } = await makeOverdue();
      for (const role of ['manager', 'tl', 'recruiter'] as const) {
        expect((await remind(cookies[role], invoice.id)).status, role).toBe(
          403,
        );
      }
      expect((await remind(cookies.accounts, randomUUID())).status).toBe(404);
      expect((await remind(cookies.accounts, 'not-an-id')).status).toBe(400);
      await http()
        .post(`/api/v1/invoices/${invoice.id}/remind`)
        .set('Cookie', cookies.accounts)
        .expect(403);
      expect(
        (await history(cookies.accounts, invoice.id).expect(200)).body.total,
      ).toBe(0);
    });
  });
});
