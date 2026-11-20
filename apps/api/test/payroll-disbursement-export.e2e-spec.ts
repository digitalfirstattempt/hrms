import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencyPayroll,
  deleteOwnAgency,
  sessionFor,
  useOwnAgency,
  userIds,
} from './helpers.js';

/** Months no other spec file uses. */
const MONTH = '2005-08';
const MONTH_DATE = new Date('2005-08-01T00:00:00.000Z');
const EMPTY_MONTH = '2005-09';
/** Net = 1,000,000 + 50,000 - 20,000 - 30,000 = 1,000,000 paise. */
const NET = 1_000_000;

type Row = {
  id: string;
  code: number;
  employee: { name: string };
  netPaise: number;
  disbursedPaise: number;
  balancePaise: number;
  state: string;
  exception: string | null;
};
type Screen = {
  items: Row[];
  total: number;
  totals: {
    duePaise: number;
    disbursedPaise: number;
    balancePaise: number;
    exceptionCount: number;
  };
};

const rupees = (paise: number) =>
  `${Math.trunc(paise / 100)}.${String(paise % 100).padStart(2, '0')}`;

describe('Disbursement reconciliation export and alerts (T-1024, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let accounts: TestUser;
  let otherAccounts: TestUser;

  const http = () => request(app.getHttpServer());
  const get = async (user: TestUser, url: string) =>
    http()
      .get(`/api/v1${url}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch');
  const post = async (user: TestUser, url: string, body: object) =>
    http()
      .post(`/api/v1${url}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function payslip(name?: string) {
    const person = await createDeepa('RECRUITER', null, {
      name: name ?? `Exp ${randomUUID().slice(0, 8)}`,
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
        approvedAt: new Date(),
        approvedById: boss.id,
      },
      select: { id: true, code: true },
    });
    return { ...slip, person };
  }

  const record = (
    user: TestUser,
    payslipId: string,
    body: Record<string, unknown> = {},
  ) =>
    post(user, '/payroll-disbursements', {
      payslipId,
      outcome: 'PAID',
      amountPaise: NET,
      reference: `UTR-${randomUUID().slice(0, 8)}`,
      paidOn: '2005-09-01',
      ...body,
    });

  const fail = (user: TestUser, payslipId: string, reference?: string) =>
    record(user, payslipId, {
      outcome: 'FAILED',
      amountPaise: NET,
      reason: 'Account closed',
      ...(reference ? { reference } : {}),
    });

  const noticesOf = (disbursementId: string) =>
    prisma.notification.findMany({
      where: { disbursementId },
      select: { userId: true, kind: true, message: true, month: true },
    });

  /** The CSV's data lines as cells (names here hold no comma or quote). */
  const cellsOf = (csv: string) =>
    csv
      .slice(1)
      .split('\r\n')
      .filter((l) => l !== '')
      .map((l) => l.split(','));

  const screenOf = async (query: string): Promise<Screen> => {
    const res = await get(
      boss,
      `/payroll-disbursements/reconciliation?month=${MONTH}&pageSize=100${query}`,
    );
    expect(res.status).toBe(200);
    return res.body as Screen;
  };

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = await useOwnAgency();
    boss = await createDeepa('BOSS');
    accounts = await createDeepa('ACCOUNTS');
    otherAccounts = await createDeepa('ACCOUNTS');
  });

  afterAll(async () => {
    const mine = { payslip: { userId: { in: userIds } } };
    await prisma.notification.deleteMany({
      where: { disbursement: mine },
    });
    await deleteAgencyPayroll(prisma, agencyId);
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteOwnAgency(prisma);
    await app.close();
  });

  describe('export', () => {
    it('is for the Owner and Accounts only', async () => {
      for (const role of ['MANAGER', 'TL', 'RECRUITER'] as const) {
        const user = await createDeepa(role);
        expect(
          (
            await get(
              user,
              `/payroll-disbursements/reconciliation/export?month=${MONTH}`,
            )
          ).status,
        ).toBe(403);
      }
      for (const user of [boss, accounts]) {
        expect(
          (
            await get(
              user,
              `/payroll-disbursements/reconciliation/export?month=${MONTH}`,
            )
          ).status,
        ).toBe(200);
      }
    });

    it('refuses a bad month and a page parameter', async () => {
      expect(
        (await get(boss, '/payroll-disbursements/reconciliation/export'))
          .status,
      ).toBe(400);
      expect(
        (
          await get(
            boss,
            `/payroll-disbursements/reconciliation/export?month=${MONTH}&page=2`,
          )
        ).status,
      ).toBe(400);
    });

    it('has the same rows and totals as the screen, for every filter', async () => {
      const paid = await payslip('=Deepa paid');
      const part = await payslip();
      const failed = await payslip();
      const reversed = await payslip();
      await payslip(); // untouched
      expect((await record(accounts, paid.id)).status).toBe(201);
      expect(
        (await record(accounts, part.id, { amountPaise: 400_000 })).status,
      ).toBe(201);
      expect((await fail(accounts, failed.id)).status).toBe(201);
      const toReverse = await record(accounts, reversed.id);
      expect(
        (
          await post(
            accounts,
            `/payroll-disbursements/${toReverse.body.id}/reverse`,
            { reason: 'Bank returned it' },
          )
        ).status,
      ).toBe(200);

      for (const query of [
        '',
        '&exceptionsOnly=true',
        '&state=PART_PAID',
        '&q=paid',
      ]) {
        const screen = await screenOf(query);
        const exportQuery = query.replace('&pageSize=100', '');
        const res = await get(
          accounts,
          `/payroll-disbursements/reconciliation/export?month=${MONTH}${exportQuery}`,
        );
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toContain('text/csv');
        expect(res.headers['content-disposition']).toContain(
          `disbursement-reconciliation-${MONTH}.csv`,
        );
        const lines = cellsOf(res.text);
        const header = lines.shift();
        expect(res.text.charCodeAt(0)).toBe(0xfeff);
        expect(header?.[0]).toBe('Month');
        const total = lines.pop();
        // The same rows, in the same order, with the same figures.
        expect(lines.map((l) => l[1])).toEqual(
          screen.items.map((r) => `PAY-${String(r.code).padStart(4, '0')}`),
        );
        expect(lines.map((l) => [l[3], l[4], l[5]])).toEqual(
          screen.items.map((r) => [
            rupees(r.netPaise),
            rupees(r.disbursedPaise),
            rupees(r.balancePaise),
          ]),
        );
        // The totals row is the screen's totals, not a sum of the rows.
        expect(total?.slice(3, 6)).toEqual([
          rupees(screen.totals.duePaise),
          rupees(screen.totals.disbursedPaise),
          rupees(screen.totals.balancePaise),
        ]);
        expect(total?.[7]).toBe(
          `${screen.totals.exceptionCount} need attention`,
        );
        expect(lines).toHaveLength(screen.total);
      }

      const all = await screenOf('');
      expect(all.items.length).toBeGreaterThanOrEqual(5);
      const exceptions = await screenOf('&exceptionsOnly=true');
      expect(exceptions.items.map((r) => r.exception).sort()).toEqual([
        'FAILED',
        'PART_PAID',
        'REVERSED',
      ]);
      // A name that starts like a formula is written as text.
      const csv = (
        await get(
          boss,
          `/payroll-disbursements/reconciliation/export?month=${MONTH}&q=paid`,
        )
      ).text;
      expect(csv).toContain("'=Deepa paid");
    });

    it('carries no bank account column and writes an empty month as header and totals', async () => {
      const csv = (
        await get(
          boss,
          `/payroll-disbursements/reconciliation/export?month=${MONTH}`,
        )
      ).text;
      expect(csv.split('\r\n')[0]).not.toMatch(/account|ifsc|bank/i);
      const empty = await get(
        boss,
        `/payroll-disbursements/reconciliation/export?month=${EMPTY_MONTH}`,
      );
      expect(empty.status).toBe(200);
      expect(cellsOf(empty.text)).toHaveLength(2);
    });
  });

  describe('alerts', () => {
    it('tells the Owner and the other Accounts people, once, when a payment fails', async () => {
      const slip = await payslip();
      const reference = `UTR-${randomUUID().slice(0, 8)}`;
      const res = await fail(accounts, slip.id, reference);
      expect(res.status).toBe(201);
      const notices = await noticesOf(res.body.id);
      const to = new Set(notices.map((n) => n.userId));
      expect(to.has(boss.id)).toBe(true);
      expect(to.has(otherAccounts.id)).toBe(true);
      expect(to.has(accounts.id)).toBe(false); // never the caller
      for (const n of notices) {
        expect(n.kind).toBe('DISBURSEMENT_FAILED');
        expect(n.month).toBe(MONTH);
        expect(n.message).toBe(
          `The salary payment for ${slip.person.name} (PAY-${String(slip.code).padStart(4, '0')}, ${MONTH}) failed. It needs to be paid again.`,
        );
        // No amount, no account number: no digit is left once the code, month and name are taken out.
        expect(
          n.message
            .replace(/PAY-\d+/, '')
            .replace(MONTH, '')
            .replace(slip.person.name, ''),
        ).not.toMatch(/\d/);
      }
      // The same bank reference again is refused and tells nobody twice.
      const before = (await noticesOf(res.body.id)).length;
      expect((await fail(accounts, slip.id, reference)).status).toBe(409);
      expect((await noticesOf(res.body.id)).length).toBe(before);
    });

    it('tells them when a payment is reversed, once, and not for a plain payment', async () => {
      const slip = await payslip();
      const paid = await record(accounts, slip.id);
      expect(paid.status).toBe(201);
      expect(await noticesOf(paid.body.id)).toHaveLength(0);

      const reverse = () =>
        post(boss, `/payroll-disbursements/${paid.body.id}/reverse`, {
          reason: 'Bank returned it',
        });
      expect((await reverse()).status).toBe(200);
      const notices = await noticesOf(paid.body.id);
      const to = new Set(notices.map((n) => n.userId));
      expect(to.has(accounts.id)).toBe(true);
      expect(to.has(otherAccounts.id)).toBe(true);
      expect(to.has(boss.id)).toBe(false); // the Owner reversed it
      expect(notices.every((n) => n.kind === 'DISBURSEMENT_REVERSED')).toBe(
        true,
      );
      // A second reversal is refused and tells nobody again.
      expect((await reverse()).status).toBe(409);
      expect((await noticesOf(paid.body.id)).length).toBe(notices.length);
    });

    it('cannot be muted, and shows in the person’s bell', async () => {
      await prisma.user.update({
        where: { id: otherAccounts.id },
        data: { mutedNotificationKinds: ['DISBURSEMENT_FAILED'] },
      });
      const slip = await payslip();
      const res = await fail(accounts, slip.id);
      expect(res.status).toBe(201);
      const bell = await get(otherAccounts, '/notifications?pageSize=100');
      expect(bell.status).toBe(200);
      expect(
        (bell.body.items as { kind: string; month: string | null }[]).some(
          (n) => n.kind === 'DISBURSEMENT_FAILED' && n.month === MONTH,
        ),
      ).toBe(true);
      await prisma.user.update({
        where: { id: otherAccounts.id },
        data: { mutedNotificationKinds: [] },
      });
    });

    it('does not ask for a voided payslip to be paid again', async () => {
      const slip = await payslip();
      const paid = await record(accounts, slip.id);
      expect(paid.status).toBe(201);
      await prisma.payslip.update({
        where: { id: slip.id },
        data: { archivedAt: new Date() },
      });
      const res = await post(
        boss,
        `/payroll-disbursements/${paid.body.id}/reverse`,
        { reason: 'Bank returned it' },
      );
      expect(res.status).toBe(200);
      const notices = await noticesOf(paid.body.id);
      expect(notices.length).toBeGreaterThan(0);
      for (const n of notices) {
        expect(n.kind).toBe('DISBURSEMENT_REVERSED');
        expect(n.message).toBe(
          `The salary payment for ${slip.person.name} (PAY-${String(slip.code).padStart(4, '0')}, ${MONTH}) was reversed.`,
        );
      }
    });

    it('raises nothing for a batch payment or a statement import', async () => {
      const batched = await payslip();
      const dryRun = await payslip();
      const imported = await payslip();
      const noticesOfSlips = (ids: string[]) =>
        prisma.notification.count({
          where: { disbursement: { payslipId: { in: ids } } },
        });
      const ids = [batched.id, dryRun.id, imported.id];

      const batch = await post(accounts, '/payroll-disbursements/batch', {
        payslipIds: [batched.id],
        reference: `UTR-${randomUUID().slice(0, 8)}`,
        paidOn: '2005-09-01',
      });
      expect(batch.status).toBe(200);
      expect(await noticesOfSlips(ids)).toBe(0);

      const code = (n: number) => `PAY-${String(n).padStart(4, '0')}`;
      const csv = (slip: { code: number }) =>
        `Reference,Date,Amount,Narration\nUTR${randomUUID().slice(0, 8).toUpperCase()},2005-09-01,${rupees(NET)},Salary ${code(slip.code)}`;
      const upload = async (url: string, body: string) =>
        http()
          .post(`/api/v1${url}`)
          .set('Cookie', await sessionFor(accounts))
          .set('X-Requested-With', 'fetch')
          .attach('file', Buffer.from(body, 'utf8'), 'statement.csv');

      const preview = await upload(
        '/payroll-disbursements/statement/preview',
        csv(dryRun),
      );
      expect(preview.status).toBe(200);
      expect(preview.body.lines[0].outcome).toBe('MATCHED');
      const real = await upload(
        '/payroll-disbursements/statement',
        csv(imported),
      );
      expect(real.status).toBe(200);
      expect(real.body.lines[0].outcome).toBe('RECORDED');
      expect(await noticesOfSlips(ids)).toBe(0);
    });

    it('never fails the payment when the notice cannot be written', async () => {
      const slip = await payslip();
      // The app's client, not the spec's own (bootApp gives the spec a separate one, T-2154).
      const appPrisma = app.get(PrismaService);
      const original = appPrisma.notification.createMany.bind(
        appPrisma.notification,
      );
      appPrisma.notification.createMany = (() => {
        throw new Error('bell down');
      }) as typeof appPrisma.notification.createMany;
      let res;
      try {
        res = await fail(accounts, slip.id);
      } finally {
        appPrisma.notification.createMany = original;
      }
      expect(res.status).toBe(201);
      expect(res.body.status).toBe('FAILED');
      expect(await noticesOf(res.body.id)).toHaveLength(0);
      const screen = await get(
        boss,
        `/payroll-disbursements?payslipId=${slip.id}`,
      );
      expect(screen.body.total).toBe(1);
    });
  });
});
