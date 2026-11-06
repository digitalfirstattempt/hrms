import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

const MONTH = '2033-04';
const MONTH_DATE = new Date('2033-04-01T00:00:00.000Z');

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
      expect(lines).toContain(
        `${MONTH},Deepa,${person.email},1800.00,650.00,2450.00`,
      );
      expect(lines).toContain(
        `${MONTH},Deepa,${other.email},1500.50,0.00,1500.50`,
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
        `${MONTH},Total,,${rupees(pfTotal)},${rupees(esicTotal)},${rupees(pfTotal + esicTotal)}`,
      );
    }
  });

  it('refuses other roles and a bad month', async () => {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    for (const user of [manager, tl, recruiter]) {
      await http()
        .get('/api/v1/payslips/cost-report/statutory-export')
        .query({ month: MONTH })
        .set('Cookie', await sessionFor(user))
        .expect(403);
    }
    await http()
      .get('/api/v1/payslips/cost-report/statutory-export')
      .query({ month: '2033-13' })
      .set('Cookie', await sessionFor(boss))
      .expect(400);
  });

  afterAll(async () => {
    await prisma.payslipEmployerContribution.deleteMany({
      where: { payslip: { userId: { in: userIds } } },
    });
    await prisma.payslip.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.employerContributionComponent.deleteMany({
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
