import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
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

type Notice = { kind: string; message: string };

// T-833 (F-100, D-193): an overdue invoice tells Accounts and the client's Manager once, when they check the bell.
describe('Overdue invoice notices (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const today = indiaDay(new Date());
  const clientIds: string[] = [];
  const invoiceIds: string[] = [];
  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let accounts: TestUser;
  let recruiter: TestUser;
  let cookies: Record<
    'boss' | 'manager' | 'otherManager' | 'accounts' | 'recruiter',
    string
  >;
  let overdueNumber: string;
  let otherNumber: string;
  let quietNumbers: string[];

  const bell = async (cookie: string) => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/notifications?kind=INVOICE_OVERDUE&pageSize=100')
      .set('Cookie', cookie)
      .expect(200);
    return res.body.items as Notice[];
  };

  async function invoice(
    owner: { id: string; name: string },
    dueInDays: number,
    settled = 0,
  ) {
    const date = addDays(today, dueInDays - 30);
    const numbering = invoiceNumbering(date);
    const row = await prisma.invoice.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        ...numbering,
        clientId: owner.id,
        clientName: owner.name,
        clientGstin: '27BBBBB1111B1Z5',
        companyGstin: '27AAPFU0939F1ZV',
        interState: false,
        invoiceDate: toDbDate(date),
        dueDate: toDbDate(addDays(today, dueInDays)),
        subtotalPaise: 100_000,
        gstRatePercent: 18,
        cgstPaise: 9_000,
        sgstPaise: 9_000,
        igstPaise: 0,
        totalPaise: 118_000,
        settledPaise: settled,
        createdById: boss.id,
      },
      select: { id: true, number: true },
    });
    invoiceIds.push(row.id);
    return row;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    recruiter = await createDeepa('RECRUITER', manager.id);
    cookies = {
      boss: await sessionFor(boss),
      manager: await sessionFor(manager),
      otherManager: await sessionFor(otherManager),
      accounts: await sessionFor(accounts),
      recruiter: await sessionFor(recruiter),
    };
    const make = async (managerId: string) => {
      const row = await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa Traders ${randomUUID().slice(0, 8)}`,
          managerId,
          createdById: boss.id,
        },
        select: { id: true, name: true },
      });
      clientIds.push(row.id);
      return row;
    };
    const own = await make(manager.id);
    const other = await make(otherManager.id);
    overdueNumber = (await invoice(own, -3)).number;
    otherNumber = (await invoice(other, -3)).number;
    // Never noticed: due today, paid in full.
    quietNumbers = [
      (await invoice(own, 0)).number,
      (await invoice(own, -9, 118_000)).number,
    ];
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({
      where: { invoiceId: { in: invoiceIds } },
    });
    await prisma.billingDispute.deleteMany({
      where: { invoiceId: { in: invoiceIds } },
    });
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

  it("tells a Manager about their own client's overdue invoice, once", async () => {
    const first = await bell(cookies.manager);
    expect(first).toHaveLength(1);
    expect(first[0].message).toBe(
      `Invoice ${overdueNumber} of ${(await prisma.invoice.findFirstOrThrow({ where: { number: overdueNumber }, select: { clientName: true } })).clientName} is 3 days overdue.`,
    );
    expect(await bell(cookies.manager)).toHaveLength(1);
  });

  it("keeps another Manager's invoice out of the bell", async () => {
    const mine = await bell(cookies.otherManager);
    expect(mine).toHaveLength(1);
    expect(mine[0].message).not.toContain(overdueNumber);
  });

  it('counts in the unread total', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/notifications/unread-count')
      .set('Cookie', cookies.otherManager);
    expect(res.status).toBe(200);
    expect(res.body.count).toBeGreaterThanOrEqual(1);
  });

  it('tells Accounts, who see every client, and nobody else', async () => {
    const messages = (await bell(cookies.accounts)).map((n) => n.message);
    const mine = [overdueNumber, otherNumber, ...quietNumbers];
    // The database is shared with other specs: look only at this file's invoices.
    const about = (number: string) =>
      messages.filter((m) => m.includes(`Invoice ${number} `));
    expect(about(overdueNumber)).toHaveLength(1);
    expect(about(otherNumber)).toHaveLength(1);
    for (const number of quietNumbers) expect(about(number)).toEqual([]);
    expect(mine.flatMap(about)).toHaveLength(2);
    expect(await bell(cookies.recruiter)).toEqual([]);
    expect(await bell(cookies.boss)).toEqual([]);
  });

  it('writes nothing for a person who muted the kind', async () => {
    const muted = await createDeepa('MANAGER', boss.id);
    await prisma.user.update({
      where: { id: muted.id },
      data: { mutedNotificationKinds: ['INVOICE_OVERDUE'] },
    });
    expect(await bell(await sessionFor(muted))).toEqual([]);
  });

  it('sends no notice while the invoice has a live dispute, and sends it once the dispute ends (T-1174)', async () => {
    const lone = await createDeepa('MANAGER', boss.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Traders ${randomUUID().slice(0, 8)}`,
        managerId: lone.id,
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    clientIds.push(client.id);
    const inv = await invoice(client, -4);
    const dispute = await prisma.billingDispute.create({
      data: {
        invoiceId: inv.id,
        kind: 'DISPUTE',
        reason: 'OTHER',
        amountPaise: 1000,
        description: 'Deepa disputes the days',
        raisedById: accounts.id,
      },
      select: { id: true },
    });
    const cookie = await sessionFor(lone);
    expect(await bell(cookie)).toEqual([]);
    await prisma.billingDispute.update({
      where: { id: dispute.id },
      data: { status: 'WITHDRAWN' },
    });
    expect(await bell(cookie)).toHaveLength(1);
  });
});
