import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';
import { invoiceNumbering } from './invoice-fixture.js';

/**
 * Two-agency cases for every module (T-1631, follow-up of T-1501, D-790): for clients, vendors, candidates,
 * requirements, invoices, payroll, reports and exports, a person of agency B lists, opens, exports and writes
 * what agency A holds and gets an empty page or a 404. Each case has an own-agency control, so a route that
 * answers 404 for everyone cannot pass.
 */
describe('Two-agency list, detail, export and write cases (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ownAgencyId: string;
  let otherAgencyId: string;

  const http = () => request(app.getHttpServer());
  const cookies = new Map<string, string>();
  const as = (user: TestUser) => cookies.get(user.id) ?? '';
  const get = (user: TestUser, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', as(user));
  const send = (
    method: 'post' | 'patch',
    user: TestUser,
    path: string,
    body: object,
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', as(user))
      .set('X-Requested-With', 'fetch')
      .send(body);
  const phone = () => String(6_000_000_000 + randomInt(0, 999_999_999));
  /** Makes every name this file creates unique, so a search finds only its own rows. */
  const run = randomUUID().slice(0, 8);
  const clientIds: string[] = [];
  const vendorIds: string[] = [];
  const candidateIds: string[] = [];
  const requirementIds: string[] = [];
  const invoiceIds: string[] = [];
  const componentIds: string[] = [];
  const reportDay = '2009-06-15';

  async function agencyWith(agencyId: string, label: string) {
    const extra = { agencyId };
    const boss = await createDeepa('BOSS', null, extra);
    const manager = await createDeepa('MANAGER', boss.id, extra);
    const accounts = await createDeepa('ACCOUNTS', manager.id, extra);
    const tl = await createDeepa('TL', manager.id, extra);
    const recruiter = await createDeepa('RECRUITER', tl.id, extra);
    const client = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        name: `${label} Mills ${run} ${randomUUID().slice(0, 6)}`,
        managerId: manager.id,
        createdById: boss.id,
        agencyId,
      },
    });
    const requirement = await prisma.requirement.create({
      data: {
        title: `${label} role ${run}`,
        clientId: client.id,
        createdById: boss.id,
      },
    });
    const vendor = await prisma.vendor.create({
      data: {
        name: `${label} Staffing ${run} ${randomUUID().slice(0, 6)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: phone(),
        ownerId: manager.id,
        createdById: boss.id,
        agencyId,
      },
    });
    const candidate = await prisma.candidate.create({
      data: {
        name: `${label} Deepa ${run}`,
        phone: phone(),
        ownerId: recruiter.id,
        agencyId,
      },
    });
    const half = 9_000;
    const invoice = await prisma.invoice.create({
      data: {
        ...invoiceNumbering(reportDay),
        agencyId,
        clientId: client.id,
        clientName: client.name,
        clientGstin: '27BBBBB1111B1Z5',
        companyGstin: '27AAPFU0939F1ZV',
        interState: false,
        invoiceDate: toDbDate(reportDay),
        dueDate: toDbDate(reportDay),
        subtotalPaise: 100_000,
        gstRatePercent: 18,
        cgstPaise: half,
        sgstPaise: half,
        igstPaise: 0,
        totalPaise: 100_000 + 2 * half,
        status: 'ISSUED',
        createdById: boss.id,
      },
    });
    await prisma.user.update({
      where: { id: recruiter.id },
      data: { salaryPaise: 3_000_000, paymentFrequency: 'MONTHLY' },
    });
    clientIds.push(client.id);
    requirementIds.push(requirement.id);
    vendorIds.push(vendor.id);
    candidateIds.push(candidate.id);
    invoiceIds.push(invoice.id);
    const people = { boss, manager, accounts, tl, recruiter };
    for (const user of Object.values(people)) {
      cookies.set(user.id, await sessionFor(user));
    }
    return { ...people, client, requirement, vendor, candidate, invoice };
  }

  let a: Awaited<ReturnType<typeof agencyWith>>;
  let b: Awaited<ReturnType<typeof agencyWith>>;
  let payslipA = '';
  let payslipB = '';

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    // Both agencies are the file's own: a payroll run pays everyone salaried in the caller's agency, so a run in
    // the bootstrap agency would pay other files' people (T-1670).
    const own = await prisma.agency.create({
      data: { name: 'Two Agency Own' },
    });
    ownAgencyId = own.id;
    const agency = await prisma.agency.create({
      data: { name: 'Two Agency Other' },
    });
    otherAgencyId = agency.id;
    a = await agencyWith(ownAgencyId, 'Alpha');
    b = await agencyWith(otherAgencyId, 'Beta');
    for (const side of [a, b]) {
      const ran = await send('post', side.accounts, '/payslips/run', {
        month: '2026-01',
      });
      expect(ran.status, JSON.stringify(ran.body)).toBe(200);
      const row = await prisma.payslip.findFirstOrThrow({
        where: { userId: side.recruiter.id },
        select: { id: true },
      });
      if (side === a) payslipA = row.id;
      else payslipB = row.id;
      // One employer PF line, so the statutory return holds this agency's person.
      const pf = await prisma.employerContributionComponent.create({
        data: {
          name: `PF ${run} ${side.boss.id.slice(0, 8)}`,
          kind: 'PERCENT_OF_GROSS',
          value: 100,
          category: 'EMPLOYER_PF',
          agencyId: side.boss.agencyId,
          createdById: side.boss.id,
        },
        select: { id: true, name: true },
      });
      componentIds.push(pf.id);
      await prisma.payslipEmployerContribution.create({
        data: {
          payslipId: row.id,
          componentId: pf.id,
          name: pf.name,
          kind: 'PERCENT_OF_GROSS',
          value: 100,
          amountPaise: 1_000,
          sortOrder: 0,
        },
      });
      await prisma.payslip.update({
        where: { id: row.id },
        data: { employerContributionsPaise: 1_000 },
      });
    }
  });

  afterAll(async () => {
    await prisma.dataExportEvent.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.payslipEmployerContribution.deleteMany({
      where: {
        payslip: {
          OR: [{ userId: { in: userIds } }, { generatedById: { in: userIds } }],
        },
      },
    });
    await prisma.payslip.deleteMany({
      where: {
        OR: [{ userId: { in: userIds } }, { generatedById: { in: userIds } }],
      },
    });
    await prisma.employerContributionComponentChange.deleteMany({
      where: { componentId: { in: componentIds } },
    });
    await prisma.employerContributionComponent.deleteMany({
      where: { id: { in: componentIds } },
    });
    await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
    await prisma.requirement.deleteMany({
      where: { id: { in: requirementIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userChange.deleteMany({ where: { userId: { in: userIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    const agencyIds = [ownAgencyId, otherAgencyId];
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    await app.close();
  });

  const seen = (body: unknown) => JSON.stringify(body);
  const q = encodeURIComponent(run);

  it('clients: list and detail stay in the agency, a write is a 404', async () => {
    const mine = await get(b.boss, `/clients?q=${q}&pageSize=100`).expect(200);
    expect(seen(mine.body)).toContain(b.client.id);
    expect(seen(mine.body)).not.toContain(a.client.id);
    await get(b.boss, `/clients/${b.client.id}`).expect(200);
    await get(b.boss, `/clients/${a.client.id}`).expect(404);
    await get(b.boss, `/clients/${a.client.id}/changes`).expect(404);
    await send('patch', b.boss, `/clients/${a.client.id}`, {
      name: 'Deepa Changed',
    }).expect(404);
    await send('post', b.boss, `/clients/${a.client.id}/archive`, {}).expect(
      404,
    );
    const row = await prisma.client.findUniqueOrThrow({
      where: { id: a.client.id },
    });
    expect(row.archivedAt).toBeNull();
  });

  it('vendors: list and detail stay in the agency, a write is a 404', async () => {
    const mine = await get(b.boss, `/vendors?q=${q}&pageSize=100`).expect(200);
    expect(seen(mine.body)).toContain(b.vendor.id);
    expect(seen(mine.body)).not.toContain(a.vendor.id);
    await get(b.boss, `/vendors/${b.vendor.id}`).expect(200);
    await get(b.boss, `/vendors/${a.vendor.id}`).expect(404);
    await get(b.boss, `/vendors/${a.vendor.id}/documents`).expect(404);
    await send('post', b.boss, `/vendors/${a.vendor.id}/suspend`, {
      reason: 'Test',
    }).expect(404);
    const row = await prisma.vendor.findUniqueOrThrow({
      where: { id: a.vendor.id },
    });
    expect(row.archivedAt).toBeNull();
  });

  it('candidates: list and detail stay in the agency, a write is a 404', async () => {
    const mine = await get(b.boss, `/candidates?q=${q}&pageSize=100`).expect(
      200,
    );
    expect(seen(mine.body)).toContain(b.candidate.id);
    expect(seen(mine.body)).not.toContain(a.candidate.id);
    await get(b.boss, `/candidates/${b.candidate.id}`).expect(200);
    await get(b.boss, `/candidates/${a.candidate.id}`).expect(404);
    await send('patch', b.boss, `/candidates/${a.candidate.id}`, {
      name: 'Deepa Changed',
    }).expect(404);
    const row = await prisma.candidate.findUniqueOrThrow({
      where: { id: a.candidate.id },
    });
    expect(row.name).toBe(`Alpha Deepa ${run}`);
  });

  it('requirements: list and detail stay in the agency, a write is a 404', async () => {
    const mine = await get(b.boss, `/requirements?q=${q}&pageSize=100`).expect(
      200,
    );
    expect(seen(mine.body)).toContain(b.requirement.id);
    expect(seen(mine.body)).not.toContain(a.requirement.id);
    await get(b.boss, `/requirements/${b.requirement.id}`).expect(200);
    await get(b.boss, `/requirements/${a.requirement.id}`).expect(404);
    await get(b.boss, `/requirements/${a.requirement.id}/pipeline`).expect(404);
    await send('patch', b.boss, `/requirements/${a.requirement.id}`, {
      title: 'Changed',
    }).expect(404);
    const row = await prisma.requirement.findUniqueOrThrow({
      where: { id: a.requirement.id },
    });
    expect(row.title).toBe(`Alpha role ${run}`);
  });

  it('invoices: list, detail, PDF, books export and a void stay in the agency', async () => {
    const mine = await get(b.accounts, `/invoices?q=${q}&pageSize=100`).expect(
      200,
    );
    expect(seen(mine.body)).toContain(b.invoice.id);
    expect(seen(mine.body)).not.toContain(a.invoice.id);
    await get(b.accounts, `/invoices/${b.invoice.id}`).expect(200);
    await get(b.accounts, `/invoices/${a.invoice.id}`).expect(404);
    await get(b.accounts, `/invoices/${a.invoice.id}/pdf`).expect(404);
    await send('post', b.accounts, `/invoices/${a.invoice.id}/void`, {
      reason: 'Test',
    }).expect(404);
    const row = await prisma.invoice.findUniqueOrThrow({
      where: { id: a.invoice.id },
    });
    expect(row.status).toBe('ISSUED');
    const books = await get(
      b.accounts,
      '/invoices/accounting-export?kind=SALES&target=TALLY&from=2009-06-01&to=2009-06-30',
    ).expect(200);
    expect(books.text).toContain(b.invoice.number);
    expect(books.text).not.toContain(a.invoice.number);
  });

  it('payroll: list, detail, PDF, statutory export and a void stay in the agency', async () => {
    const mine = await get(
      b.accounts,
      '/payslips?month=2026-01&pageSize=100',
    ).expect(200);
    expect(seen(mine.body)).toContain(payslipB);
    expect(seen(mine.body)).not.toContain(payslipA);
    await get(b.accounts, `/payslips/${payslipB}`).expect(200);
    await get(b.accounts, `/payslips/${payslipA}`).expect(404);
    await get(b.accounts, `/payslips/${payslipA}/pdf`).expect(404);
    await send('post', b.accounts, `/payslips/${payslipA}/void`, {
      reason: 'Test',
    }).expect(404);
    const row = await prisma.payslip.findUniqueOrThrow({
      where: { id: payslipA },
    });
    expect(row.archivedAt).toBeNull();
    const statutory = await get(
      b.accounts,
      '/payslips/cost-report/statutory-export?month=2026-01',
    ).expect(200);
    expect(statutory.text).toContain(b.recruiter.email);
    expect(statutory.text).not.toContain(a.recruiter.email);
  });

  it('reports: a report, its CSV and the builder hold only the agency own rows', async () => {
    const list = await get(b.boss, '/reports/CLIENT?pageSize=100').expect(200);
    expect(seen(list.body)).toContain(b.client.name);
    expect(seen(list.body)).not.toContain(a.client.name);
    const billing = await get(
      b.boss,
      '/reports/CLIENT_BILLING?from=2009-06-01&to=2009-06-30&pageSize=100',
    ).expect(200);
    expect(seen(billing.body)).toContain(b.client.name);
    expect(seen(billing.body)).not.toContain(a.client.name);
    const csv = await get(
      b.boss,
      '/reports/CLIENT_BILLING/export?from=2009-06-01&to=2009-06-30',
    ).expect(200);
    expect(csv.text).toContain(b.client.name);
    expect(csv.text).not.toContain(a.client.name);
    const builder = await get(
      b.boss,
      '/report-builder/CANDIDATES?columns=name&columns=code&pageSize=100',
    ).expect(200);
    expect(seen(builder.body)).toContain(b.candidate.name);
    expect(seen(builder.body)).not.toContain(a.candidate.name);
    const builderInvoices = await get(
      b.boss,
      '/report-builder/INVOICES?from=2009-06-01&to=2009-06-30&columns=number&columns=client&pageSize=100',
    ).expect(200);
    expect(seen(builderInvoices.body)).toContain(b.invoice.number);
    expect(seen(builderInvoices.body)).not.toContain(a.invoice.number);
  });

  it('exports: the Owner bulk export and its history hold only the agency own rows', async () => {
    const own = await get(b.boss, '/data-recovery/exports/CANDIDATES').expect(
      200,
    );
    expect(own.text).toContain(b.candidate.name);
    expect(own.text).not.toContain(a.candidate.name);
    const invoices = await get(
      b.boss,
      '/data-recovery/exports/INVOICES',
    ).expect(200);
    expect(invoices.text).toContain(b.invoice.number);
    expect(invoices.text).not.toContain(a.invoice.number);
    const history = await get(
      b.boss,
      '/data-recovery/exports?pageSize=100',
    ).expect(200);
    // History rows carry the dataset, not the person: the two exports above are agency B's.
    const history_ = history.body as {
      items: { dataset: string }[];
      total: number;
    };
    expect(history_.items.map((i) => i.dataset).sort()).toEqual([
      'CANDIDATES',
      'INVOICES',
    ]);
    expect(history_.total).toBe(2);
    expect(seen(history.body)).not.toContain(a.boss.id);
  });

  it('announcements: another agency Owner archive is a 404, the own Owner may', async () => {
    const post = await prisma.announcement.create({
      data: {
        title: `Notice ${run}`,
        body: 'Deepa',
        createdById: a.manager.id,
      },
      select: { id: true },
    });
    try {
      await send(
        'post',
        b.boss,
        `/announcements/${post.id}/archive`,
        {},
      ).expect(404);
      const kept = await prisma.announcement.findUniqueOrThrow({
        where: { id: post.id },
        select: { archivedAt: true },
      });
      expect(kept.archivedAt).toBeNull();
      await send(
        'post',
        a.boss,
        `/announcements/${post.id}/archive`,
        {},
      ).expect(200);
    } finally {
      await prisma.announcement.deleteMany({ where: { id: post.id } });
    }
  });
});
