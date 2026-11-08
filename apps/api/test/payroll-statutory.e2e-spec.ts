import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

const MONTH = '2033-04';
const MONTH_DATE = new Date('2033-04-01T00:00:00.000Z');
// Test values only: a 12-digit UAN and a 10-digit ESIC number (T-1180, D-440).
const UAN = '100123456789';
const ESIC_NUMBER = '1234567890';

describe('Statutory returns export (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  it('exports PF and ESIC per person for Owner and Accounts, equal to the cost report', async () => {
    const boss = await createDeepa('BOSS');
    const accounts = await createDeepa('ACCOUNTS', boss.id);
    const tl = await createDeepa('TL', boss.id);
    const person = await createDeepa('RECRUITER', tl.id);
    const other = await createDeepa('RECRUITER', tl.id);
    const tag = randomUUID().slice(0, 8);
    const component = (
      name: string,
      category: 'EMPLOYER_PF' | 'EMPLOYER_ESIC' | 'GRATUITY',
    ) =>
      prisma.employerContributionComponent.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `${name} ${tag}`,
          kind: 'PERCENT_OF_GROSS',
          value: 100,
          category,
          createdById: boss.id,
        },
        select: { id: true, name: true },
      });
    const pf = await component('PF', 'EMPLOYER_PF');
    const esic = await component('ESIC', 'EMPLOYER_ESIC');
    // A renamed PF version: its line name differs, its category is the same.
    const pfRenamed = await component('Provident fund', 'EMPLOYER_PF');
    const gratuity = await component('Gratuity', 'GRATUITY');
    const voidedPerson = await createDeepa('RECRUITER', tl.id);
    const weeklyPerson = await createDeepa('RECRUITER', tl.id);
    const payslip = (
      userId: string,
      lines: { c: { id: string; name: string }; amountPaise: number }[],
      extra: { archivedAt?: Date; weekStart?: Date } = {},
    ) =>
      prisma.payslip.create({
        data: {
          ...extra,
          userId,
          month: MONTH_DATE,
          grossPaise: 2_000_000,
          employerContributionsPaise: lines.reduce(
            (s, l) => s + l.amountPaise,
            0,
          ),
          generatedById: boss.id,
          employerContributions: {
            create: lines.map((l, i) => ({
              componentId: l.c.id,
              name: l.c.name,
              kind: 'PERCENT_OF_GROSS' as const,
              value: 100,
              amountPaise: l.amountPaise,
              sortOrder: i,
            })),
          },
        },
      });
    await payslip(person.id, [
      { c: pf, amountPaise: 180_000 },
      { c: esic, amountPaise: 65_000 },
      { c: gratuity, amountPaise: 96_200 },
    ]);
    await payslip(other.id, [
      { c: pf, amountPaise: 100_050 },
      { c: pfRenamed, amountPaise: 50_000 },
    ]);
    // A voided payslip and a weekly one (no contribution lines) are not in the file.
    await payslip(voidedPerson.id, [{ c: pf, amountPaise: 777_700 }], {
      archivedAt: new Date(),
    });
    await payslip(weeklyPerson.id, [], {
      weekStart: new Date('2033-04-04T00:00:00.000Z'),
    });

    // Only `person` has IDs on file, written through the identity route as the Owner.
    await http()
      .patch(`/api/v1/employees/${person.id}/identity`)
      .set('Cookie', await sessionFor(boss))
      .set('X-Requested-With', 'fetch')
      .send({ uan: UAN, esicNumber: ESIC_NUMBER })
      .expect(200);

    for (const user of [boss, accounts]) {
      const res = await http()
        .get('/api/v1/payslips/cost-report/statutory-export')
        .query({ month: MONTH })
        .set('Cookie', await sessionFor(user))
        .expect(200);
      expect(res.headers['content-type']).toContain('text/csv');
      expect(res.headers['content-disposition']).toContain(
        `statutory-returns-${MONTH}.csv`,
      );
      const lines = res.text.replace(/^﻿/, '').split('\r\n');
      expect(lines[0]).toBe(
        'Month,Name,Email,UAN,ESIC number,Employer PF (INR),Employer ESIC (INR),Total (INR)',
      );
      expect(lines).toContain(
        `${MONTH},Deepa,${person.email},${UAN},${ESIC_NUMBER},1800.00,650.00,2450.00`,
      );
      // A person with no IDs on file has empty cells, and the row is still there.
      expect(lines).toContain(
        `${MONTH},Deepa,${other.email},,,1500.50,0.00,1500.50`,
      );
      // Gratuity, the voided payslip and the weekly payslip are not in the file.
      expect(res.text).not.toContain('962.00');
      expect(res.text).not.toContain('7777.00');
      expect(res.text).not.toContain(voidedPerson.email);
      expect(res.text).not.toContain(weeklyPerson.email);

      const report = await http()
        .get('/api/v1/payslips/cost-report')
        .query({ month: MONTH })
        .set('Cookie', await sessionFor(user))
        .expect(200);
      // Every line name whose component is PF or ESIC, summed from the cost report.
      const names = await prisma.payslipEmployerContribution.findMany({
        where: {
          payslip: { month: MONTH_DATE, archivedAt: null },
          component: { category: { in: ['EMPLOYER_PF', 'EMPLOYER_ESIC'] } },
        },
        distinct: ['name'],
        select: { name: true, component: { select: { category: true } } },
      });
      const reported = report.body.contributions as {
        name: string;
        amountPaise: number;
      }[];
      const total = (category: string) =>
        reported
          .filter((c) =>
            names.some(
              (n) => n.name === c.name && n.component.category === category,
            ),
          )
          .reduce((sum, c) => sum + c.amountPaise, 0);
      const rupees = (paise: number) =>
        `${Math.trunc(paise / 100)}.${String(paise % 100).padStart(2, '0')}`;
      const pfTotal = total('EMPLOYER_PF');
      const esicTotal = total('EMPLOYER_ESIC');
      expect(pfTotal).toBe(180_000 + 100_050 + 50_000);
      expect(report.body.statutoryPayslips).toBe(2);
      expect(lines).toContain(
        `${MONTH},Total,,,,${rupees(pfTotal)},${rupees(esicTotal)},${rupees(pfTotal + esicTotal)}`,
      );
    }
  });

  it('logs one REVEALED row per ID value per download, never a value, and the IDs are not readable elsewhere', async () => {
    const boss = await createDeepa('BOSS');
    const accounts = await createDeepa('ACCOUNTS', boss.id);
    const tl = await createDeepa('TL', boss.id);
    const person = await createDeepa('RECRUITER', tl.id);
    const component = await prisma.employerContributionComponent.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `PF ${randomUUID().slice(0, 8)}`,
        kind: 'PERCENT_OF_GROSS',
        value: 100,
        category: 'EMPLOYER_PF',
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    await prisma.payslip.create({
      data: {
        userId: person.id,
        month: MONTH_DATE,
        grossPaise: 2_000_000,
        employerContributionsPaise: 1_000,
        generatedById: boss.id,
        employerContributions: {
          create: [
            {
              componentId: component.id,
              name: component.name,
              kind: 'PERCENT_OF_GROSS' as const,
              value: 100,
              amountPaise: 1_000,
              sortOrder: 0,
            },
          ],
        },
      },
    });
    const bossCookie = await sessionFor(boss);
    await http()
      .patch(`/api/v1/employees/${person.id}/identity`)
      .set('Cookie', bossCookie)
      .set('X-Requested-With', 'fetch')
      .send({ uan: UAN })
      .expect(200);
    const row = await prisma.employeeIdentity.findUniqueOrThrow({
      where: { userId: person.id },
    });
    // Ciphertext at rest, in its own column.
    expect(row.uanCipher).toMatch(/^1\./);
    expect(row.uanCipher).not.toContain(UAN);
    expect(row.esicNumberCipher).toBeNull();

    const before = await prisma.employeeIdentityEvent.count({
      where: { employeeId: person.id, kind: 'REVEALED' },
    });
    await http()
      .get('/api/v1/payslips/cost-report/statutory-export')
      .query({ month: MONTH })
      .set('Cookie', await sessionFor(accounts))
      .expect(200);
    const revealed = await prisma.employeeIdentityEvent.findMany({
      where: { employeeId: person.id, kind: 'REVEALED' },
    });
    // One value stored, one REVEALED row, written by the downloader.
    expect(revealed).toHaveLength(before + 1);
    expect(revealed).toContainEqual(
      expect.objectContaining({ field: 'UAN', actorId: accounts.id }),
    );
    // The identity read answers masked to the Owner, and a Team Lead cannot read it at all.
    const masked = await http()
      .get(`/api/v1/employees/${person.id}/identity`)
      .set('Cookie', bossCookie)
      .expect(200);
    expect(masked.body.uan).toBe('XXXXXXXX6789');
    expect(JSON.stringify(masked.body)).not.toContain(UAN);
    await http()
      .get(`/api/v1/employees/${person.id}/identity`)
      .set('Cookie', await sessionFor(tl))
      .expect(403);
  });

  it('writes the EPFO ECR file and the ESIC sheet from payslips, employee PF share and IDs (T-1340)', async () => {
    const boss = await createDeepa('BOSS');
    const accounts = await createDeepa('ACCOUNTS', boss.id);
    const tl = await createDeepa('TL', boss.id);
    const person = await createDeepa('RECRUITER', tl.id);
    const tag = randomUUID().slice(0, 8);
    const month = '2033-05';
    const monthDate = new Date('2033-05-01T00:00:00.000Z');
    const pf = await prisma.employerContributionComponent.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `PF ${tag}`,
        kind: 'PERCENT_OF_GROSS',
        value: 1200,
        category: 'EMPLOYER_PF',
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    const esic = await prisma.employerContributionComponent.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `ESIC ${tag}`,
        kind: 'PERCENT_OF_GROSS',
        value: 325,
        category: 'EMPLOYER_ESIC',
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    const employeePf = await prisma.deductionComponent.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Employee PF ${tag}`,
        kind: 'PERCENT_OF_GROSS',
        value: 1200,
        category: 'EMPLOYEE_PF',
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    await prisma.payslip.create({
      data: {
        userId: person.id,
        month: monthDate,
        grossPaise: 1_800_000,
        unpaidLeaveHalfDays: 2,
        unpaidLeavePaise: 60_000,
        deductionsPaise: 180_000,
        employerContributionsPaise: 240_000,
        generatedById: boss.id,
        employerContributions: {
          create: [
            {
              componentId: pf.id,
              name: pf.name,
              kind: 'PERCENT_OF_GROSS',
              value: 1200,
              amountPaise: 180_000,
              sortOrder: 0,
            },
            {
              componentId: esic.id,
              name: esic.name,
              kind: 'PERCENT_OF_GROSS',
              value: 325,
              amountPaise: 60_000,
              sortOrder: 1,
            },
          ],
        },
        deductions: {
          create: [
            {
              componentId: employeePf.id,
              name: employeePf.name,
              kind: 'PERCENT_OF_GROSS',
              value: 1200,
              amountPaise: 180_000,
              sortOrder: 0,
            },
          ],
        },
      },
    });
    const get = async (
      user: Parameters<typeof sessionFor>[0],
      layout: string,
      status: number,
    ) =>
      http()
        .get('/api/v1/payslips/cost-report/statutory-export')
        .query({ month, layout })
        .set('Cookie', await sessionFor(user))
        .expect(status);

    // No UAN yet: the ECR refuses with a sentence naming the person.
    const refused = await get(accounts, 'EPFO_ECR', 400);
    expect(refused.body.message).toMatch(/no UAN/);

    await http()
      .patch(`/api/v1/employees/${person.id}/identity`)
      .set('Cookie', await sessionFor(boss))
      .set('X-Requested-With', 'fetch')
      .send({ uan: UAN, esicNumber: ESIC_NUMBER })
      .expect(200);

    const ecr = await get(accounts, 'EPFO_ECR', 200);
    expect(ecr.headers['content-type']).toContain('text/plain');
    expect(ecr.headers['content-disposition']).toContain(`ecr-${month}.txt`);
    // Gross 18,000 - 600 unpaid = 17,400; wages capped at 15,000; EPF 1,800; EPS 1,250; diff 550; 1 NCP day.
    expect(ecr.text).toContain(
      `${UAN}#~#Deepa#~#17400#~#15000#~#15000#~#15000#~#1800#~#1250#~#550#~#1#~#0\r\n`,
    );

    const sheet = await get(boss, 'ESIC_SHEET', 200);
    expect(sheet.headers['content-type']).toContain('text/csv');
    const lines = sheet.text.split('\r\n');
    expect(lines[0].startsWith('IP Number,IP Name,')).toBe(true);
    expect(lines).toContain(`${ESIC_NUMBER},Deepa,30,17400,0,`);

    // A bad layout is a 400, and a role outside the route stays 403.
    await get(boss, 'NOPE', 400);
    await get(tl, 'EPFO_ECR', 403);
  });

  it('refuses other roles and a bad month', async () => {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    for (const user of [manager, tl, recruiter]) {
      const res = await http()
        .get('/api/v1/payslips/cost-report/statutory-export')
        .query({ month: MONTH })
        .set('Cookie', await sessionFor(user))
        .expect(403);
      // No file, so no ID column and no value (T-1180, D-441).
      expect(res.headers['content-type']).not.toContain('text/csv');
      expect(res.text).not.toMatch(/UAN|ESIC number|Employer PF/);
    }
    await http()
      .get('/api/v1/payslips/cost-report/statutory-export')
      .query({ month: '2033-13' })
      .set('Cookie', await sessionFor(boss))
      .expect(400);
  });

  afterAll(async () => {
    await prisma.employeeIdentityEvent.deleteMany({
      where: {
        OR: [{ employeeId: { in: userIds } }, { actorId: { in: userIds } }],
      },
    });
    await prisma.employeeIdentity.deleteMany({
      where: {
        OR: [{ userId: { in: userIds } }, { updatedById: { in: userIds } }],
      },
    });
    await prisma.payslipDeduction.deleteMany({
      where: { payslip: { userId: { in: userIds } } },
    });
    await prisma.payslipEmployerContribution.deleteMany({
      where: { payslip: { userId: { in: userIds } } },
    });
    await prisma.payslip.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.employerContributionComponent.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.deductionComponent.deleteMany({
      where: { createdById: { in: userIds } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });
});
