import { INestApplication } from '@nestjs/common';
import { gstinCheckChar } from '@fa/shared';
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
import { PlatformInvoiceNoticesService } from './../src/platform-billing/platform-invoice-notices.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { ensureCompanySettings } from './company-settings-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

const MAIL_ENV = {
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_USER: 'accounts@example.test',
  SMTP_PASSWORD: 'e2e-secret-password',
  MAIL_FROM: 'First Attempt <accounts@example.test>',
};

const SELLER_GSTIN = `27AABCD1234E1Z${gstinCheckChar('27AABCD1234E1Z')}`;

// T-1581 (D-845): the Owner is told once per platform invoice (bell + mail with the PDF) and once when it is overdue.
describe('Platform invoice notices (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let notices: PlatformInvoiceNoticesService;
  let operator: TestUser;
  const agencyIds: string[] = [];
  const cookies = new Map<string, string>();
  const savedEnv = new Map<string, string | undefined>();
  const sent: Record<string, unknown>[] = [];

  const factory: MailTransportFactory = (): Transporter => {
    const json = createTransport({ jsonTransport: true });
    return {
      sendMail: async (message: SendMailOptions) => {
        const info = (await json.sendMail(message)) as unknown as {
          message: string;
        };
        sent.push(JSON.parse(info.message) as Record<string, unknown>);
        return info;
      },
      close: () => undefined,
    } as unknown as Transporter;
  };

  const send = (user: TestUser, path: string, body: object = {}) =>
    request(app.getHttpServer())
      .post(`/api/v1${path}`)
      .set('Cookie', cookies.get(user.id) ?? '')
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function newAgency(label: string) {
    const agency = await prisma.agency.create({ data: { name: label } });
    agencyIds.push(agency.id);
    const boss = await createDeepa('BOSS', null, { agencyId: agency.id });
    cookies.set(boss.id, await sessionFor(boss));
    await send(boss, '/subscription/subscribe', {
      planCode: 'STARTER',
      interval: 'MONTHLY',
    }).expect(200);
    return { agency, boss };
  }

  const issue = async (agencyId: string) =>
    (
      await send(operator, '/platform/billing/invoices', { agencyId }).expect(
        200,
      )
    ).body as { invoice: { id: string; number: string }; created: boolean };

  const bell = (userId: string, kind: string) =>
    prisma.notification.findMany({ where: { userId, kind: kind as never } });

  beforeAll(async () => {
    for (const key of Object.keys(MAIL_ENV)) {
      savedEnv.set(key, process.env[key]);
    }
    Object.assign(process.env, MAIL_ENV);
    ({ app, prisma } = await bootApp({
      overrides: [{ provide: MAIL_TRANSPORT_FACTORY, useValue: factory }],
    }));
    notices = app.get(PlatformInvoiceNoticesService);
    await ensureCompanySettings(prisma);
    operator = await createDeepa('BOSS', null, { platformAdmin: true });
    cookies.set(operator.id, await sessionFor(operator));
    await request(app.getHttpServer())
      .put('/api/v1/platform/billing/seller')
      .set('Cookie', cookies.get(operator.id) ?? '')
      .set('X-Requested-With', 'fetch')
      .send({
        legalName: 'Deepa Platform Private Limited',
        gstin: SELLER_GSTIN,
        address: '7 Platform Lane, Mumbai, Maharashtra 400001',
        sacCode: '998313',
      })
      .expect(200);
  });

  afterAll(async () => {
    await prisma.agencySubscription.updateMany({
      where: { agencyId: { in: agencyIds } },
      data: { status: 'CANCELLED' },
    });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await app.close();
  });

  it('tells the Owner once per invoice, mails the PDF, and a repeat issue adds nothing', async () => {
    const { agency, boss } = await newAgency('Notice Alpha');
    const manager = await createDeepa('MANAGER', boss.id, {
      agencyId: agency.id,
    });
    sent.length = 0;
    const first = await issue(agency.id);
    expect(first.created).toBe(true);
    const rows = await bell(boss.id, 'PLATFORM_INVOICE_ISSUED');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.message).toContain(first.invoice.number);
    // Managers are not told: only the Owner may open Plan billing.
    expect(await bell(manager.id, 'PLATFORM_INVOICE_ISSUED')).toHaveLength(0);
    const mails = sent.filter((m) => JSON.stringify(m.to).includes(boss.email));
    expect(mails).toHaveLength(1);
    const attachments = mails[0]?.attachments as { filename: string }[];
    expect(attachments[0]?.filename).toMatch(/^platform-invoice-.*\.pdf$/);

    const again = await issue(agency.id);
    expect(again.created).toBe(false);
    expect(await bell(boss.id, 'PLATFORM_INVOICE_ISSUED')).toHaveLength(1);
    expect(
      sent.filter((m) => JSON.stringify(m.to).includes(boss.email)),
    ).toHaveLength(1);
  });

  it('still issues and tells the bell when mail is not set up', async () => {
    const { agency, boss } = await newAgency('Notice NoMail');
    const saved = process.env.SMTP_HOST;
    process.env.SMTP_HOST = '';
    try {
      const issued = await issue(agency.id);
      expect(issued.created).toBe(true);
    } finally {
      process.env.SMTP_HOST = saved;
    }
    expect(await bell(boss.id, 'PLATFORM_INVOICE_ISSUED')).toHaveLength(1);
  });

  it('raises one overdue notice per unpaid invoice past its due day, never for a paid one', async () => {
    const { agency, boss } = await newAgency('Notice Overdue');
    const { invoice } = await issue(agency.id);
    await notices.overdueDue();
    expect(await bell(boss.id, 'PLATFORM_INVOICE_OVERDUE')).toHaveLength(0);

    await prisma.platformInvoice.update({
      where: { id: invoice.id },
      data: { dueDate: toDbDate(addDays(indiaDay(new Date()), -2)) },
    });
    await notices.overdueDue();
    await notices.overdueDue();
    const rows = await bell(boss.id, 'PLATFORM_INVOICE_OVERDUE');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.message).toContain(invoice.number);

    const { agency: paidAgency, boss: paidBoss } =
      await newAgency('Notice Paid');
    const paid = await issue(paidAgency.id);
    const row = await prisma.platformInvoice.findFirstOrThrow({
      where: { id: paid.invoice.id },
      select: { totalPaise: true },
    });
    await send(
      operator,
      `/platform/billing/invoices/${paid.invoice.id}/payments`,
      {
        amountPaise: row.totalPaise,
        receivedOn: indiaDay(new Date()),
        method: 'UPI',
      },
    ).expect(201);
    await prisma.platformInvoice.update({
      where: { id: paid.invoice.id },
      data: { dueDate: toDbDate(addDays(indiaDay(new Date()), -2)) },
    });
    await notices.overdueDue();
    expect(await bell(paidBoss.id, 'PLATFORM_INVOICE_OVERDUE')).toHaveLength(0);
  });
});
