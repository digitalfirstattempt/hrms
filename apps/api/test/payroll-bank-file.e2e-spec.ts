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
  const upload = async (user: TestUser, url: string, csv: string | Buffer) =>
    http()
      .post(`/api/v1${url}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .attach(
        'file',
        Buffer.isBuffer(csv) ? csv : Buffer.from(csv, 'utf8'),
        'statement.csv',
      );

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

  const ref = () => `UTR${randomUUID().slice(0, 8).toUpperCase()}`;
  const PREVIEW = '/payroll-disbursements/statement/preview';
  const IMPORT = '/payroll-disbursements/statement';
  const count = (payslipId: string) =>
    prisma.payslipDisbursement.count({ where: { payslipId } });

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
      expect(
        (await get(user, `/payroll-disbursements/bank-file?month=${MONTH}`))
          .status,
      ).toBe(403);
      expect(
        (
          await get(
            user,
            `/payroll-disbursements/bank-file/preview?month=${MONTH}`,
          )
        ).status,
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
    expect(res.headers['content-disposition']).toContain(
      'bank-file-2005-06.csv',
    );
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

  it('writes the bank layout the Owner picks, and refuses an unknown one', async () => {
    const hdfc = await get(
      accounts,
      `/payroll-disbursements/bank-file?month=${MONTH}&layout=HDFC`,
    );
    expect(hdfc.status).toBe(200);
    expect(hdfc.headers['content-disposition']).toContain(
      'bank-file-hdfc-2005-06.csv',
    );
    const lines = hdfc.text.trim().split('\r\n');
    expect(lines[0]).toBe(
      'Transaction Type,Beneficiary Code,Beneficiary Account Number,Transaction Amount,Beneficiary Name,Beneficiary IFSC,Narration',
    );
    expect(lines[1].startsWith('N,PAY-')).toBe(true);
    expect(hdfc.text).toContain(ACCOUNT);
    expect(hdfc.text).not.toContain('Total');
    expect(
      (
        await get(
          accounts,
          `/payroll-disbursements/bank-file?month=${MONTH}&layout=NOPE`,
        )
      ).status,
    ).toBe(400);
  });

  it('dry-runs a statement, records it, and records nothing on a re-upload', async () => {
    const slip = await payslip();
    const ref = `UTR${randomUUID().slice(0, 8).toUpperCase()}`;
    const file = statement([{ ref, amount: '"10,000.00"', code: slip.code }]);

    const dry = await upload(
      accounts,
      '/payroll-disbursements/statement/preview',
      file,
    );
    expect(dry.status).toBe(200);
    expect(dry.body).toMatchObject({
      dryRun: true,
      matchedCount: 1,
      matchedPaise: NET,
      errorCount: 0,
    });
    expect(dry.body.lines[0].outcome).toBe('MATCHED');
    expect(
      await prisma.payslipDisbursement.count({ where: { payslipId: slip.id } }),
    ).toBe(0);

    const done = await upload(
      accounts,
      '/payroll-disbursements/statement',
      file,
    );
    expect(done.status).toBe(200);
    expect(done.body.lines[0].outcome).toBe('RECORDED');
    const rows = await prisma.payslipDisbursement.findMany({
      where: { payslipId: slip.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      reference: ref,
      status: 'PAID',
      amountPaise: NET,
    });
    const state = await prisma.payslip.findUniqueOrThrow({
      where: { id: slip.id },
      select: { disbursedPaise: true, disbursementState: true },
    });
    expect(state).toEqual({ disbursedPaise: NET, disbursementState: 'PAID' });

    const again = await upload(
      accounts,
      '/payroll-disbursements/statement',
      file,
    );
    expect(again.body.lines[0].outcome).toBe('ALREADY_RECORDED');
    expect(again.body.matchedCount).toBe(0);
    expect(
      await prisma.payslipDisbursement.count({ where: { payslipId: slip.id } }),
    ).toBe(1);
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
        {
          ref: dupRef,
          date: '2999-01-01',
          amount: '10000',
          code: wrongAmount.code,
        },
      ]) + `\n${ref()},2005-07-01,abc,no code here`;
    const res = await upload(boss, '/payroll-disbursements/statement', csv);
    expect(res.status).toBe(200);
    const outcomes = (
      res.body.lines as { outcome: string; message: string | null }[]
    ).map((l) => l.outcome);
    expect(outcomes).toEqual([
      'RECORDED',
      'ERROR',
      'ERROR',
      'ERROR',
      'ERROR',
      'ERROR',
    ]);
    expect(res.body.lines[1].message).toContain('not been approved');
    expect(res.body.lines[2].message).toContain('is owed');
    expect(res.body.lines[3].message).toContain('no payslip');
    expect(res.body.lines[4].message).toContain('future');
    expect(res.body).toMatchObject({ matchedCount: 1, errorCount: 5 });
    expect(
      await prisma.payslipDisbursement.count({
        where: { payslipId: unapproved.id },
      }),
    ).toBe(0);
    expect(
      await prisma.payslipDisbursement.count({
        where: { payslipId: wrongAmount.id },
      }),
    ).toBe(0);
  });

  it('records one payment when the same file is uploaded twice at once', async () => {
    const slip = await payslip();
    const file = statement([
      {
        ref: `UTR${randomUUID().slice(0, 8).toUpperCase()}`,
        amount: '10000',
        code: slip.code,
      },
    ]);
    const [a, b] = await Promise.all([
      upload(accounts, '/payroll-disbursements/statement', file),
      upload(boss, '/payroll-disbursements/statement', file),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(
      await prisma.payslipDisbursement.count({ where: { payslipId: slip.id } }),
    ).toBe(1);
  });

  it('refuses a file without the columns, and treats a reversed reference as recorded', async () => {
    const bad = await upload(
      accounts,
      '/payroll-disbursements/statement/preview',
      'Foo,Bar\n1,2',
    );
    expect(bad.status).toBe(400);
    expect(bad.body.message).toContain('Reference');

    const slip = await payslip();
    const ref = `UTR${randomUUID().slice(0, 8).toUpperCase()}`;
    const file = statement([{ ref, amount: '10000', code: slip.code }]);
    await upload(accounts, '/payroll-disbursements/statement', file);
    const row = await prisma.payslipDisbursement.findFirstOrThrow({
      where: { payslipId: slip.id },
    });
    const rev = await http()
      .post(`/api/v1/payroll-disbursements/${row.id}/reverse`)
      .set('Cookie', await sessionFor(accounts))
      .set('X-Requested-With', 'fetch')
      .send({ reason: 'Bank took it back' });
    expect(rev.status).toBe(200);
    const again = await upload(
      accounts,
      '/payroll-disbursements/statement',
      file,
    );
    expect(again.body.lines[0].outcome).toBe('ALREADY_RECORDED');
    expect(
      await prisma.payslipDisbursement.count({ where: { payslipId: slip.id } }),
    ).toBe(1);
  });

  it('gives the dry run and the import the same answer for two lines on one payslip', async () => {
    const slip = await payslip();
    const file = statement([
      { ref: ref(), amount: '10000', code: slip.code },
      { ref: ref(), amount: '10000', code: slip.code },
    ]);
    const dry = await upload(accounts, PREVIEW, file);
    expect(dry.body.lines.map((l: { outcome: string }) => l.outcome)).toEqual([
      'MATCHED',
      'ERROR',
    ]);
    expect(dry.body).toMatchObject({
      matchedCount: 1,
      matchedPaise: NET,
      errorCount: 1,
    });
    const done = await upload(accounts, IMPORT, file);
    expect(done.body.lines.map((l: { outcome: string }) => l.outcome)).toEqual([
      'RECORDED',
      'ERROR',
    ]);
    expect(done.body.lines[1].message).toBe(dry.body.lines[1].message);
    expect(await count(slip.id)).toBe(1);
  });

  it('keeps the same reference on two payslips as two payments', async () => {
    const a = await payslip();
    const b = await payslip();
    const shared = ref();
    const res = await upload(
      accounts,
      IMPORT,
      statement([
        { ref: shared, amount: '10000', code: a.code },
        { ref: shared, amount: '10000', code: b.code },
      ]),
    );
    expect(res.body.lines.map((l: { outcome: string }) => l.outcome)).toEqual([
      'RECORDED',
      'RECORDED',
    ]);
    expect(await count(a.id)).toBe(1);
    expect(await count(b.id)).toBe(1);
  });

  it('refuses an amount above the balance, and one that is not the balance of a part-paid payslip', async () => {
    const over = await payslip();
    const part = await payslip();
    const partPay = await http()
      .post('/api/v1/payroll-disbursements')
      .set('Cookie', await sessionFor(accounts))
      .set('X-Requested-With', 'fetch')
      .send({
        payslipId: part.id,
        outcome: 'PAID',
        amountPaise: 400_000,
        reference: ref(),
        paidOn: '2005-07-01',
      });
    expect(partPay.status).toBe(201);
    const res = await upload(
      accounts,
      IMPORT,
      statement([
        { ref: ref(), amount: '10000.01', code: over.code },
        { ref: ref(), amount: '10000', code: part.code },
      ]),
    );
    expect(res.body.lines[0]).toMatchObject({ outcome: 'ERROR' });
    expect(res.body.lines[1]).toMatchObject({ outcome: 'ERROR' });
    expect(res.body.lines[1].message).toContain('6,000');
    expect(await count(over.id)).toBe(0);
    expect(await count(part.id)).toBe(1);
    const rest = await upload(
      accounts,
      IMPORT,
      statement([{ ref: ref(), amount: '6000', code: part.code }]),
    );
    expect(rest.body.lines[0].outcome).toBe('RECORDED');
  });

  it('refuses an unapproved payslip and a future date, and records nothing', async () => {
    const unapproved = await payslip({ approved: false });
    const slip = await payslip();
    const res = await upload(
      accounts,
      IMPORT,
      statement([
        { ref: ref(), amount: '10000', code: unapproved.code },
        { ref: ref(), amount: '10000', date: '2999-01-01', code: slip.code },
      ]),
    );
    expect(res.body.lines[0].message).toContain('not been approved');
    expect(res.body.lines[1].message).toContain('future');
    expect(await count(unapproved.id)).toBe(0);
    expect(await count(slip.id)).toBe(0);
  });

  it('refuses credits and returns, and a code inside another word', async () => {
    const a = await payslip();
    const b = await payslip();
    const c = await payslip();
    const csv =
      'Reference,Date,Amount,Narration,Type\n' +
      `${ref()},2005-07-01,10000,Salary ${codeText(a.code)},CR\n` +
      `${ref()},2005-07-01,10000,RTN ${codeText(b.code)},DR\n` +
      `${ref()},2005-07-01,10000,RE${codeText(c.code)},DR\n`;
    const res = await upload(accounts, IMPORT, csv);
    expect(res.body.lines[0].message).toContain('money in');
    expect(res.body.lines[1].outcome).toBe('RECORDED');
    expect(res.body.lines[2].message).toContain('No payslip code');
    expect(await count(a.id)).toBe(0);
    expect(await count(c.id)).toBe(0);
    const plain =
      'Reference,Date,Amount,Narration\n' +
      `${ref()},2005-07-01,10000,REFUND ${codeText((await payslip()).code)}\n`;
    const r2 = await upload(accounts, IMPORT, plain);
    expect(r2.body.lines[0].message).toContain('return');
  });

  it('says a failed reference is failed, not recorded', async () => {
    const slip = await payslip();
    const failedRef = ref();
    const rec = await http()
      .post('/api/v1/payroll-disbursements')
      .set('Cookie', await sessionFor(accounts))
      .set('X-Requested-With', 'fetch')
      .send({
        payslipId: slip.id,
        outcome: 'FAILED',
        amountPaise: NET,
        reference: failedRef,
        paidOn: '2005-07-01',
        reason: 'Closed account',
      });
    expect(rec.status).toBe(201);
    const res = await upload(
      accounts,
      IMPORT,
      statement([{ ref: failedRef, amount: '10000', code: slip.code }]),
    );
    expect(res.body.lines[0].outcome).toBe('ALREADY_RECORDED');
    expect(res.body.lines[0].message).toContain('failed');
  });

  it('records a failed line and a returned line with the bank reason (T-1220)', async () => {
    const failSlip = await payslip();
    const retSlip = await payslip();
    const failRef = ref();
    const paidRef = ref();
    const retRef = ref();
    // The payment that the bank later takes back.
    const paid = await upload(
      accounts,
      IMPORT,
      statement([{ ref: paidRef, amount: '10000', code: retSlip.code }]),
    );
    expect(paid.body.lines[0].outcome).toBe('RECORDED');

    const csv =
      'Reference,Date,Amount,Narration,Status,Reason,Original reference\n' +
      `${failRef},2005-07-01,10000,Salary ${codeText(failSlip.code)},Failed,Account closed,\n` +
      `${retRef},2005-07-02,10000,Salary ${codeText(retSlip.code)},Returned,R03 No such account,${paidRef}\n`;
    const dry = await upload(accounts, PREVIEW, csv);
    expect(dry.status).toBe(200);
    expect(dry.body).toMatchObject({
      failedCount: 1,
      returnedCount: 1,
      matchedPaise: 0,
      errorCount: 0,
    });
    expect(await count(failSlip.id)).toBe(0);

    const res = await upload(accounts, IMPORT, csv);
    expect(res.body.lines.map((l: { outcome: string }) => l.outcome)).toEqual([
      'RECORDED',
      'RECORDED',
    ]);
    const failed = await prisma.payslipDisbursement.findFirstOrThrow({
      where: { payslipId: failSlip.id },
    });
    expect(failed).toMatchObject({
      status: 'FAILED',
      failureReason: 'Account closed',
      reference: failRef,
    });
    const back = await prisma.payslipDisbursement.findFirstOrThrow({
      where: { payslipId: retSlip.id },
    });
    expect(back).toMatchObject({
      status: 'REVERSED',
      reverseReason: 'R03 No such account',
    });
    const slipRow = await prisma.payslip.findUniqueOrThrow({
      where: { id: retSlip.id },
    });
    expect(slipRow).toMatchObject({
      disbursedPaise: 0,
      reversedDisbursements: 1,
    });

    // A re-upload adds nothing.
    const again = await upload(accounts, IMPORT, csv);
    expect(again.body.lines.map((l: { outcome: string }) => l.outcome)).toEqual(
      ['ALREADY_RECORDED', 'ALREADY_RECORDED'],
    );
    // A return that matches no paid payment is listed, not guessed at.
    const lost = await upload(
      accounts,
      PREVIEW,
      `Reference,Date,Amount,Narration,Return code\n${ref()},2005-07-02,10000,Salary ${codeText(failSlip.code)},R01\n`,
    );
    expect(lost.body.lines[0].outcome).toBe('ERROR');
    expect(lost.body.lines[0].message).toContain('Original reference');
    // With the column, a reference that matches no paid payment is the not-found error.
    const missing = await upload(
      accounts,
      PREVIEW,
      `Reference,Date,Amount,Narration,Return code,Original reference\n${ref()},2005-07-02,10000,Salary ${codeText(failSlip.code)},R01,${ref()}\n`,
    );
    expect(missing.body.lines[0].outcome).toBe('ERROR');
    expect(missing.body.lines[0].message).toContain('no paid payment');
  });

  it('never reads a success return code as a return (T-1220)', async () => {
    const slip = await payslip();
    const paidRef = ref();
    const csv = `Reference,Date,Amount,Narration,Return code\n${paidRef},2005-07-01,10000,Salary ${codeText(slip.code)},00\n`;
    const first = await upload(accounts, IMPORT, csv);
    expect(first.body.lines[0]).toMatchObject({
      kind: 'PAID',
      outcome: 'RECORDED',
    });
    for (const url of [PREVIEW, IMPORT]) {
      const again = await upload(accounts, url, csv);
      expect(again.body.lines[0]).toMatchObject({
        kind: 'PAID',
        outcome: 'ALREADY_RECORDED',
      });
    }
    const row = await prisma.payslipDisbursement.findFirstOrThrow({
      where: { payslipId: slip.id },
    });
    expect(row.status).toBe('PAID');
    const after = await prisma.payslip.findUniqueOrThrow({
      where: { id: slip.id },
    });
    expect(after.disbursedPaise).toBe(10000 * 100);
  });

  it('reports the same for a payment and its return in one file (T-1220)', async () => {
    const slip = await payslip();
    const paidRef = ref();
    const csv =
      'Reference,Date,Amount,Narration,Status,Reason,Original reference\n' +
      `${paidRef},2005-07-01,10000,Salary ${codeText(slip.code)},Paid,,\n` +
      `${ref()},2005-07-02,10000,Salary ${codeText(slip.code)},Returned,R03,${paidRef}\n`;
    const dry = await upload(accounts, PREVIEW, csv);
    expect(dry.body.lines.map((l: { outcome: string }) => l.outcome)).toEqual([
      'MATCHED',
      'MATCHED',
    ]);
    expect(await count(slip.id)).toBe(0);
    const res = await upload(accounts, IMPORT, csv);
    expect(res.body.lines.map((l: { outcome: string }) => l.outcome)).toEqual([
      'RECORDED',
      'RECORDED',
    ]);
    const row = await prisma.payslipDisbursement.findFirstOrThrow({
      where: { payslipId: slip.id },
    });
    expect(row.status).toBe('REVERSED');
  });

  it('lists a failed amount above net pay, a return of another amount, and a return of a failed row (T-1220)', async () => {
    const slip = await payslip();
    const failRef = ref();
    const paidRef = ref();
    const header =
      'Reference,Date,Amount,Narration,Status,Reason,Original reference\n';
    const narr = `Salary ${codeText(slip.code)}`;
    const tooMuch = await upload(
      accounts,
      IMPORT,
      `${header}${ref()},2005-07-01,99999,${narr},Failed,Closed,\n`,
    );
    expect(tooMuch.body.lines[0].outcome).toBe('ERROR');
    expect(tooMuch.body.lines[0].message).toContain('net pay');
    expect(await count(slip.id)).toBe(0);

    await upload(
      accounts,
      IMPORT,
      `${header}${failRef},2005-07-01,10000,${narr},Failed,Closed,\n`,
    );
    const failedReturn = await upload(
      accounts,
      IMPORT,
      `${header}${ref()},2005-07-02,10000,${narr},Returned,R03,${failRef}\n`,
    );
    expect(failedReturn.body.lines[0].outcome).toBe('ERROR');
    expect(failedReturn.body.lines[0].message).toContain('no paid payment');

    const paid = await upload(
      accounts,
      IMPORT,
      statement([{ ref: paidRef, amount: '10000', code: slip.code }]),
    );
    expect(paid.body.lines[0].outcome).toBe('RECORDED');
    const partial = await upload(
      accounts,
      IMPORT,
      `${header}${ref()},2005-07-02,5000,${narr},Returned,R03,${paidRef}\n`,
    );
    expect(partial.body.lines[0].outcome).toBe('ERROR');
    expect(partial.body.lines[0].message).toContain('Reverse it by hand');
    const after = await prisma.payslip.findUniqueOrThrow({
      where: { id: slip.id },
    });
    expect(after.disbursedPaise).toBe(10000 * 100);
    const paidRow = await prisma.payslipDisbursement.findFirstOrThrow({
      where: { payslipId: slip.id, reference: paidRef },
    });
    expect(paidRow.status).toBe('PAID');
  });

  it('reads a quoted comma, and refuses a file that is not UTF-8 or is too large', async () => {
    const slip = await payslip();
    const quoted = `Reference,Date,Amount,Narration\n${ref()},2005-07-01,"10,000.00","Salary, ${codeText(slip.code)}"\n`;
    const ok = await upload(accounts, PREVIEW, quoted);
    expect(ok.body.matchedCount).toBe(1);
    const latin = Buffer.concat([
      Buffer.from('Reference,Date,Amount,Narration\nU1,2005-07-01,10,Caf'),
      Buffer.from([0xe9]),
      Buffer.from('\n'),
    ]);
    expect((await upload(accounts, PREVIEW, latin)).status).toBe(400);
    const big = Buffer.alloc(2 * 1024 * 1024 + 10, 'a');
    const tooBig = await upload(accounts, PREVIEW, big);
    expect(tooBig.status).toBe(400);
    expect(tooBig.body.message).toContain('MB');
  });

  it('imports a statement over 500 lines with one report, and refuses one over 5,000 (T-1222)', async () => {
    const slip = await payslip();
    const rows = [{ ref: ref(), amount: '10000', code: slip.code }];
    for (let n = 0; n < 749; n += 1) {
      rows.push({ ref: ref(), amount: '10000', code: 99999990 });
    }
    const file = statement(rows);
    const res = await upload(accounts, IMPORT, file);
    expect(res.status).toBe(200);
    expect(res.body.lines).toHaveLength(750);
    expect(res.body.matchedCount).toBe(1);
    expect(res.body.errorCount).toBe(749);
    expect(await count(slip.id)).toBe(1);
    const huge = statement(
      Array.from({ length: 5001 }, () => ({
        ref: ref(),
        amount: '1',
        code: 99999990,
      })),
    );
    const refused = await upload(accounts, PREVIEW, huge);
    expect(refused.status).toBe(400);
    expect(refused.body.message).toContain('5000');
  });
});
