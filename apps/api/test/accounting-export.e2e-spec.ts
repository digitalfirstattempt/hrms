import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { invoiceNumbering, noteNumbering } from './invoice-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  createPaymentRow,
  sessionFor,
  userIds,
} from './helpers.js';

// T-863 (F-130, D-165): the books' CSV. Dates sit in financial year 2005-06, one no other spec writes invoices to (see `backdatedDays`).
describe('Accounting export (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const clientIds: string[] = [];
  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;
  let cookies: Record<'boss' | 'manager' | 'accounts' | 'tl', string>;
  let name: string;

  const get = (cookie: string, query: string) =>
    request(app.getHttpServer())
      .get(`/api/v1/invoices/accounting-export${query}`)
      .set('Cookie', cookie);

  async function invoice(
    day: string,
    total: number,
    status: 'ISSUED' | 'VOID' = 'ISSUED',
  ) {
    const half = Math.floor(total / 4);
    return prisma.invoice.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        ...invoiceNumbering(day),
        clientId: clientIds[0],
        clientName: name,
        clientGstin: '27BBBBB1111B1Z5',
        companyGstin: '27AAPFU0939F1ZV',
        interState: false,
        invoiceDate: toDbDate(day),
        dueDate: toDbDate(day),
        subtotalPaise: total - 2 * half,
        gstRatePercent: 18,
        cgstPaise: half,
        sgstPaise: half,
        igstPaise: 0,
        totalPaise: total,
        status,
        createdById: boss.id,
      },
    });
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    tl = await createDeepa('TL', manager.id);
    cookies = {
      boss: await sessionFor(boss),
      manager: await sessionFor(manager),
      accounts: await sessionFor(accounts),
      tl: await sessionFor(tl),
    };
    name = `Deepa Exports ${randomUUID().slice(0, 8)}`;
    const client = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name,
        managerId: manager.id,
        createdById: boss.id,
      },
    });
    clientIds.push(client.id);
    const first = await invoice('2005-04-10', 118_000);
    await invoice('2005-04-20', 59_000, 'VOID');
    await invoice('2005-06-01', 11_800);
    const pay = (
      receivedOn: string,
      amountPaise: number,
      archivedAt: Date | null,
    ) =>
      createPaymentRow(prisma, {
        data: {
          invoiceId: first.id,
          amountPaise,
          tdsPaise: 1_000,
          receivedOn: toDbDate(receivedOn),
          method: 'UPI',
          reference: 'UTR123',
          recordedById: accounts.id,
          archivedAt,
        },
      });
    await pay('2005-04-15', 50_000, null);
    await pay('2005-04-16', 7_000, new Date());
    const note = (kind: 'CREDIT' | 'DEBIT', day: string) =>
      prisma.invoiceNote.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          ...noteNumbering(kind, day),
          invoiceId: first.id,
          kind,
          reason: 'CORRECTION',
          noteDate: toDbDate(day),
          description: 'Deepa',
          subtotalPaise: 10_000,
          gstRatePercent: 18,
          cgstPaise: 900,
          sgstPaise: 900,
          igstPaise: 0,
          totalPaise: 11_800,
          createdById: accounts.id,
        },
      });
    await note('CREDIT', '2005-04-18');
    await note('DEBIT', '2005-04-19');
    await note('CREDIT', '2005-07-01');
  });

  afterAll(async () => {
    const mine = { invoice: { clientId: { in: clientIds } } };
    await prisma.invoiceNote.deleteMany({ where: mine });
    await prisma.payment.deleteMany({ where: mine });
    await prisma.receipt.deleteMany({ where: { clientId: { in: clientIds } } });
    await prisma.invoice.deleteMany({ where: { clientId: { in: clientIds } } });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    await prisma.user.deleteMany({
      where: { id: { in: userIds }, role: 'ACCOUNTS' },
    });
    await prisma.user.deleteMany({
      where: { id: { in: userIds }, role: 'TL' },
    });
    await prisma.user.deleteMany({
      where: { id: { in: userIds }, role: 'MANAGER' },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('exports the invoices of the range for the Owner and Accounts as a CSV attachment', async () => {
    for (const cookie of [cookies.boss, cookies.accounts]) {
      const res = await get(
        cookie,
        '?kind=SALES&target=TALLY&from=2005-04-01&to=2005-05-31',
      );
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('text/csv');
      expect(res.headers['content-disposition']).toContain(
        'sales-tally-2005-04-01-to-2005-05-31.csv',
      );
      const lines = res.text.split('\r\n');
      expect(lines).toHaveLength(4); // header, 2 invoices, trailing empty
      expect(lines[1]).toContain(`10-04-2005,Sales,`);
      expect(lines[1]).toContain(`,${name},27BBBBB1111B1Z5,`);
      expect(lines[1]).toContain(',1180.00,');
      expect(lines[2]).toMatch(
        /,Cancelled,,Taxable at the standard rate,0\.00$/,
      );
    }
  });

  it('exports only live payments, in the Zoho layout', async () => {
    const res = await get(
      cookies.accounts,
      '?kind=RECEIPTS&target=ZOHO&from=2005-04-01&to=2005-04-30',
    );
    expect(res.status).toBe(200);
    const lines = res.text.split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toMatch(
      new RegExp(
        `^2005-04-15,PMT-\\d{4},UTR123,${name},FA/.*,UPI,500.00,10.00$`,
      ),
    );
  });

  it('lists the credit and debit notes of the range with their numbers', async () => {
    const res = await get(
      cookies.accounts,
      '?kind=NOTES&target=TALLY&from=2005-04-01&to=2005-04-30',
    );
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain(
      'notes-tally-2005-04-01-to-2005-04-30.csv',
    );
    const lines = res.text.split('\r\n');
    expect(lines).toHaveLength(4);
    expect(lines[1]).toMatch(/^18-04-2005,Credit Note,CN\/\d{2}-\d{2}\/\d+,/);
    expect(lines[2]).toMatch(/,Debit Note,DN\/\d{2}-\d{2}\/\d+,/);
    expect(lines[1]).toContain(',100.00,9.00,9.00,0.00,118.00,0.00');
    expect(
      (
        await get(
          cookies.manager,
          '?kind=NOTES&target=ZOHO&from=2005-04-01&to=2005-04-30',
        )
      ).status,
    ).toBe(403);
  });

  it('refuses a Manager and a Team Lead with 403', async () => {
    for (const cookie of [cookies.manager, cookies.tl]) {
      const res = await get(
        cookie,
        '?kind=SALES&target=TALLY&from=2005-04-01&to=2005-05-31',
      );
      expect(res.status).toBe(403);
    }
  });

  it('refuses a bad query and an over-long or reversed range with 400', async () => {
    const bad = [
      '?kind=NOPE&target=TALLY&from=2005-04-01&to=2005-05-31',
      '?kind=SALES&target=SAP&from=2005-04-01&to=2005-05-31',
      '?kind=SALES&target=TALLY&from=2005-04-01',
      '?kind=SALES&target=TALLY&from=2005-02-30&to=2005-05-31',
      '?kind=SALES&target=TALLY&from=2005-05-31&to=2005-04-01',
      '?kind=SALES&target=TALLY&from=2001-01-01&to=2005-05-31',
    ];
    for (const query of bad) {
      expect((await get(cookies.boss, query)).status).toBe(400);
    }
  });

  it('returns only the header for a range with no rows', async () => {
    const res = await get(
      cookies.boss,
      '?kind=SALES&target=ZOHO&from=2005-01-01&to=2005-01-31',
    );
    expect(res.status).toBe(200);
    expect(res.text.split('\r\n')).toHaveLength(2);
  });
});
