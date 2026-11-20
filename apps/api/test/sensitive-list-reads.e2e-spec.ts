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

/** A month this file's own agency pays; the agency is the file's, so no other spec's payslips are in it. */
const MONTH = '2007-01';
const MONTH_DATE = new Date('2007-01-01T00:00:00.000Z');
const ACCOUNT = '123456789012';

// T-2211 (NEW-058, D-22211): the staff list with salaries and the payroll and statutory exports each leave one
// `sensitive_reads` row with the row count and the filters; a role whose list carries no salary leaves none.
describe('Sensitive list and export reads (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let accounts: TestUser;
  let manager: TestUser;
  /** On a statutory payslip (employer PF line), not approved. */
  let pfPerson: TestUser;
  /** On an approved payslip with bank details. */
  let paidPerson: TestUser;
  const tag = randomUUID().slice(0, 8);

  const http = () => request(app.getHttpServer());
  const get = async (user: TestUser, url: string) =>
    http()
      .get(`/api/v1${url}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch');

  const readsOf = (user: TestUser) =>
    prisma.sensitiveRead.findMany({
      where: { actorId: user.id },
      orderBy: { createdAt: 'asc' },
      select: {
        kind: true,
        rowCount: true,
        filters: true,
        candidateId: true,
        employeeId: true,
        vendorId: true,
      },
    });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = await useOwnAgency();
    boss = await createDeepa('BOSS');
    accounts = await createDeepa('ACCOUNTS', boss.id);
    manager = await createDeepa('MANAGER', boss.id);
    pfPerson = await createDeepa('RECRUITER', manager.id, {
      name: `Deepa ${tag} PF`,
      salaryPaise: 2_000_000,
    });
    paidPerson = await createDeepa('RECRUITER', manager.id, {
      name: `Deepa ${tag} Paid`,
      salaryPaise: 1_000_000,
    });

    const pf = await prisma.employerContributionComponent.create({
      data: {
        agencyId,
        name: `PF ${tag}`,
        kind: 'PERCENT_OF_GROSS',
        value: 100,
        category: 'EMPLOYER_PF',
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    await prisma.payslip.create({
      data: {
        userId: pfPerson.id,
        generatedById: boss.id,
        month: MONTH_DATE,
        grossPaise: 2_000_000,
        employerContributionsPaise: 180_000,
        employerContributions: {
          create: [
            {
              componentId: pf.id,
              name: pf.name,
              kind: 'PERCENT_OF_GROSS',
              value: 100,
              amountPaise: 180_000,
              sortOrder: 0,
            },
          ],
        },
      },
    });
    await prisma.payslip.create({
      data: {
        userId: paidPerson.id,
        generatedById: boss.id,
        month: MONTH_DATE,
        grossPaise: 1_000_000,
        approvedAt: new Date(),
        approvedById: boss.id,
      },
    });
    const identity = await http()
      .patch(`/api/v1/employees/${paidPerson.id}/identity`)
      .set('Cookie', await sessionFor(boss))
      .set('X-Requested-With', 'fetch')
      .send({ bankAccount: ACCOUNT, ifsc: 'HDFC0001234', bankName: 'Bank' });
    expect(identity.status).toBe(200);
  });

  afterAll(async () => {
    await prisma.sensitiveRead.deleteMany({
      where: { actorId: { in: userIds } },
    });
    await deleteAgencyPayroll(prisma, agencyId);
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
    await deleteOwnAgency(prisma);
    await app.close();
  });

  describe('GET /employees', () => {
    it('leaves one row with the page count and the filters when the list carries salaries', async () => {
      const res = await get(boss, `/employees?q=${tag}&pageSize=10`);
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(2);
      expect(res.body.items[0]).toHaveProperty('salaryPaise');

      expect(await readsOf(boss)).toEqual([
        {
          kind: 'EMPLOYEE_LIST',
          rowCount: 2,
          filters: { page: 1, pageSize: 10, q: tag },
          candidateId: null,
          employeeId: null,
          vendorId: null,
        },
      ]);

      // The Owner reads it in the Audit Center with its filters, never a figure.
      const audit = await get(
        boss,
        `/audit-events?area=ACCESS&actorId=${boss.id}`,
      );
      expect(audit.status).toBe(200);
      const row = (
        audit.body.items as { action: string; detail: string | null }[]
      ).find((i) => i.action === 'Staff list with salaries viewed');
      expect(row?.detail).toBe(`2 rows (page: 1, pageSize: 10, q: ${tag})`);
    });

    it('leaves none for a role whose list has no salary, or a page of only oneself', async () => {
      const res = await get(manager, `/employees?q=${tag}&pageSize=10`);
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(2);
      expect(res.body.items[0]).not.toHaveProperty('salaryPaise');
      expect(await readsOf(manager)).toEqual([]);

      const own = await get(
        accounts,
        `/employees?q=${encodeURIComponent(accounts.email)}`,
      );
      expect(own.status).toBe(200);
      expect(own.body.items).toHaveLength(1);
      expect(await readsOf(accounts)).toEqual([]);
    });
  });

  describe('payroll and statutory exports', () => {
    beforeEach(async () => {
      await prisma.sensitiveRead.deleteMany({
        where: { actorId: accounts.id },
      });
    });

    it('the statutory export leaves one row with the people in the file and the month and layout', async () => {
      const res = await get(
        accounts,
        `/payslips/cost-report/statutory-export?month=${MONTH}`,
      );
      expect(res.status).toBe(200);
      expect(await readsOf(accounts)).toEqual([
        {
          kind: 'STATUTORY_EXPORT',
          rowCount: 1,
          filters: { layout: 'SUMMARY', month: MONTH },
          candidateId: null,
          employeeId: null,
          vendorId: null,
        },
      ]);
    });

    it('the reconciliation export leaves one row with its payslip count and filters', async () => {
      const screen = await get(
        accounts,
        `/payroll-disbursements/reconciliation?month=${MONTH}&pageSize=100`,
      );
      expect(screen.status).toBe(200);
      expect(screen.body.total).toBe(2);
      // The screen itself is not an export.
      expect(await readsOf(accounts)).toEqual([]);

      const res = await get(
        accounts,
        `/payroll-disbursements/reconciliation/export?month=${MONTH}&q=${tag}`,
      );
      expect(res.status).toBe(200);
      expect(await readsOf(accounts)).toEqual([
        {
          kind: 'RECONCILIATION_EXPORT',
          rowCount: 2,
          filters: { month: MONTH, q: tag },
          candidateId: null,
          employeeId: null,
          vendorId: null,
        },
      ]);
    });

    it('the bank file leaves one row with the payees in it', async () => {
      const res = await get(
        accounts,
        `/payroll-disbursements/bank-file?month=${MONTH}`,
      );
      expect(res.status).toBe(200);
      expect(res.text).toContain(ACCOUNT);
      expect(await readsOf(accounts)).toEqual([
        {
          kind: 'BANK_FILE',
          rowCount: 1,
          filters: { layout: 'GENERIC', month: MONTH },
          candidateId: null,
          employeeId: null,
          vendorId: null,
        },
      ]);
    });

    it('a refused export (wrong role, bad month) leaves none', async () => {
      for (const url of [
        `/payslips/cost-report/statutory-export?month=${MONTH}`,
        `/payroll-disbursements/reconciliation/export?month=${MONTH}`,
        `/payroll-disbursements/bank-file?month=${MONTH}`,
      ]) {
        expect((await get(manager, url)).status).toBe(403);
      }
      expect(
        (await get(accounts, '/payslips/cost-report/statutory-export')).status,
      ).toBe(400);
      expect(await readsOf(manager)).toEqual([]);
      expect(await readsOf(accounts)).toEqual([]);
    });

    it('a portal layout refused for a member with no UAN (400) leaves none', async () => {
      const res = await get(
        accounts,
        `/payslips/cost-report/statutory-export?month=${MONTH}&layout=EPFO_ECR`,
      );
      expect(res.status).toBe(400);
      expect(res.body.message).toContain('no UAN');
      expect(await readsOf(accounts)).toEqual([]);
    });
  });
});
