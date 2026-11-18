import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  ensureCompanySettings,
  restoreCompanySettings,
} from './company-settings-fixture.js';
import { invoiceNumbering } from './invoice-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

const MONTH = '2026-08';
const MONTH_DATE = new Date('2026-08-01T00:00:00.000Z');
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

// T-1913 (contract pricing on the agreement, split by service type), T-1914 (commercial change log, unapproved client
// refused at billing and activation), Excel NEW-080, NEW-082, FLOW-004.
describe('Client contract terms and approval gate (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;
  const cookies = {} as Record<'boss' | 'manager' | 'accounts' | 'tl', string>;
  const clientIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const send = (
    method: 'post' | 'patch' | 'put',
    cookie: string,
    path: string,
    body: object,
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'e2e')
      .send(body);
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);

  const makeClient = async (
    approvalStatus: 'APPROVED' | 'PENDING' = 'APPROVED',
  ) => {
    const client = await prisma.client.create({
      data: {
        approvalStatus,
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Contracts ${randomUUID().slice(0, 8)}`,
        serviceType: 'PAYROLL_STAFFING',
        gstin: '27BBBBB1111B1Z5',
        address: '7 Sample Lane, Pune, Maharashtra 411002',
        commercialModel: 'PER_HEAD',
        feePaise: 200_000,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    return client;
  };

  /** One approved deployed person with a payslip, so a staffing month can be billed. */
  async function person(clientId: string) {
    const user = await createDeepa('RECRUITER', tl.id);
    const deployment = await prisma.employeeDeployment.create({
      data: {
        clientId,
        userId: user.id,
        createdById: boss.id,
        site: 'Pune',
        startsOn: day('2026-01-01'),
      },
      select: { id: true },
    });
    await prisma.payslip.create({
      data: {
        userId: user.id,
        generatedById: boss.id,
        month: MONTH_DATE,
        grossPaise: 1_000_000,
        earningsPaise: 100_000,
        unpaidLeavePaise: 50_000,
        employerContributionsPaise: 120_000,
      },
    });
    await prisma.deploymentTimesheet.create({
      data: {
        deploymentId: deployment.id,
        month: MONTH_DATE,
        status: 'CLIENT_APPROVED',
        verifiedAt: new Date(),
        verifiedById: boss.id,
        approverName: 'Deepa client',
        approvedOn: day('2026-08-31'),
        clientApprovedAt: new Date(),
        clientApprovedById: boss.id,
        createdById: boss.id,
      },
    });
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    await ensureCompanySettings(prisma);
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    tl = await createDeepa('TL', manager.id);
    cookies.boss = await sessionFor(boss);
    cookies.manager = await sessionFor(manager);
    cookies.accounts = await sessionFor(accounts);
    cookies.tl = await sessionFor(tl);
  });

  afterAll(async () => {
    await restoreCompanySettings(prisma);
    const mine = { clientId: { in: clientIds } };
    await prisma.invoiceVoid.deleteMany({ where: { invoice: mine } });
    await prisma.invoiceLine.deleteMany({ where: { invoice: mine } });
    await prisma.invoice.deleteMany({ where: mine });
    await prisma.deploymentTimesheet.deleteMany({
      where: { deployment: { clientId: { in: clientIds } } },
    });
    await prisma.payslip.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.employeeDeploymentChange.deleteMany({
      where: { deployment: { clientId: { in: clientIds } } },
    });
    await prisma.employeeDeployment.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.clientAgreement.deleteMany({ where: mine });
    await prisma.clientCommercialSnapshot.deleteMany({ where: mine });
    await prisma.clientChange.deleteMany({ where: mine });
    await prisma.clientApprovalChange.deleteMany({ where: mine });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  const agreements = (clientId: string, rest = '') =>
    `/clients/${clientId}/agreements${rest}`;
  const agreement = (body: object) => ({
    kind: 'MSA',
    title: 'Deepa master agreement',
    effectiveOn: '2026-04-01',
    ...body,
  });

  it('holds different fee terms on two agreements of one client (T-1913)', async () => {
    const client = await makeClient();
    const recruitment = await send(
      'post',
      cookies.boss,
      agreements(client.id),
      agreement({
        title: 'Recruitment contract',
        serviceType: 'RECRUITMENT',
        commercialModel: 'PERCENT_OF_CTC',
        feeBasisPoints: 833,
        minFeePaise: 100_000,
      }),
    );
    expect(recruitment.status, JSON.stringify(recruitment.body)).toBe(201);
    const staffing = await send(
      'post',
      cookies.manager,
      agreements(client.id),
      agreement({
        kind: 'ADDENDUM',
        title: 'Payroll staffing contract',
        serviceType: 'PAYROLL_STAFFING',
        commercialModel: 'PER_HEAD',
        feePaise: 350_000,
      }),
    );
    expect(staffing.status, JSON.stringify(staffing.body)).toBe(201);

    for (const who of ['boss', 'manager', 'accounts'] as const) {
      const list = await get(cookies[who], agreements(client.id));
      expect(list.status, who).toBe(200);
      const byTitle = Object.fromEntries(
        list.body.items.map((a: { title: string }) => [a.title, a]),
      );
      expect(byTitle['Recruitment contract'], who).toMatchObject({
        serviceType: 'RECRUITMENT',
        commercialModel: 'PERCENT_OF_CTC',
        feeBasisPoints: 833,
        minFeePaise: 100_000,
        feePaise: null,
      });
      expect(byTitle['Payroll staffing contract'], who).toMatchObject({
        serviceType: 'PAYROLL_STAFFING',
        commercialModel: 'PER_HEAD',
        feePaise: 350_000,
      });
    }
    // The client's own terms are untouched.
    const row = await prisma.client.findUniqueOrThrow({
      where: { id: client.id },
      select: { commercialModel: true, feePaise: true },
    });
    expect(row).toEqual({ commercialModel: 'PER_HEAD', feePaise: 200_000 });

    // A TL reads the agreement but never the rates (D-1762).
    const tlList = await get(cookies.tl, agreements(client.id));
    expect(tlList.status).toBe(200);
    for (const a of tlList.body.items) {
      expect(a).toMatchObject({
        commercialModel: null,
        feePaise: null,
        feeBasisPoints: null,
        minFeePaise: null,
        feeBase: null,
      });
      expect(['RECRUITMENT', 'PAYROLL_STAFFING']).toContain(a.serviceType);
    }
  });

  it('an agreement created with fee terms sends an approved client back to pending with the diff (T-2052, D-2171)', async () => {
    const client = await makeClient();
    const made = await send(
      'post',
      cookies.boss,
      agreements(client.id),
      agreement({
        status: 'ACTIVE',
        serviceType: 'RECRUITMENT',
        commercialModel: 'FLAT',
        feePaise: 400_000,
      }),
    );
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const row = await prisma.client.findUniqueOrThrow({
      where: { id: client.id },
      select: { approvalStatus: true },
    });
    expect(row.approvalStatus).toBe('PENDING');
    const trail = await get(
      cookies.boss,
      `/clients/${client.id}/approval-changes`,
    );
    expect(trail.body.items[0]).toMatchObject({
      fromStatus: 'APPROVED',
      toStatus: 'PENDING',
    });
    expect(trail.body.items[0].changes).toEqual(
      expect.arrayContaining([
        { field: 'agreement.feePaise', fromValue: null, toValue: '400000' },
        { field: 'agreement.commercialModel', fromValue: null, toValue: 'FLAT' },
      ]),
    );
    // An agreement with no terms changes nothing commercial.
    const plain = await makeClient();
    await send('post', cookies.boss, agreements(plain.id), agreement({}));
    expect(
      (
        await prisma.client.findUniqueOrThrow({
          where: { id: plain.id },
          select: { approvalStatus: true },
        })
      ).approvalStatus,
    ).toBe('APPROVED');
  });

  it('activating a draft agreement that has fee terms is a commercial change (T-2052, D-2171)', async () => {
    const client = await makeClient('PENDING');
    const draft = await send(
      'post',
      cookies.boss,
      agreements(client.id),
      agreement({
        status: 'DRAFT',
        serviceType: 'RECRUITMENT',
        commercialModel: 'FLAT',
        feePaise: 400_000,
      }),
    );
    expect(draft.status, JSON.stringify(draft.body)).toBe(201);
    await prisma.client.update({
      where: { id: client.id },
      data: { approvalStatus: 'APPROVED' },
    });
    const activated = await send(
      'patch',
      cookies.manager,
      agreements(client.id, `/${draft.body.id}`),
      { status: 'ACTIVE' },
    );
    expect(activated.status, JSON.stringify(activated.body)).toBe(200);
    expect(
      (
        await prisma.client.findUniqueOrThrow({
          where: { id: client.id },
          select: { approvalStatus: true },
        })
      ).approvalStatus,
    ).toBe('PENDING');
    const trail = await get(
      cookies.boss,
      `/clients/${client.id}/approval-changes`,
    );
    expect(trail.body.items[0]).toMatchObject({
      fromStatus: 'APPROVED',
      toStatus: 'PENDING',
      changedBy: { id: manager.id },
    });
    expect(trail.body.items[0].changes).toEqual(
      expect.arrayContaining([
        { field: 'agreement.feePaise', fromValue: null, toValue: '400000' },
      ]),
    );
  });

  it('refuses fee terms that do not suit the service type, and logs an edit of them (T-1913, T-1914)', async () => {
    const client = await makeClient();
    const bad = async (body: object) =>
      (await send('post', cookies.boss, agreements(client.id), agreement(body)))
        .status;
    expect(
      await bad({
        serviceType: 'RECRUITMENT',
        commercialModel: 'PER_HEAD',
        feePaise: 1000,
      }),
    ).toBe(400);
    expect(await bad({ serviceType: 'BOTH' })).toBe(400);
    expect(await bad({ commercialModel: 'FLAT', feePaise: 1000 })).toBe(400);
    expect(
      await bad({
        serviceType: 'RECRUITMENT',
        commercialModel: 'SLAB',
      }),
    ).toBe(400);
    expect(await bad({ feePaise: 1000 })).toBe(400);

    const ok = await send(
      'post',
      cookies.boss,
      agreements(client.id),
      agreement({
        serviceType: 'RECRUITMENT',
        commercialModel: 'FLAT',
        feePaise: 400_000,
      }),
    );
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    // Only the fee changes; the model and service type stay and the whole is checked again.
    const edit = await send(
      'patch',
      cookies.manager,
      agreements(client.id, `/${ok.body.id}`),
      { feePaise: 450_000 },
    );
    expect(edit.status, JSON.stringify(edit.body)).toBe(200);
    expect(edit.body).toMatchObject({
      serviceType: 'RECRUITMENT',
      commercialModel: 'FLAT',
      feePaise: 450_000,
    });
    // Switching to a staffing model under a recruitment agreement is refused.
    expect(
      (
        await send(
          'patch',
          cookies.manager,
          agreements(client.id, `/${ok.body.id}`),
          { commercialModel: 'PER_HEAD' },
        )
      ).status,
    ).toBe(400);
    const log = await get(
      cookies.manager,
      `/clients/${client.id}/commercial-edits`,
    );
    expect(log.status).toBe(200);
    expect(log.body.items[0]).toMatchObject({
      field: 'agreement.feePaise',
      fromValue: '400000',
      toValue: '450000',
      changedBy: { id: manager.id },
    });
  });

  it('writes a before and after row for each changed commercial field, for Owner, Manager and Accounts only (T-1914)', async () => {
    const client = await makeClient();
    const patch = await send(
      'patch',
      cookies.manager,
      `/clients/${client.id}`,
      {
        creditDays: 45,
        billingDays: 10,
        feeChangeReason: 'Deepa renegotiated',
      },
    );
    expect(patch.status, JSON.stringify(patch.body)).toBe(200);
    // an edit that changes nothing writes nothing
    expect(
      (
        await send('patch', cookies.manager, `/clients/${client.id}`, {
          creditDays: 45,
        })
      ).status,
    ).toBe(200);
    const terms = await send(
      'put',
      cookies.boss,
      `/clients/${client.id}/commercial-terms`,
      { model: 'PER_HEAD', feePaise: 250_000 },
    );
    expect(terms.status, JSON.stringify(terms.body)).toBe(200);

    const log = await get(
      cookies.accounts,
      `/clients/${client.id}/commercial-edits`,
    );
    expect(log.status).toBe(200);
    const rows = log.body.items.map(
      (r: {
        field: string;
        fromValue: string | null;
        toValue: string | null;
        reason: string | null;
      }) => [r.field, r.fromValue, r.toValue, r.reason],
    );
    expect(rows).toEqual(
      expect.arrayContaining([
        ['creditDays', null, '45', 'Deepa renegotiated'],
        ['billingDays', null, '10', 'Deepa renegotiated'],
        ['feePaise', '200000', '250000', null],
      ]),
    );
    expect(log.body.total).toBe(3);
    expect(
      (await get(cookies.tl, `/clients/${client.id}/commercial-edits`)).status,
    ).toBe(403);
    expect(
      (await get(cookies.boss, `/clients/${client.id}/commercial-edits`))
        .status,
    ).toBe(200);
  });

  it('refuses to bill an unapproved client and to set it active, then bills once approved (T-1914)', async () => {
    const client = await makeClient('PENDING');
    await person(client.id);
    const body = { clientId: client.id, month: MONTH };
    const refused = await send(
      'post',
      cookies.accounts,
      '/invoices/staffing',
      body,
    );
    expect(refused.status, JSON.stringify(refused.body)).toBe(409);
    expect(JSON.stringify(refused.body)).toMatch(/not approved/i);
    expect(await prisma.invoice.count({ where: { clientId: client.id } })).toBe(
      0,
    );

    // On hold, then back to active: refused while pending.
    await prisma.client.update({
      where: { id: client.id },
      data: { status: 'ON_HOLD' },
    });
    const active = await send(
      'patch',
      cookies.manager,
      `/clients/${client.id}`,
      {
        status: 'ACTIVE',
      },
    );
    expect(active.status).toBe(409);
    expect(JSON.stringify(active.body)).toMatch(/not approved/i);

    const approved = await send(
      'post',
      cookies.manager,
      `/clients/${client.id}/approval`,
      { decision: 'APPROVED' },
    );
    expect(approved.status).toBe(200);
    const raised = await send(
      'post',
      cookies.accounts,
      '/invoices/staffing',
      body,
    );
    expect(raised.status, JSON.stringify(raised.body)).toBe(201);
    expect(
      (
        await send('patch', cookies.manager, `/clients/${client.id}`, {
          status: 'ACTIVE',
        })
      ).status,
    ).toBe(200);
    await prisma.clientApprovalChange.deleteMany({
      where: { clientId: client.id },
    });
  });

  it('prices a staffing month from the agreement with the latest effective date, and a placement quote from the recruitment one (T-1920)', async () => {
    const client = await makeClient();
    await person(client.id);
    const preview = () =>
      send('post', cookies.accounts, '/invoices/staffing/preview', {
        clientId: client.id,
        month: MONTH,
      });
    // No agreement: the client's own PER_HEAD 2,00,000 per head prices one person.
    const before = await preview();
    expect(before.status, JSON.stringify(before.body)).toBe(200);
    expect(before.body.subtotalPaise).toBe(200_000);

    const make = (body: object) =>
      send('post', cookies.boss, agreements(client.id), agreement(body));
    const staffing = (title: string, effectiveOn: string, feePaise: number) =>
      make({
        title,
        status: 'ACTIVE',
        effectiveOn,
        serviceType: 'PAYROLL_STAFFING',
        commercialModel: 'PER_HEAD',
        feePaise,
      });
    // A draft never prices; an agreement ending before the month never prices.
    expect(
      (
        await make({
          title: 'Draft',
          effectiveOn: '2026-07-01',
          serviceType: 'PAYROLL_STAFFING',
          commercialModel: 'PER_HEAD',
          feePaise: 999_000,
        })
      ).status,
    ).toBe(201);
    expect((await staffing('Old', '2026-02-01', 300_000)).status).toBe(201);
    const first = await preview();
    expect(first.body.subtotalPaise).toBe(300_000);
    // Two cover August: the later effective date wins.
    expect((await staffing('Newer', '2026-06-01', 450_000)).status).toBe(201);
    const second = await preview();
    expect(second.body.subtotalPaise).toBe(450_000);
    // Archiving the winner hands the month back to the other one.
    const list = await get(cookies.boss, agreements(client.id));
    const newer = list.body.items.find(
      (a: { title: string }) => a.title === 'Newer',
    );
    expect(
      (
        await send(
          'post',
          cookies.boss,
          agreements(client.id, `/${newer.id}/archive`),
          {},
        )
      ).status,
    ).toBe(200);
    expect((await preview()).body.subtotalPaise).toBe(300_000);

    // A recruitment agreement prices the placement fee quote.
    expect(
      (
        await make({
          title: 'Recruit',
          status: 'ACTIVE',
          serviceType: 'RECRUITMENT',
          commercialModel: 'PERCENT_OF_CTC',
          feeBasisPoints: 1000,
        })
      ).status,
    ).toBe(201);
    const quote = await get(
      cookies.accounts,
      `/clients/${client.id}/commercial-terms/quote?ctcPaise=10000000`,
    );
    expect(quote.status, JSON.stringify(quote.body)).toBe(200);
    expect(quote.body.feePaise).toBe(1_000_000);
  });

  it('splits issued invoices by service type, recruitment and payroll staffing (T-1913)', async () => {
    const client = await makeClient();
    await person(client.id);
    const staffing = await send(
      'post',
      cookies.accounts,
      '/invoices/staffing',
      {
        clientId: client.id,
        month: MONTH,
      },
    );
    expect(staffing.status, JSON.stringify(staffing.body)).toBe(201);
    const today = indiaDay(new Date());
    // A placement invoice (recruitment) written straight to the database, past the counter.
    await prisma.invoice.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        ...invoiceNumbering(today),
        kind: 'PLACEMENT',
        clientId: client.id,
        clientName: 'Deepa Contracts',
        clientGstin: '27BBBBB1111B1Z5',
        companyGstin: '27AAPFU0939F1ZV',
        interState: false,
        invoiceDate: toDbDate(today),
        dueDate: toDbDate(today),
        subtotalPaise: 1_000_000,
        gstRatePercent: 18,
        cgstPaise: 90_000,
        sgstPaise: 90_000,
        igstPaise: 0,
        totalPaise: 1_180_000,
        createdById: boss.id,
      },
    });
    const report = await get(
      cookies.accounts,
      `/invoices/by-service-type?clientId=${client.id}`,
    );
    expect(report.status, JSON.stringify(report.body)).toBe(200);
    const by = Object.fromEntries(
      report.body.items.map((r: { serviceType: string }) => [r.serviceType, r]),
    );
    expect(by.RECRUITMENT).toMatchObject({
      invoiceCount: 1,
      subtotalPaise: 1_000_000,
      totalPaise: 1_180_000,
    });
    expect(by.PAYROLL_STAFFING).toMatchObject({
      invoiceCount: 1,
      subtotalPaise: staffing.body.subtotalPaise,
      totalPaise: staffing.body.totalPaise,
    });
    // A Manager reads their own clients only; a TL has no invoices.
    expect(
      (
        await get(
          cookies.manager,
          `/invoices/by-service-type?clientId=${client.id}`,
        )
      ).status,
    ).toBe(200);
    expect((await get(cookies.tl, '/invoices/by-service-type')).status).toBe(
      403,
    );
  });
});
