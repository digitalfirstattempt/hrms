import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { BILLING_DISPUTE_ATTACHMENT_MAX, ROLES } from '@fa/shared';
import request from 'supertest';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { invoiceNumbering } from './invoice-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

const PDF = Buffer.from('%PDF-1.7\nDeepa deduction statement\n%%EOF\n');

type Attachment = {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedBy: { id: string };
};

// T-1172 (F-176, D-951): files on a billing dispute, read under invoiceScope.
describe('Billing dispute attachments (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const clientIds: string[] = [];
  const invoiceIds: string[] = [];
  const today = indiaDay(new Date());

  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let accounts: TestUser;
  let recruiter: TestUser;
  let cookie: Record<
    'boss' | 'manager' | 'otherManager' | 'accounts' | 'recruiter',
    string
  >;
  let ownClient: { id: string; name: string };

  const url = (id: string, rest = '') =>
    `/api/v1/billing-disputes/${id}${rest}`;

  const upload = (
    who: string,
    id: string,
    data: Buffer = PDF,
    name = 'statement.pdf',
  ) =>
    request(app.getHttpServer())
      .post(url(id, '/attachments'))
      .set('Cookie', who)
      .set('X-Requested-With', 'fetch')
      .attach('file', data, name);

  const download = (who: string, id: string, attachmentId: string) =>
    request(app.getHttpServer())
      .get(url(id, `/attachments/${attachmentId}`))
      .set('Cookie', who)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });

  async function dispute(owner = ownClient) {
    const half = 25_000;
    const inv = await prisma.invoice.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        ...invoiceNumbering(addDays(today, -40)),
        clientId: owner.id,
        clientName: owner.name,
        clientGstin: '27BBBBB1111B1Z5',
        companyGstin: '27AAPFU0939F1ZV',
        interState: false,
        invoiceDate: toDbDate(addDays(today, -40)),
        dueDate: toDbDate(addDays(today, -10)),
        subtotalPaise: 50_000,
        gstRatePercent: 18,
        cgstPaise: half,
        sgstPaise: half,
        igstPaise: 0,
        totalPaise: 100_000,
        settledPaise: 0,
        status: 'ISSUED',
        createdById: boss.id,
      },
      select: { id: true },
    });
    invoiceIds.push(inv.id);
    const res = await request(app.getHttpServer())
      .post('/api/v1/billing-disputes')
      .set('Cookie', cookie.accounts)
      .set('X-Requested-With', 'fetch')
      .send({
        invoiceId: inv.id,
        kind: 'DEDUCTION',
        reason: 'DAYS',
        amountPaise: 20_000,
        description: 'Client deducted for 3 people.',
      });
    expect(res.status).toBe(201);
    return (res.body as { id: string }).id;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    recruiter = await createDeepa('RECRUITER', manager.id);
    cookie = {
      boss: await sessionFor(boss),
      manager: await sessionFor(manager),
      otherManager: await sessionFor(otherManager),
      accounts: await sessionFor(accounts),
      recruiter: await sessionFor(recruiter),
    };
    ownClient = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Traders ${randomUUID().slice(0, 8)}`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    clientIds.push(ownClient.id);
  });

  afterAll(async () => {
    const mine = { invoiceId: { in: invoiceIds } };
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.billingDisputeAttachment.deleteMany({
      where: { dispute: mine },
    });
    await prisma.billingDisputeChange.deleteMany({ where: { dispute: mine } });
    await prisma.billingDispute.deleteMany({ where: mine });
    await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('Accounts attaches a file; the Owner, the client Manager and Accounts download the same bytes', async () => {
    const id = await dispute();
    const up = await upload(cookie.accounts, id);
    expect(up.status).toBe(201);
    const att = up.body as Attachment;
    expect(att).toMatchObject({
      fileName: 'statement.pdf',
      mimeType: 'application/pdf',
      sizeBytes: PDF.length,
      uploadedBy: { id: accounts.id },
    });
    for (const who of [cookie.accounts, cookie.boss, cookie.manager]) {
      const res = await download(who, id, att.id);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('application/pdf');
      expect(res.headers['content-disposition']).toContain('attachment');
      expect((res.body as Buffer).equals(PDF)).toBe(true);
    }
    const detail = await request(app.getHttpServer())
      .get(url(id))
      .set('Cookie', cookie.manager);
    expect(
      (detail.body as { attachments: Attachment[] }).attachments.map(
        (a) => a.id,
      ),
    ).toEqual([att.id]);
  });

  it('keeps a dispute outside the scope out of reach: 404 to read and to write', async () => {
    const id = await dispute();
    const att = (await upload(cookie.accounts, id)).body as Attachment;
    expect((await download(cookie.otherManager, id, att.id)).status).toBe(404);
    expect((await upload(cookie.otherManager, id)).status).toBe(403);
    const other = await dispute();
    expect((await download(cookie.accounts, other, att.id)).status).toBe(404);
    expect((await download(cookie.recruiter, id, att.id)).status).toBe(403);
    expect((await download(cookie.boss, id, randomUUID())).status).toBe(404);
  });

  it('only Owner and Accounts attach; a Manager reads but cannot write', async () => {
    const id = await dispute();
    expect((await upload(cookie.manager, id)).status).toBe(403);
    expect((await upload(cookie.recruiter, id)).status).toBe(403);
    expect((await upload(cookie.boss, id)).status).toBe(201);
  });

  it('refuses no file, an empty file, a wrong type, a fake PDF and an oversized file', async () => {
    const id = await dispute();
    const none = await request(app.getHttpServer())
      .post(url(id, '/attachments'))
      .set('Cookie', cookie.accounts)
      .set('X-Requested-With', 'fetch');
    expect(none.status).toBe(400);
    expect((await upload(cookie.accounts, id, Buffer.alloc(0))).status).toBe(
      400,
    );
    expect((await upload(cookie.accounts, id, PDF, 'notes.txt')).status).toBe(
      400,
    );
    expect(
      (await upload(cookie.accounts, id, Buffer.from('plain'), 'a.pdf')).status,
    ).toBe(400);
    const big = Buffer.concat([PDF, Buffer.alloc(3 * 1024 * 1024)]);
    expect((await upload(cookie.accounts, id, big)).status).toBe(400);
    expect(
      await prisma.billingDisputeAttachment.count({ where: { disputeId: id } }),
    ).toBe(0);
  });

  it(`holds at most ${BILLING_DISPUTE_ATTACHMENT_MAX} files and none once decided`, async () => {
    const id = await dispute();
    for (let i = 0; i < BILLING_DISPUTE_ATTACHMENT_MAX; i += 1) {
      expect((await upload(cookie.accounts, id)).status).toBe(201);
    }
    expect((await upload(cookie.accounts, id)).status).toBe(409);
    const closed = await dispute();
    const withdraw = await request(app.getHttpServer())
      .post(url(closed, '/withdraw'))
      .set('Cookie', cookie.accounts)
      .set('X-Requested-With', 'fetch')
      .send({ note: 'Client dropped it.' });
    expect(withdraw.status).toBe(200);
    expect((await upload(cookie.accounts, closed)).status).toBe(409);
  });
});
