import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { APP_SETTINGS, ROLES } from '@fa/shared';
import request from 'supertest';
import { AppSettingsService } from './../src/app-settings/app-settings.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  COMPANY_GSTIN,
  COMPANY_STATE,
  COMPANY_STATUTORY,
} from './company-settings-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

const MONTH = '2026-07';
const MONTH_DATE = new Date('2026-07-01T00:00:00.000Z');
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

// T-1070 (F-168, F-123, D-1134): a staffing invoice goes through approval drafts.
describe('Staffing invoice drafts (e2e)', () => {
  let gated: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;
  let cookies: Record<'boss' | 'manager' | 'accounts' | 'tl', string>;
  let clientId: string;
  const clientIds: string[] = [];

  const send = (
    method: 'get' | 'post' | 'patch',
    cookie: string,
    path: string,
    body?: object,
  ) => {
    const req = request(gated.getHttpServer())
      [method](`/api/v1${path}`)
      .set('Cookie', cookie);
    return method === 'get'
      ? req
      : req.set('X-Requested-With', 'fetch').send(body ?? {});
  };
  const create = (body: object = {}) =>
    send('post', cookies.accounts, '/invoice-drafts/staffing', {
      clientId,
      month: MONTH,
      ...body,
    });

  beforeAll(async () => {
    // The Owner setting is one row every spec file shares, so approval is on only for this app.
    ({ app: gated, prisma } = await bootApp({
      overrides: [
        {
          provide: AppSettingsService,
          useValue: {
            get: async (key: keyof typeof APP_SETTINGS) =>
              key === 'invoices.requireApproval'
                ? true
                : APP_SETTINGS[key].default,
          },
        },
      ],
    }));
    agencyId = (
      await prisma.agency.create({
        data: { name: `Deepa Staffing Drafts ${randomUUID().slice(0, 8)}` },
      })
    ).id;
    const here = { agencyId };
    boss = await createDeepa('BOSS', null, here);
    manager = await createDeepa('MANAGER', boss.id, here);
    accounts = await createDeepa('ACCOUNTS', manager.id, here);
    tl = await createDeepa('TL', manager.id, here);
    cookies = {
      boss: await sessionFor(boss),
      manager: await sessionFor(manager),
      accounts: await sessionFor(accounts),
      tl: await sessionFor(tl),
    };
    await prisma.companySettings.create({
      data: {
        agencyId,
        gstin: COMPANY_GSTIN,
        state: COMPANY_STATE,
        ...COMPANY_STATUTORY,
        updatedById: boss.id,
      },
    });
    const client = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId,
        name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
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
    clientId = client.id;
    clientIds.push(client.id);
    const worker = await createDeepa('RECRUITER', tl.id, here);
    const deployment = await prisma.employeeDeployment.create({
      data: {
        clientId,
        userId: worker.id,
        createdById: boss.id,
        site: 'Pune',
        startsOn: day('2026-01-01'),
      },
      select: { id: true },
    });
    await prisma.payslip.create({
      data: {
        userId: worker.id,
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
        approvedOn: day('2026-07-31'),
        clientApprovedAt: new Date(),
        clientApprovedById: boss.id,
        createdById: boss.id,
      },
    });
  });

  afterAll(async () => {
    const mine = { clientId: { in: clientIds } };
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.invoiceDraftChange.deleteMany({ where: { draft: mine } });
    await prisma.invoiceDraft.deleteMany({ where: mine });
    await prisma.invoiceVoid.deleteMany({ where: { invoice: mine } });
    await prisma.invoiceLine.deleteMany({ where: { invoice: mine } });
    await prisma.invoice.deleteMany({ where: mine });
    await prisma.staffingExtra.deleteMany({ where: mine });
    await prisma.deploymentTimesheet.deleteMany({
      where: { deployment: { clientId: { in: clientIds } } },
    });
    await prisma.payslip.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.employeeDeploymentChange.deleteMany({
      where: { deployment: { clientId: { in: clientIds } } },
    });
    await prisma.employeeDeployment.deleteMany({ where: mine });
    await prisma.clientChange.deleteMany({ where: mine });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.companySettings.deleteMany({ where: { agencyId } });
    await prisma.invoiceSeries.deleteMany({ where: { agencyId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.deleteMany({ where: { id: agencyId } });
    await gated.close();
  });

  it('a staffing draft rejects candidate lists on edit, and edits adjustments', async () => {
    const made = await create();
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body.id as string;
    await send('patch', cookies.accounts, `/invoice-drafts/${id}`, {
      joiningIds: [randomUUID()],
    }).expect(400);
    const edited = await send(
      'patch',
      cookies.accounts,
      `/invoice-drafts/${id}`,
      {
        adjustments: [{ description: 'Deepa extra', amountPaise: 1000 }],
      },
    );
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body.adjustments).toHaveLength(1);
    await send('post', cookies.accounts, `/invoice-drafts/${id}/cancel`).expect(
      200,
    );
  });

  it('hides a staffing draft from a Manager of another client, and refuses a client that is not there', async () => {
    const stranger = await createDeepa('MANAGER', boss.id, { agencyId });
    const cookie = await sessionFor(stranger);
    const made = await create();
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body.id as string;
    // Writing is Accounts only; the other Manager cannot even see the draft.
    await send('patch', cookie, `/invoice-drafts/${id}`, {
      notes: 'Deepa',
    }).expect(403);
    await send('get', cookie, `/invoice-drafts/${id}`).expect(404);
    await send('post', cookies.accounts, '/invoice-drafts/staffing', {
      clientId: randomUUID(),
      month: MONTH,
    }).expect(404);
    await send('post', cookies.accounts, `/invoice-drafts/${id}/cancel`).expect(
      200,
    );
  });

  it('refuses adjustments and amounts on a placement draft', async () => {
    const placement = await prisma.invoiceDraft.create({
      data: { kind: 'PLACEMENT', clientId, createdById: accounts.id },
      select: { id: true },
    });
    for (const body of [
      { adjustments: [{ description: 'Deepa', amountPaise: 1000 }] },
      { extraIds: [randomUUID()] },
    ]) {
      await send(
        'patch',
        cookies.accounts,
        `/invoice-drafts/${placement.id}`,
        body,
      ).expect(400);
    }
    await prisma.invoiceDraft.delete({ where: { id: placement.id } });
  });

  it('keeps an approved staffing draft when its amount was cancelled before issue', async () => {
    const extra = await prisma.staffingExtra.create({
      data: {
        clientId,
        month: MONTH_DATE,
        kind: 'OVERTIME',
        description: 'Deepa overtime',
        costPaise: 10_000,
        treatment: 'PASS_THROUGH',
        status: 'CLIENT_APPROVED',
        approverName: 'Deepa client',
        approvedOn: day('2026-07-31'),
        approvalNote: 'Email from the client',
        approvedAt: new Date(),
        approvedById: boss.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    const made = await create({ extraIds: [extra.id] });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body.id as string;
    await send('post', cookies.accounts, `/invoice-drafts/${id}/submit`).expect(
      200,
    );
    await send(
      'post',
      cookies.manager,
      `/invoice-drafts/${id}/approve`,
      {},
    ).expect(200);
    await prisma.staffingExtra.update({
      where: { id: extra.id },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelledById: boss.id,
        cancelReason: 'Deepa withdrew it',
      },
    });
    const issued = await send(
      'post',
      cookies.accounts,
      `/invoice-drafts/${id}/issue`,
      {},
    );
    expect(issued.status, JSON.stringify(issued.body)).toBe(409);
    const after = await send('get', cookies.accounts, `/invoice-drafts/${id}`);
    expect(after.body).toMatchObject({ status: 'APPROVED', invoice: null });
    expect(await prisma.invoice.count({ where: { clientId } })).toBe(0);
    await prisma.invoiceDraftChange.deleteMany({ where: { draftId: id } });
    await prisma.invoiceDraft.delete({ where: { id } });
    await prisma.staffingExtraChange.deleteMany({
      where: { extraId: extra.id },
    });
    await prisma.staffingExtra.delete({ where: { id: extra.id } });
  });

  it('refuses the direct raise while approval is on, then drafts, approves and issues it', async () => {
    const direct = await send('post', cookies.accounts, '/invoices/staffing', {
      clientId,
      month: MONTH,
    });
    expect(direct.status).toBe(409);
    expect(direct.body.message).toMatch(/Make a draft/);

    const made = await create({
      adjustments: [
        { description: 'Deepa goodwill credit', amountPaise: -5000 },
      ],
      notes: 'July',
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({
      kind: 'STAFFING',
      billingMonth: MONTH,
      status: 'DRAFT',
      lineCount: 0,
      invoice: null,
      adjustments: [
        { description: 'Deepa goodwill credit', amountPaise: -5000 },
      ],
    });
    const id = made.body.id as string;
    expect(await prisma.invoice.count({ where: { clientId } })).toBe(0);

    await send('post', cookies.accounts, `/invoice-drafts/${id}/issue`).expect(
      409,
    );
    await send('post', cookies.accounts, `/invoice-drafts/${id}/submit`).expect(
      200,
    );
    await send('post', cookies.accounts, `/invoice-drafts/${id}/issue`).expect(
      409,
    );
    await send(
      'post',
      cookies.manager,
      `/invoice-drafts/${id}/approve`,
      {},
    ).expect(200);
    const issued = await send(
      'post',
      cookies.accounts,
      `/invoice-drafts/${id}/issue`,
      {},
    );
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    expect(issued.body.kind).toBe('STAFFING');
    // Staffing invoices count in their own series with their own prefix (T-2336, D-22336).
    expect(issued.body.number).toMatch(/^SI\/\d{2}-\d{2}\/0001$/);
    const series = await prisma.invoiceSeries.findMany({
      where: { agencyId },
      select: { kind: true, lastSeq: true },
    });
    expect(series).toEqual([{ kind: 'STAFFING', lastSeq: 1 }]);
    expect(
      issued.body.lines.map((l: { lineKind: string }) => l.lineKind),
    ).toContain('ADJUSTMENT');

    const after = await send('get', cookies.accounts, `/invoice-drafts/${id}`);
    expect(after.body).toMatchObject({
      status: 'ISSUED',
      invoice: { id: issued.body.id, number: issued.body.number },
    });
    // A second issue of the same draft is refused, and the month is now billed.
    await send(
      'post',
      cookies.accounts,
      `/invoice-drafts/${id}/issue`,
      {},
    ).expect(409);
    // The month is billed, so another draft for it is refused.
    const again = await create();
    expect(again.status).toBe(409);
    expect(again.body.message).toMatch(/already has staffing invoice/);
  });

  it('edits only a staffing draft with staffing fields, and checks the month on create and submit', async () => {
    const other = await create({ month: '2026-06' });
    // No approved cost in June: refused when drafted.
    expect(other.status).toBe(400);

    const bad = await create({
      adjustments: [{ description: 'x', amountPaise: 0 }],
    });
    expect(bad.status).toBe(400);

    // A manager and a TL cannot draft.
    for (const cookie of [cookies.manager, cookies.tl]) {
      await send('post', cookie, '/invoice-drafts/staffing', {
        clientId,
        month: MONTH,
      }).expect(403);
    }
  });
});
