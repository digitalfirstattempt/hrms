import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import {
  BYTES_PER_MB,
  PLAN_LIMIT_REACHED,
  PLATFORM_AGENCY_ID,
  ROLES,
} from '@fa/shared';
import request from 'supertest';
import { vi } from 'vitest';
import {
  PlanLimitException,
  LimitsService,
} from './../src/limits/limits.service.js';
import { PlanLimitNoticesService } from './../src/notifications/plan-limit-notices.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  deleteAgencySubscriptions,
  testPlanSortOrder,
} from './helpers.js';

interface Usage {
  planCode: string;
  limits: {
    seats: number | null;
    branches: number | null;
    storageBytes: number | null;
    aiCalls: number | null;
    apiCalls: number | null;
  };
  usage: {
    seats: number;
    branches: number;
    storageBytes: number;
    aiCalls: number;
    apiCalls: number;
  };
}

interface Limit402 {
  statusCode: number;
  code: string;
  kind: string;
  limit: number;
  message: string;
}

/** Feature and usage limits (T-824, F-091, D-730 to D-734). */
describe('Plan limits (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let limits: LimitsService;
  const agencyIds: string[] = [];
  const planIds: string[] = [];
  const cookies = new Map<string, string>();
  let sortOrder = testPlanSortOrder();

  const http = () => request(app.getHttpServer());
  const get = (user: TestUser, path: string) =>
    http()
      .get(`/api/v1${path}`)
      .set('Cookie', cookies.get(user.id) ?? '');
  const send = (
    method: 'post' | 'patch',
    user: TestUser,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookies.get(user.id) ?? '')
      .set('X-Requested-With', 'fetch')
      .send(body);

  /** An agency on its own plan with the caps given (null = no cap). */
  async function agencyOn(caps: {
    maxSeats?: number | null;
    maxBranches?: number | null;
    maxStorageMb?: number | null;
    maxAiCalls?: number | null;
  }) {
    sortOrder += 1;
    const plan = await prisma.subscriptionPlan.create({
      data: {
        code: `T824_${randomUUID().slice(0, 8)}`,
        name: 'Deepa test plan',
        description: 'Test plan',
        monthlyPaise: 0,
        yearlyPaise: 0,
        sortOrder,
        active: false,
        maxSeats: caps.maxSeats ?? null,
        maxBranches: caps.maxBranches ?? null,
        maxStorageMb: caps.maxStorageMb ?? null,
        maxAiCalls: caps.maxAiCalls ?? null,
      },
    });
    planIds.push(plan.id);
    const agency = await prisma.agency.create({
      data: { name: 'Limits Agency' },
    });
    agencyIds.push(agency.id);
    const now = new Date();
    await prisma.agencySubscription.create({
      data: {
        agencyId: agency.id,
        planId: plan.id,
        interval: 'MONTHLY',
        status: 'ACTIVE',
        pricePaise: 0,
        currentPeriodStart: now,
        currentPeriodEnd: new Date(now.getTime() + 30 * 86_400_000),
      },
    });
    const boss = await createDeepa('BOSS', null, { agencyId: agency.id });
    cookies.set(boss.id, await sessionFor(boss));
    return { agency, boss, plan };
  }

  const newPerson = (boss: TestUser, reportsToId: string) =>
    send('post', boss, '/employees', {
      name: 'Deepa',
      email: `deepa+${randomUUID()}@example.test`,
      password: 'correct-horse-battery',
      role: 'RECRUITER',
      employeeType: 'FULL_TIME',
      paymentFrequency: 'MONTHLY',
      reportsToId,
    });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    limits = app.get(LimitsService);
  });

  afterAll(async () => {
    const vendors = { vendor: { agencyId: { in: agencyIds } } };
    await prisma.vendorTicketEvidence.deleteMany({
      where: { ticket: vendors },
    });
    await prisma.vendorTicketChange.deleteMany({ where: { ticket: vendors } });
    await prisma.vendorTicket.deleteMany({ where: vendors });
    await prisma.vendorDocumentRequestEvent.deleteMany({ where: vendors });
    await prisma.vendorDocumentRequestFile.deleteMany({
      where: { request: vendors },
    });
    await prisma.vendorDocumentRequest.deleteMany({ where: vendors });
    await prisma.vendorUser.deleteMany({
      where: { vendor: { agencyId: { in: agencyIds } } },
    });
    const staff = { createdBy: { agencyId: { in: agencyIds } } };
    await prisma.clientOnboardingDocument.deleteMany({
      where: { submission: { invite: staff } },
    });
    await prisma.clientOnboardingContact.deleteMany({
      where: { submission: { invite: staff } },
    });
    await prisma.clientOnboardingEvent.deleteMany({
      where: { invite: staff },
    });
    await prisma.clientOnboardingSubmission.deleteMany({
      where: { invite: staff },
    });
    await prisma.clientOnboardingInvite.deleteMany({ where: staff });
    const clients = { client: { agencyId: { in: agencyIds } } };
    await prisma.clientAgreementVersion.deleteMany({
      where: { agreement: clients },
    });
    await prisma.clientAgreement.deleteMany({ where: clients });
    await prisma.clientGstCertificate.deleteMany({ where: clients });
    const sheets = { timesheet: { deployment: clients } };
    await prisma.deploymentTimesheetEvidence.deleteMany({ where: sheets });
    await prisma.deploymentTimesheetChange.deleteMany({ where: sheets });
    await prisma.deploymentTimesheetDay.deleteMany({ where: sheets });
    await prisma.deploymentTimesheet.deleteMany({
      where: { deployment: clients },
    });
    await prisma.employeeDeploymentChange.deleteMany({
      where: { deployment: clients },
    });
    await prisma.employeeDeployment.deleteMany({ where: clients });
    await prisma.clientChange.deleteMany({ where: clients });
    await prisma.client.deleteMany({ where: { agencyId: { in: agencyIds } } });
    await prisma.dataBackup.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.candidate.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.vendor.deleteMany({ where: { agencyId: { in: agencyIds } } });
    await prisma.employeeDocument.deleteMany({
      where: { employee: { agencyId: { in: agencyIds } } },
    });
    await prisma.recordScopeChange.deleteMany({
      where: { user: { agencyId: { in: agencyIds } } },
    });
    await prisma.userChange.deleteMany({
      where: { user: { agencyId: { in: agencyIds } } },
    });
    await prisma.agencyUsage.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.agencySubscription.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    await prisma.subscriptionPlan.deleteMany({
      where: { id: { in: planIds } },
    });
    await app.close();
  });

  it('the Owner reads usage against the plan; every other role is 403', async () => {
    const { boss, plan } = await agencyOn({ maxSeats: 5, maxStorageMb: 2 });
    const res = await get(boss, '/subscription/usage').expect(200);
    const body = res.body as Usage;
    expect(body.planCode).toBe(plan.code);
    expect(body.limits.seats).toBe(5);
    expect(body.limits.storageBytes).toBe(2 * BYTES_PER_MB);
    expect(body.limits.branches).toBeNull();
    expect(body.usage.seats).toBe(1);
    for (const role of ROLES.filter((r) => r !== 'BOSS')) {
      const person = await createDeepa(role, null, { agencyId: boss.agencyId });
      cookies.set(person.id, await sessionFor(person));
      await get(person, '/subscription/usage').expect(403);
    }
  });

  it('seats: creating a person past the plan is a 402, archiving frees the seat', async () => {
    const { boss } = await agencyOn({ maxSeats: 3 });
    const tl = await createDeepa('TL', boss.id, { agencyId: boss.agencyId });
    const first = await newPerson(boss, tl.id);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    userIds.push((first.body as { id: string }).id);
    const refused = await newPerson(boss, tl.id);
    expect(refused.status).toBe(402);
    const body = refused.body as Limit402;
    expect(body.code).toBe(PLAN_LIMIT_REACHED);
    expect(body.kind).toBe('SEATS');
    expect(body.limit).toBe(3);
    expect(body.message).toContain('3 seats');
    const usage = (await get(boss, '/subscription/usage')).body as Usage;
    expect(usage.usage.seats).toBe(3);

    await send(
      'post',
      boss,
      `/employees/${(first.body as { id: string }).id}/archive`,
    ).expect(200);
    const again = await newPerson(boss, tl.id);
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    userIds.push((again.body as { id: string }).id);
  });

  it.each(['EXPIRED', 'CANCELLED'] as const)(
    'a %s subscription keeps its plan caps in grace; past grace the guard refuses before limits (T-1573, D-849)',
    async (status) => {
      const { boss, agency } = await agencyOn({ maxSeats: 3 });
      const day = 86_400_000;
      const lapseAt = (daysAgo: number) => ({
        status,
        currentPeriodStart: new Date(Date.now() - (daysAgo + 30) * day),
        currentPeriodEnd: new Date(Date.now() - daysAgo * day),
      });
      await prisma.agencySubscription.update({
        where: { agencyId: agency.id },
        data: lapseAt(1),
      });
      expect(await limits.limitsOf(agency.id)).toMatchObject({ seats: 3 });
      const tl = await createDeepa('TL', boss.id, { agencyId: boss.agencyId });
      const first = await newPerson(boss, tl.id);
      expect(first.status, JSON.stringify(first.body)).toBe(201);
      userIds.push((first.body as { id: string }).id);
      const refused = await newPerson(boss, tl.id);
      expect(refused.status).toBe(402);
      expect((refused.body as Limit402).kind).toBe('SEATS');

      await prisma.agencySubscription.update({
        where: { agencyId: agency.id },
        data: lapseAt(15),
      });
      const readOnly = await newPerson(boss, tl.id);
      expect(readOnly.status).toBe(403);
      expect((readOnly.body as { code: string }).code).toBe(
        'AGENCY_RESTRICTED',
      );
      expect((await limits.limitsOf(agency.id)).seats).toBe(3);
    },
  );

  it('an agency with no subscription row has no caps in the service (T-1573, D-849)', async () => {
    const agency = await prisma.agency.create({
      data: { name: 'No Plan Agency' },
    });
    agencyIds.push(agency.id);
    expect(await limits.limitsOf(agency.id)).toEqual({
      seats: null,
      branches: null,
      storageBytes: null,
      aiCalls: null,
      apiCalls: null,
    });
  });

  it('seats: parallel creates never pass the cap', async () => {
    const { boss } = await agencyOn({ maxSeats: 4 });
    const tl = await createDeepa('TL', boss.id, { agencyId: boss.agencyId });
    const results = await Promise.all(
      Array.from({ length: 6 }, () => newPerson(boss, tl.id)),
    );
    for (const r of results) {
      if (r.status === 201) userIds.push((r.body as { id: string }).id);
    }
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    expect(results.filter((r) => r.status === 402)).toHaveLength(4);
    expect(
      await prisma.user.count({
        where: { agencyId: boss.agencyId, archivedAt: null },
      }),
    ).toBe(4);
  });

  it('seats: another agency on no plan limit is unaffected by this agency being full', async () => {
    const full = await agencyOn({ maxSeats: 1 });
    const free = await agencyOn({});
    const tlFull = await createDeepa('TL', full.boss.id, {
      agencyId: full.agency.id,
    });
    expect((await newPerson(full.boss, tlFull.id)).status).toBe(402);
    const tlFree = await createDeepa('TL', free.boss.id, {
      agencyId: free.agency.id,
    });
    const ok = await newPerson(free.boss, tlFree.id);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    userIds.push((ok.body as { id: string }).id);
  });

  it('branches: a new branch past the plan is a 402; an existing one (any case) is not', async () => {
    const { boss } = await agencyOn({ maxBranches: 1 });
    const a = await createDeepa('TL', boss.id, { agencyId: boss.agencyId });
    const b = await createDeepa('TL', boss.id, { agencyId: boss.agencyId });
    const c = await createDeepa('TL', boss.id, { agencyId: boss.agencyId });
    const set = (id: string, branch: string) =>
      send('patch', boss, `/employees/${id}/record-access`, {
        recordScope: 'BRANCH',
        branch,
      });
    expect((await set(a.id, 'Pune')).status).toBe(200);
    const refused = await set(b.id, 'Delhi');
    expect(refused.status).toBe(402);
    expect((refused.body as Limit402).kind).toBe('BRANCHES');
    expect((await set(c.id, 'pune')).status).toBe(200);
    const usage = (await get(boss, '/subscription/usage')).body as Usage;
    expect(usage.usage.branches).toBe(1);
  });

  it('storage: an upload that would pass the plan is a 402 and leaves no row', async () => {
    const { boss } = await agencyOn({ maxStorageMb: 0 });
    const person = await createDeepa('RECRUITER', boss.id, {
      agencyId: boss.agencyId,
    });
    const res = await http()
      .post(`/api/v1/employees/${person.id}/documents`)
      .set('Cookie', cookies.get(boss.id) ?? '')
      .set('X-Requested-With', 'fetch')
      .attach('file', Buffer.from('%PDF-1.4 deepa'), 'offer.pdf');
    expect(res.status).toBe(402);
    expect((res.body as Limit402).kind).toBe('STORAGE_BYTES');
    expect(
      await prisma.employeeDocument.count({ where: { employeeId: person.id } }),
    ).toBe(0);
  });

  it('storage: an upload inside the plan counts in usage', async () => {
    const { boss } = await agencyOn({ maxStorageMb: 1 });
    const person = await createDeepa('RECRUITER', boss.id, {
      agencyId: boss.agencyId,
    });
    const data = Buffer.from('%PDF-1.4 deepa');
    const res = await http()
      .post(`/api/v1/employees/${person.id}/documents`)
      .set('Cookie', cookies.get(boss.id) ?? '')
      .set('X-Requested-With', 'fetch')
      .attach('file', data, 'offer.pdf');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const usage = (await get(boss, '/subscription/usage')).body as Usage;
    expect(usage.usage.storageBytes).toBe(data.length);
  });

  it('storage: a resume past the plan is a 402 and leaves the candidate unchanged (T-1572)', async () => {
    const { boss } = await agencyOn({ maxStorageMb: 0 });
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: boss.agencyId,
        name: 'Deepa',
        phone: `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`,
        ownerId: boss.id,
      },
      select: { id: true },
    });
    const res = await http()
      .put(`/api/v1/candidates/${candidate.id}/resume`)
      .set('Cookie', cookies.get(boss.id) ?? '')
      .set('X-Requested-With', 'fetch')
      .attach('file', Buffer.from('%PDF-1.7 deepa'), 'cv.pdf');
    expect(res.status).toBe(402);
    expect((res.body as Limit402).kind).toBe('STORAGE_BYTES');
    const after = await prisma.candidate.findUniqueOrThrow({
      where: { id: candidate.id },
      select: { resumeKey: true },
    });
    expect(after.resumeKey).toBeNull();
  });

  it('storage: an agency backup cannot start when the plan has no room, and finished backups count (T-1572)', async () => {
    const { boss, agency } = await agencyOn({ maxStorageMb: 0 });
    const refused = await send('post', boss, '/data-recovery/agency-backups');
    expect(refused.status).toBe(402);
    expect((refused.body as Limit402).kind).toBe('STORAGE_BYTES');
    expect(
      await prisma.dataBackup.count({ where: { agencyId: agency.id } }),
    ).toBe(0);

    const roomy = await agencyOn({ maxStorageMb: 5 });
    await prisma.dataBackup.create({
      data: {
        agencyId: roomy.agency.id,
        scope: 'AGENCY',
        status: 'DONE',
        sizeBytes: 1234,
        fileName: 'deepa.ndjson.gz',
        sha256: 'a'.repeat(64),
        tables: [],
        rowCount: 0,
        tableCount: 0,
        createdById: roomy.boss.id,
      },
    });
    await prisma.candidate.create({
      data: {
        agencyId: roomy.agency.id,
        name: 'Deepa',
        phone: `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`,
        ownerId: roomy.boss.id,
        resumeKey: `deepa-${randomUUID()}.pdf`,
        resumeFileName: 'cv.pdf',
        resumeMimeType: 'application/pdf',
        resumeSizeBytes: 100,
        resumeUploadedAt: new Date(),
      },
    });
    const usage = (await get(roomy.boss, '/subscription/usage')).body as Usage;
    expect(usage.usage.storageBytes).toBe(1334);
  });

  const pdf = (label: string) =>
    Buffer.from(`%PDF-1.7\nDeepa ${label}\n%%EOF\n`);
  const phone = () =>
    `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;

  /** One upload path of D-836: how to make a request that stores `data` for the agency of `boss`. */
  type Path = {
    name: string;
    setup: (
      boss: TestUser,
      agencyId: string,
    ) => Promise<(data: Buffer) => request.Test>;
    rows: (agencyId: string) => Promise<number>;
  };

  const authed = (t: request.Test, cookie: string) =>
    t.set('Cookie', cookie).set('X-Requested-With', 'fetch');

  async function vendorWithLogin(boss: TestUser) {
    const vendor = await prisma.vendor.create({
      data: {
        agencyId: boss.agencyId,
        name: `Deepa ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: phone(),
        ownerId: boss.id,
        createdById: boss.id,
        payoutKind: 'FLAT',
        payoutFlatPaise: 500_000,
        payoutDays: 0,
      },
      select: { id: true },
    });
    const email = `deepa.${randomUUID().slice(0, 8)}@agency.test`;
    const made = await send('post', boss, `/vendors/${vendor.id}/login`, {
      email,
      password: 'correct-horse-battery',
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: 'correct-horse-battery' })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    const vendorCookie = header
      .find((h) => h.startsWith('fa_vendor_session='))!
      .split(';')[0];
    return { id: vendor.id, cookie: vendorCookie };
  }

  const ticketFor = async (boss: TestUser, vendorId: string) => {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: boss.agencyId,
        name: 'Deepa',
        phone: phone(),
        ownerId: boss.id,
        vendorId,
        vendorConsentAt: new Date(),
      },
      select: { id: true },
    });
    const ticket = await prisma.vendorTicket.create({
      data: {
        vendorId,
        kind: 'SUBMISSION',
        candidateId: candidate.id,
        subject: 'Deepa ticket',
        description: 'Deepa ticket',
      },
      select: { id: true },
    });
    return ticket.id;
  };

  const clientOf = (boss: TestUser) =>
    prisma.client.create({
      data: {
        agencyId: boss.agencyId,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        managerId: boss.id,
        createdById: boss.id,
      },
      select: { id: true },
    });

  const PATHS: Path[] = [
    {
      name: 'timesheet evidence',
      setup: async (boss) => {
        const client = await clientOf(boss);
        const employee = await createDeepa('RECRUITER', boss.id, {
          agencyId: boss.agencyId,
        });
        const deployment = await prisma.employeeDeployment.create({
          data: {
            userId: employee.id,
            clientId: client.id,
            site: 'Pune plant',
            startsOn: new Date('2026-10-01T00:00:00Z'),
            createdById: boss.id,
          },
          select: { id: true },
        });
        const sheet = await prisma.deploymentTimesheet.create({
          data: {
            deploymentId: deployment.id,
            month: new Date('2026-10-01T00:00:00Z'),
            status: 'VERIFIED',
            verifiedAt: new Date(),
            verifiedById: boss.id,
            createdById: boss.id,
          },
          select: { id: true },
        });
        return (data) =>
          authed(
            http().post(`/api/v1/timesheets/${sheet.id}/evidence`),
            cookies.get(boss.id) ?? '',
          ).attach('file', data, 'sheet.pdf');
      },
      rows: (agencyId) =>
        prisma.deploymentTimesheetEvidence.count({
          where: { timesheet: { deployment: { client: { agencyId } } } },
        }),
    },
    {
      name: 'client agreement version',
      setup: async (boss) => {
        const client = await clientOf(boss);
        const made = await send(
          'post',
          boss,
          `/clients/${client.id}/agreements`,
          {
            kind: 'MSA',
            title: 'Master services agreement',
            effectiveOn: '2026-04-01',
          },
        );
        expect(made.status, JSON.stringify(made.body)).toBe(201);
        const id = (made.body as { id: string }).id;
        return (data) =>
          authed(
            http().post(
              `/api/v1/clients/${client.id}/agreements/${id}/versions`,
            ),
            cookies.get(boss.id) ?? '',
          ).attach('file', data, 'msa.pdf');
      },
      rows: (agencyId) =>
        prisma.clientAgreementVersion.count({
          where: { agreement: { client: { agencyId } } },
        }),
    },
    {
      name: 'client GST certificate (T-2151c)',
      setup: async (boss) => {
        const client = await clientOf(boss);
        return (data) =>
          authed(
            http().post(`/api/v1/clients/${client.id}/gst-certificates`),
            cookies.get(boss.id) ?? '',
          ).attach('file', data, 'gst.pdf');
      },
      rows: (agencyId) =>
        prisma.clientGstCertificate.count({ where: { client: { agencyId } } }),
    },
    {
      name: 'vendor agreement',
      setup: async (boss) => {
        const vendor = await prisma.vendor.create({
          data: {
            agencyId: boss.agencyId,
            name: `Deepa ${randomUUID().slice(0, 8)}`,
            city: 'Pune',
            contactName: 'Deepa',
            contactPhone: phone(),
            ownerId: boss.id,
            createdById: boss.id,
          },
          select: { id: true },
        });
        return (data) =>
          authed(
            http().put(`/api/v1/vendors/${vendor.id}/agreement`),
            cookies.get(boss.id) ?? '',
          ).attach('file', data, 'agreement.pdf');
      },
      rows: (agencyId) =>
        prisma.vendor.count({
          where: { agencyId, agreementKey: { not: null } },
        }),
    },
    {
      name: 'vendor ticket evidence (staff)',
      setup: async (boss) => {
        const vendor = await vendorWithLogin(boss);
        const ticketId = await ticketFor(boss, vendor.id);
        return (data) =>
          authed(
            http().post(`/api/v1/vendor-tickets/${ticketId}/evidence`),
            cookies.get(boss.id) ?? '',
          ).attach('file', data, 'proof.pdf');
      },
      rows: (agencyId) =>
        prisma.vendorTicketEvidence.count({
          where: { ticket: { vendor: { agencyId } } },
        }),
    },
    {
      name: 'vendor ticket evidence (portal)',
      setup: async (boss) => {
        const vendor = await vendorWithLogin(boss);
        const ticketId = await ticketFor(boss, vendor.id);
        return (data) =>
          authed(
            http().post(`/api/v1/vendor-portal/tickets/${ticketId}/evidence`),
            vendor.cookie,
          ).attach('file', data, 'proof.pdf');
      },
      rows: (agencyId) =>
        prisma.vendorTicketEvidence.count({
          where: { ticket: { vendor: { agencyId } } },
        }),
    },
    {
      name: 'vendor document request file',
      setup: async (boss) => {
        const vendor = await vendorWithLogin(boss);
        const asked = await send(
          'post',
          boss,
          `/vendors/${vendor.id}/document-requests`,
          {
            kind: 'PAN_CARD',
            label: 'PAN card',
          },
        );
        expect(asked.status, JSON.stringify(asked.body)).toBe(201);
        const id = (asked.body as { id: string }).id;
        return (data) =>
          authed(
            http().post(`/api/v1/vendor-portal/document-requests/${id}/file`),
            vendor.cookie,
          ).attach('file', data, 'pan.pdf');
      },
      rows: (agencyId) =>
        prisma.vendorDocumentRequestFile.count({
          where: { request: { vendor: { agencyId } } },
        }),
    },
    {
      name: 'public client onboarding document',
      setup: async (boss) => {
        const invite = await send('post', boss, '/client-onboarding/invites', {
          companyHint: 'Deepa Textiles',
        });
        expect(invite.status, JSON.stringify(invite.body)).toBe(201);
        const token = (invite.body as { token: string }).token;
        await http()
          .post(`/api/v1/client-onboarding/public/${token}`)
          .set('X-Requested-With', 'fetch')
          .send({
            companyName: 'Deepa Textiles Pvt Ltd',
            industry: 'Textiles',
            gstin: '27AAPFU0939F1ZV',
            address: '1 Mill Road',
            city: 'Pune',
            state: 'Maharashtra',
            contacts: [
              {
                name: 'Deepa',
                designation: 'HR head',
                email: 'deepa@example.test',
              },
            ],
          })
          .expect(201);
        // No session and no agency in the request: the link's creator decides whose quota it is.
        return (data) =>
          http()
            .post(`/api/v1/client-onboarding/public/${token}/documents`)
            .query({ kind: 'GST_CERTIFICATE' })
            .set('X-Requested-With', 'fetch')
            .attach('file', data, 'gst.pdf');
      },
      rows: (agencyId) =>
        prisma.clientOnboardingDocument.count({
          where: { submission: { invite: { createdBy: { agencyId } } } },
        }),
    },
  ];

  for (const path of PATHS) {
    it(`storage: ${path.name} past the plan is a 402 and leaves no row (T-1572, D-836)`, async () => {
      const { boss, agency } = await agencyOn({ maxStorageMb: 0 });
      const upload = await path.setup(boss, agency.id);
      const res = await upload(pdf('refused'));
      expect(res.status, JSON.stringify(res.body)).toBe(402);
      expect((res.body as Limit402).kind).toBe('STORAGE_BYTES');
      expect(await path.rows(agency.id)).toBe(0);
    });

    it(`storage: ${path.name} inside the plan counts in usage (T-1572, D-836)`, async () => {
      const { boss, agency } = await agencyOn({ maxStorageMb: 1 });
      const upload = await path.setup(boss, agency.id);
      const data = pdf('counted');
      const res = await upload(data);
      expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
      expect(await path.rows(agency.id)).toBe(1);
      const usage = (await get(boss, '/subscription/usage')).body as Usage;
      expect(usage.usage.storageBytes).toBe(data.length);
    });
  }

  it('storage: a platform backup is not agency storage; a full operator agency can still start one (T-1572)', async () => {
    // The shared operator agency is shown a full plan through this file's own `LimitsService` (T-1931): putting its
    // subscription on a 0 MB plan in the database made every other file's upload in that agency a 402 meanwhile.
    const realLimits = limits.limitsOf.bind(limits);
    const full = vi
      .spyOn(limits, 'limitsOf')
      .mockImplementation(async (agencyId, db) => {
        const caps = await realLimits(agencyId, db);
        return agencyId === PLATFORM_AGENCY_ID
          ? { ...caps, storageBytes: 0 }
          : caps;
      });
    let backupId: string | undefined;
    try {
      const operator = await createDeepa('BOSS', null, {
        agencyId: PLATFORM_AGENCY_ID,
        platformAdmin: true,
      });
      cookies.set(operator.id, await sessionFor(operator));
      const before = (await limits.usageOf(PLATFORM_AGENCY_ID)).STORAGE_BYTES;
      const refused = await send(
        'post',
        operator,
        '/data-recovery/agency-backups',
      );
      expect(refused.status).toBe(402);
      const made = await send('post', operator, '/data-recovery/backups');
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      backupId = (made.body as { id: string }).id;
      const finished = await prisma.dataBackup.findUniqueOrThrow({
        where: { id: backupId },
        select: { status: true, scope: true, sizeBytes: true },
      });
      expect(finished).toMatchObject({ status: 'DONE', scope: 'PLATFORM' });
      // Other files' small uploads to the shared agency can grow its usage while this runs (T-1932), so the check is
      // that the growth stays below the backup's size: a counted platform backup (a dump of every table) would pass it.
      const grown =
        (await limits.usageOf(PLATFORM_AGENCY_ID)).STORAGE_BYTES - before;
      expect(grown).toBeGreaterThanOrEqual(0);
      expect(grown).toBeLessThan(finished.sizeBytes ?? 0);
    } finally {
      full.mockRestore();
      if (backupId)
        await prisma.dataBackup.deleteMany({ where: { id: backupId } });
    }
  });

  it('AI calls: counted per month, refused past the cap, never past it in parallel', async () => {
    const { agency } = await agencyOn({ maxAiCalls: 3 });
    const now = new Date('2031-03-15T10:00:00Z');
    await limits.consume(agency.id, 'AI_CALLS', now);
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () =>
        limits.consume(agency.id, 'AI_CALLS', now),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    const failed = results.filter((r) => r.status === 'rejected');
    expect(failed).toHaveLength(4);
    for (const f of failed) {
      expect((f as PromiseRejectedResult).reason).toBeInstanceOf(
        PlanLimitException,
      );
    }
    const row = await prisma.agencyUsage.findFirstOrThrow({
      where: { agencyId: agency.id, kind: 'AI_CALLS' },
    });
    expect(row.count).toBe(3);
    // A new month starts again.
    await limits.consume(
      agency.id,
      'AI_CALLS',
      new Date('2031-04-01T00:00:00Z'),
    );
    expect(
      await prisma.agencyUsage.count({ where: { agencyId: agency.id } }),
    ).toBe(2);
  });

  it('no cap on the plan: AI calls are counted and never refused', async () => {
    const { agency } = await agencyOn({});
    for (let i = 0; i < 5; i += 1) await limits.consume(agency.id, 'AI_CALLS');
    const used = await limits.usageOf(agency.id);
    expect(used.AI_CALLS).toBe(5);
  });

  it('limit notices: the Owner gets one notice per limit, level and month at 80 and 100 percent', async () => {
    const { boss } = await agencyOn({ maxSeats: 5, maxAiCalls: 10 });
    const notices = async () =>
      (
        await prisma.notification.findMany({
          where: { userId: boss.id, kind: 'PLAN_LIMIT_NOTICE' },
          select: { documentKey: true },
          orderBy: { documentKey: 'asc' },
        })
      ).map((n) => n.documentKey);
    const check = async (now: Date) => {
      const svc = app.get(PlanLimitNoticesService);
      await svc.raiseFor(
        { id: boss.id, agencyId: boss.agencyId, role: 'BOSS' },
        now,
      );
    };
    const t0 = new Date('2031-05-10T10:00:00Z');
    await check(t0);
    expect(await notices()).toEqual([]);
    for (let i = 0; i < 8; i += 1)
      await limits.consume(boss.agencyId, 'AI_CALLS', t0);
    await check(new Date(t0.getTime() + 120_000));
    expect(await notices()).toEqual(['limit:AI_CALLS:80:2031-05']);
    await check(new Date(t0.getTime() + 240_000));
    expect(await notices()).toHaveLength(1);
    for (let i = 0; i < 2; i += 1)
      await limits.consume(boss.agencyId, 'AI_CALLS', t0);
    await check(new Date(t0.getTime() + 360_000));
    expect(await notices()).toEqual([
      'limit:AI_CALLS:100:2031-05',
      'limit:AI_CALLS:80:2031-05',
    ]);
    // Another role is never told.
    const tl = await createDeepa('TL', boss.id, { agencyId: boss.agencyId });
    await app
      .get(PlanLimitNoticesService)
      .raiseFor({ id: tl.id, agencyId: tl.agencyId, role: 'TL' }, t0);
    expect(
      await prisma.notification.count({
        where: { userId: tl.id, kind: 'PLAN_LIMIT_NOTICE' },
      }),
    ).toBe(0);
  });
});
