import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

/** A month no other spec file uses. */
const MONTH = '2005-06';
const MONTH_DATE = new Date('2005-06-01T00:00:00.000Z');
/** Net = 1,000,000 + 50,000 - 20,000 - 30,000 = 1,000,000 paise. */
const NET = 1_000_000;
const ACCOUNT = '123456789012';

describe('Bank file and statement import (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let accounts: TestUser;
  let manager: TestUser;

  const http = () => request(app.getHttpServer());
  const get = async (user: TestUser, url: string) =>
    http()
      .get(`/api/v1${url}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch');
  const upload = async (user: TestUser, url: string, csv: string) =>
    http()
      .post(`/api/v1${url}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .attach('file', Buffer.from(csv, 'utf8'), 'statement.csv');

  async function payslip(opts: { bank?: boolean; approved?: boolean } = {}) {
    const person = await createDeepa('RECRUITER', null, {
      name: `Bank ${randomUUID().slice(0, 8)}`,
    });
    const slip = await prisma.payslip.create({
      data: {
        userId: person.id,
        generatedById: boss.id,
        month: MONTH_DATE,
        grossPaise: 1_000_000,
        earningsPaise: 50_000,
        unpaidLeavePaise: 20_000,
        deductionsPaise: 30_000,
        ...(opts.approved === false
          ? {}
          : { approvedAt: new Date(), approvedById: boss.id }),
      },
      select: { id: true, code: true },
    });
    if (opts.bank !== false) {
      const res = await http()
        .patch(`/api/v1/employees/${person.id}/identity`)
        .set('Cookie', await sessionFor(boss))
        .set('X-Requested-With', 'fetch')
        .send({ bankAccount: ACCOUNT, ifsc: 'HDFC0001234', bankName: 'Bank' });
      expect(res.status).toBe(200);
    }
    return { ...slip, person };
  }

  const codeText = (code: number) => `PAY-${String(code).padStart(4, '0')}`;
  const statement = (
    rows: { ref: string; date?: string; amount: string; code: number }[],
  ) =>
    'Reference,Date,Amount,Narration\n' +
    rows
      .map(
        (r) =>
          `${r.ref},${r.date ?? '2005-07-01'},${r.amount},Salary ${codeText(r.code)}`,
      )
      .join('\n');

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    accounts = await createDeepa('ACCOUNTS');
    manager = await createDeepa('MANAGER');
  });

  afterAll(async () => {
    const mine = { payslip: { userId: { in: userIds } } };
    await prisma.payslipDisbursementEvent.deleteMany({
      where: { disbursement: mine },
    });
    await prisma.payslipDisbursement.deleteMany({ where: mine });
    await prisma.payslipApprovalEvent.deleteMany({ where: mine });
    await prisma.payslip.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.employeeIdentityEvent.deleteMany({
      where: { employeeId: { in: userIds } },
    });
    await prisma.employeeIdentity.deleteMany({
      where: { userId: { in: userIds } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('is for the Owner and Accounts only', async () => {
    for (const user of [manager]) {
      expect((await get(user, `/payroll-disbursements/bank-file?month=${MONTH}`)).status).toBe(403);
      expect(
        (await get(user, `/payroll-disbursements/bank-file/preview?month=${MONTH}`)).status,
      ).toBe(403);
      expect(
        (await upload(user, '/payroll-disbursements/statement', 'a')).status,
      ).toBe(403);
    }
  });

  it('downloads unpaid approved payslips with account details, and logs each reveal', async () => {
    const ready = await payslip();
    const noBank = await payslip({ bank: false });
    const unapproved = await payslip({ approved: false });

    const preview = await get(
      accounts,
      `/payroll-disbursements/bank-file/preview?month=${MONTH}`,
    );
    expect(preview.status).toBe(200);
    expect(preview.body.count).toBe(1);
    expect(preview.body.totalPaise).toBe(NET);
    expect(preview.body.missingBankDetails).toEqual([
      { code: noBank.code, employee: expect.any(String) },
    ]);
    expect(preview.body.notApprovedCount).toBe(1);
    expect(JSON.stringify(preview.body)).not.toContain(ACCOUNT);
    expect(
      await prisma.employeeIdentityEvent.count({
        where: { employeeId: ready.person.id, kind: 'REVEALED' },
      }),
    ).toBe(0);

    const res = await get(
      accounts,
      `/payroll-disbursements/bank-file?month=${MONTH}`,
    );
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('bank-file-2005-06.csv');
    const text = res.text;
    expect(text).toContain(ACCOUNT);
    expect(text).toContain('10000.00');
    expect(text).toContain(codeText(ready.code));
    expect(text).not.toContain(codeText(noBank.code));
    expect(text).not.toContain(codeText(unapproved.code));
    expect(
      await prisma.employeeIdentityEvent.count({
        where: {
          employeeId: ready.person.id,
          kind: 'REVEALED',
          field: 'BANK_ACCOUNT',
          actorId: accounts.id,
        },
      }),
    ).toBe(1);
  });

  it('dry-runs a statement, records it, and records nothing on a re-upload', async () => {
    const slip = await payslip();
    const ref = `UTR${randomUUID().slice(0, 8).toUpperCase()}`;
    const file = statement([{ ref, amount: '"10,000.00"', code: slip.code }]);

    const dry = await upload(accounts, '/payroll-disbursements/statement/preview', file);
    expect(dry.status).toBe(200);
    expect(dry.body).toMatchObject({ dryRun: true, matchedCount: 1, matchedPaise: NET, errorCount: 0 });
    expect(dry.body.lines[0].outcome).toBe('MATCHED');
    expect(await prisma.payslipDisbursement.count({ where: { payslipId: slip.id } })).toBe(0);

    const done = await upload(accounts, '/payroll-disbursements/statement', file);
    expect(done.status).toBe(200);
    expect(done.body.lines[0].outcome).toBe('RECORDED');
    const rows = await prisma.payslipDisbursement.findMany({ where: { payslipId: slip.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reference: ref, status: 'PAID', amountPaise: NET });
    const state = await prisma.payslip.findUniqueOrThrow({
      where: { id: slip.id },
      select: { disbursedPaise: true, disbursementState: true },
    });
    expect(state).toEqual({ disbursedPaise: NET, disbursementState: 'PAID' });

    const again = await upload(accounts, '/payroll-disbursements/statement', file);
    expect(again.body.lines[0].outcome).toBe('ALREADY_RECORDED');
    expect(again.body.matchedCount).toBe(0);
    expect(await prisma.payslipDisbursement.count({ where: { payslipId: slip.id } })).toBe(1);
  });

  it('lists lines it cannot match and records the others', async () => {
    const good = await payslip();
    const unapproved = await payslip({ approved: false });
    const wrongAmount = await payslip();
    const ref = () => `UTR${randomUUID().slice(0, 8).toUpperCase()}`;
    const dupRef = ref();
    const csv =
      statement([
        { ref: ref(), amount: '10000', code: good.code },
        { ref: ref(), amount: '10000', code: unapproved.code },
        { ref: ref(), amount: '9999.99', code: wrongAmount.code },
        { ref: ref(), amount: '10000', code: 999_999 },
        { ref: dupRef, date: '2999-01-01', amount: '10000', code: wrongAmount.code },
      ]) + `\n${ref()},2005-07-01,abc,no code here`;
    const res = await upload(boss, '/payroll-disbursements/statement', csv);
    expect(res.status).toBe(200);
    const outcomes = (res.body.lines as { outcome: string; message: string | null }[]).map(
      (l) => l.outcome,
    );
    expect(outcomes).toEqual(['RECORDED', 'ERROR', 'ERROR', 'ERROR', 'ERROR', 'ERROR']);
    expect(res.body.lines[1].message).toContain('not been approved');
    expect(res.body.lines[2].message).toContain('is owed');
    expect(res.body.lines[3].message).toContain('no payslip');
    expect(res.body.lines[4].message).toContain('future');
    expect(res.body).toMatchObject({ matchedCount: 1, errorCount: 5 });
    expect(await prisma.payslipDisbursement.count({ where: { payslipId: unapproved.id } })).toBe(0);
    expect(await prisma.payslipDisbursement.count({ where: { payslipId: wrongAmount.id } })).toBe(0);
  });

  it('records one payment when the same file is uploaded twice at once', async () => {
    const slip = await payslip();
    const file = statement([
      { ref: `UTR${randomUUID().slice(0, 8).toUpperCase()}`, amount: '10000', code: slip.code },
    ]);
    const [a, b] = await Promise.all([
      upload(accounts, '/payroll-disbursements/statement', file),
      upload(boss, '/payroll-disbursements/statement', file),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(await prisma.payslipDisbursement.count({ where: { payslipId: slip.id } })).toBe(1);
  });

  it('refuses a file without the columns, and treats a reversed reference as recorded', async () => {
    const bad = await upload(accounts, '/payroll-disbursements/statement/preview', 'Foo,Bar\n1,2');
    expect(bad.status).toBe(400);
    expect(bad.body.message).toContain('Reference');

    const slip = await payslip();
    const ref = `UTR${randomUUID().slice(0, 8).toUpperCase()}`;
    const file = statement([{ ref, amount: '10000', code: slip.code }]);
    await upload(accounts, '/payroll-disbursements/statement', file);
    const row = await prisma.payslipDisbursement.findFirstOrThrow({ where: { payslipId: slip.id } });
    const rev = await http()
      .post(`/api/v1/payroll-disbursements/${row.id}/reverse`)
      .set('Cookie', await sessionFor(accounts))
      .set('X-Requested-With', 'fetch')
      .send({ reason: 'Bank took it back' });
    expect(rev.status).toBe(200);
    const again = await upload(accounts, '/payroll-disbursements/statement', file);
    expect(again.body.lines[0].outcome).toBe('ALREADY_RECORDED');
    expect(await prisma.payslipDisbursement.count({ where: { payslipId: slip.id } })).toBe(1);
  });
});
