import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { AutomationRunnerService } from './../src/automation/automation-runner.service.js';
import { hashPassword } from './../src/auth/password.js';
import { BOOTSTRAP_AGENCY_ID, inAgency } from './../src/common/agency.js';
import { WebhookDeliveryService } from './../src/integrations/webhook-delivery.service.js';
import {
  candidateScope,
  clientScope,
  requirementScope,
  submissionScope,
  vendorScope,
} from './../src/common/data-scope.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  deleteAgencySubscriptions,
} from './helpers.js';

/**
 * Tenant data isolation (T-822, F-089, D-600). Two agencies share one database: nothing of the other
 * agency is listed, opened, picked as a manager or written to, whatever the role.
 */
describe('Tenant data isolation (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let otherAgencyId: string;

  const http = () => request(app.getHttpServer());
  const phone = () => String(6_000_000_000 + randomInt(0, 999_999_999));
  /** Makes every name this file creates unique, so a search finds only its own rows however many the database holds (T-1505). */
  const run = randomUUID().slice(0, 8);
  const clientIds: string[] = [];
  const vendorIds: string[] = [];
  const candidateIds: string[] = [];
  const requirementIds: string[] = [];

  const cookies = new Map<string, string>();
  const get = (user: TestUser, path: string) =>
    http()
      .get(`/api/v1${path}`)
      .set('Cookie', cookies.get(user.id) ?? '');
  const post = (user: TestUser, path: string, body: object) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookies.get(user.id) ?? '')
      .set('X-Requested-With', 'fetch')
      .send(body);

  const put = (user: TestUser, path: string, body: object) =>
    http()
      .put(`/api/v1${path}`)
      .set('Cookie', cookies.get(user.id) ?? '')
      .set('X-Requested-With', 'fetch')
      .send(body);
  const patch = (user: TestUser, path: string, body: object) =>
    http()
      .patch(`/api/v1${path}`)
      .set('Cookie', cookies.get(user.id) ?? '')
      .set('X-Requested-With', 'fetch')
      .send(body);
  const shiftIds: string[] = [];
  const integrationIds: string[] = [];
  const ruleIds: string[] = [];
  const vendorPassword = 'correct-horse-battery';

  /** One agency's people and records, made straight in the database. */
  async function agencyWith(agencyId: string, label: string) {
    const extra = { agencyId };
    const boss = await createDeepa('BOSS', null, extra);
    const manager = await createDeepa('MANAGER', boss.id, extra);
    const accounts = await createDeepa('ACCOUNTS', manager.id, extra);
    const tl = await createDeepa('TL', manager.id, extra);
    const recruiter = await createDeepa('RECRUITER', tl.id, extra);
    const client = await prisma.client.create({
      data: {
        name: `${label} Textiles ${randomUUID()}`,
        managerId: manager.id,
        createdById: boss.id,
        agencyId,
      },
    });
    const requirement = await prisma.requirement.create({
      data: {
        title: `${label} job ${run}`,
        clientId: client.id,
        createdById: boss.id,
      },
    });
    const vendor = await prisma.vendor.create({
      data: {
        name: `${label} Staffing ${randomUUID()}`,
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
    clientIds.push(client.id);
    requirementIds.push(requirement.id);
    vendorIds.push(vendor.id);
    candidateIds.push(candidate.id);
    return {
      boss,
      manager,
      accounts,
      tl,
      recruiter,
      client,
      requirement,
      vendor,
      candidate,
    };
  }

  let a: Awaited<ReturnType<typeof agencyWith>>;
  let b: Awaited<ReturnType<typeof agencyWith>>;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    const agency = await prisma.agency.create({
      data: { name: 'Other Agency' },
    });
    otherAgencyId = agency.id;
    a = await agencyWith(BOOTSTRAP_AGENCY_ID, 'Alpha');
    b = await agencyWith(otherAgencyId, 'Beta');
    for (const side of [a, b]) {
      for (const user of [
        side.boss,
        side.manager,
        side.accounts,
        side.tl,
        side.recruiter,
      ]) {
        cookies.set(user.id, await sessionFor(user));
      }
    }
  });

  afterAll(async () => {
    await prisma.employeeIdentityEvent.deleteMany({
      where: { employeeId: { in: userIds } },
    });
    await prisma.employeeIdentity.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.automationRun.deleteMany({
      where: { ruleId: { in: ruleIds } },
    });
    await prisma.automationRuleChange.deleteMany({
      where: { ruleId: { in: ruleIds } },
    });
    await prisma.automationRule.deleteMany({ where: { id: { in: ruleIds } } });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.webhookDelivery.deleteMany({
      where: { integrationId: { in: integrationIds } },
    });
    await prisma.integrationChange.deleteMany({
      where: { integrationId: { in: integrationIds } },
    });
    await prisma.integration.deleteMany({
      where: { id: { in: integrationIds } },
    });
    await prisma.chatMessage.deleteMany({
      where: {
        OR: [{ senderId: { in: userIds } }, { recipientId: { in: userIds } }],
      },
    });
    await prisma.payslip.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.deductionOverrideChange.deleteMany({
      where: { override: { userId: { in: userIds } } },
    });
    await prisma.deductionOverride.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.deductionComponent.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.shiftChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    await prisma.shift.deleteMany({ where: { id: { in: shiftIds } } });
    await prisma.taxChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    await prisma.taxSlab.deleteMany({
      where: { config: { agencyId: otherAgencyId } },
    });
    await prisma.taxRegimeConfig.deleteMany({
      where: { agencyId: otherAgencyId },
    });
    await prisma.candidatePrivacyRequest.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.requirement.deleteMany({
      where: { id: { in: requirementIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.clientChange.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    await prisma.userChange.deleteMany({ where: { userId: { in: userIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await deleteAgencySubscriptions(prisma, [otherAgencyId]);
    await prisma.subscriptionChange.deleteMany({
      where: { subscription: { agencyId: otherAgencyId } },
    });
    await prisma.agencySubscription.deleteMany({
      where: { agencyId: otherAgencyId },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agency.delete({ where: { id: otherAgencyId } });
    await app.close();
  });

  it('the session user carries the agency read from the database', async () => {
    const res = await get(a.boss, '/auth/me').expect(200);
    expect((res.body as { agencyId: string }).agencyId).toBe(
      BOOTSTRAP_AGENCY_ID,
    );
    const other = await get(b.boss, '/auth/me').expect(200);
    expect((other.body as { agencyId: string }).agencyId).toBe(otherAgencyId);
  });

  it.each(['boss', 'manager', 'accounts'] as const)(
    'a %s lists only their own agency’s clients and cannot open the other’s',
    async (who) => {
      const own = a[who];
      const listed = await get(
        own,
        `/clients?q=${encodeURIComponent(a.client.name)}&pageSize=100`,
      ).expect(200);
      const ids = (listed.body as { items: { id: string }[] }).items.map(
        (c) => c.id,
      );
      expect(ids).not.toContain(b.client.id);
      if (who !== 'manager') expect(ids).toContain(a.client.id);
      await get(own, `/clients/${b.client.id}`).expect(404);
    },
  );

  it('the Owner of one agency lists, and cannot open, the other agency’s vendors, candidates and people', async () => {
    const vendors = await get(
      a.boss,
      `/vendors?q=${encodeURIComponent(a.vendor.name)}&pageSize=100`,
    ).expect(200);
    const vendorIdsSeen = (
      vendors.body as { items: { id: string }[] }
    ).items.map((v) => v.id);
    expect(vendorIdsSeen).toContain(a.vendor.id);
    expect(vendorIdsSeen).not.toContain(b.vendor.id);
    await get(a.boss, `/vendors/${b.vendor.id}`).expect(404);

    const candidates = await get(
      a.boss,
      `/candidates?q=${encodeURIComponent(a.candidate.name)}&pageSize=100`,
    ).expect(200);
    const candidateIdsSeen = (
      candidates.body as { items: { id: string }[] }
    ).items.map((c) => c.id);
    expect(candidateIdsSeen).toContain(a.candidate.id);
    expect(candidateIdsSeen).not.toContain(b.candidate.id);
    await get(a.boss, `/candidates/${b.candidate.id}`).expect(404);

    const people = await get(
      a.recruiter,
      `/employees?q=${encodeURIComponent(a.boss.email)}&pageSize=100`,
    ).expect(200);
    const peopleSeen = (people.body as { items: { id: string }[] }).items.map(
      (p) => p.id,
    );
    expect(peopleSeen).toContain(a.boss.id);
    expect(peopleSeen).not.toContain(b.boss.id);
    await get(a.recruiter, `/employees/${b.recruiter.id}`).expect(404);
    const tree = await get(a.recruiter, '/employees/org-tree').expect(200);
    const treeSeen = (tree.body as { id: string }[]).map((p) => p.id);
    expect(treeSeen).toContain(a.boss.id);
    expect(treeSeen).not.toContain(b.boss.id);
  });

  it('a job of the other agency is not found', async () => {
    await get(a.boss, `/requirements/${b.requirement.id}`).expect(404);
    const listed = await get(
      a.boss,
      `/requirements?q=${encodeURIComponent(a.requirement.title)}&pageSize=100`,
    ).expect(200);
    const seen = (listed.body as { items: { id: string }[] }).items.map(
      (r) => r.id,
    );
    expect(seen).toContain(a.requirement.id);
    expect(seen).not.toContain(b.requirement.id);
  });

  it('every root builder keeps the other agency out for every role', async () => {
    for (const who of [
      'boss',
      'manager',
      'accounts',
      'tl',
      'recruiter',
    ] as const) {
      const user = a[who];
      const [clients, vendors, candidates, requirements, submissions] =
        await Promise.all([
          prisma.client.findMany({
            where: { AND: [clientScope(user), { id: { in: clientIds } }] },
            select: { id: true },
          }),
          prisma.vendor.findMany({
            where: { AND: [vendorScope(user), { id: { in: vendorIds } }] },
            select: { id: true },
          }),
          prisma.candidate.findMany({
            where: {
              AND: [candidateScope(user), { id: { in: candidateIds } }],
            },
            select: { id: true },
          }),
          prisma.requirement.findMany({
            where: {
              AND: [requirementScope(user), { id: { in: requirementIds } }],
            },
            select: { id: true },
          }),
          prisma.submission.count({
            where: {
              AND: [
                submissionScope(user),
                { requirement: { clientId: b.client.id } },
              ],
            },
          }),
        ]);
      expect(clients.map((r) => r.id)).not.toContain(b.client.id);
      expect(vendors.map((r) => r.id)).not.toContain(b.vendor.id);
      expect(candidates.map((r) => r.id)).not.toContain(b.candidate.id);
      expect(requirements.map((r) => r.id)).not.toContain(b.requirement.id);
      expect(submissions).toBe(0);
    }
  });

  it('a record is stamped with the caller’s agency, never one from the request', async () => {
    const name = `Gamma ${randomUUID()}`;
    const res = await post(b.boss, '/clients', {
      name,
      managerId: b.manager.id,
      agencyId: BOOTSTRAP_AGENCY_ID,
    });
    expect(res.status).toBe(400); // `agencyId` is not a field: whitelist refuses it
    const made = await post(b.boss, '/clients', {
      name,
      managerId: b.manager.id,
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = (made.body as { id: string }).id;
    clientIds.push(id);
    const row = await prisma.client.findUniqueOrThrow({ where: { id } });
    expect(row.agencyId).toBe(otherAgencyId);
    await get(a.boss, `/clients/${id}`).expect(404);

    const person = await post(b.boss, '/employees', {
      name: 'Deepa',
      email: `deepa+${randomUUID()}@example.test`,
      password: 'correct-horse-battery',
      role: 'RECRUITER',
      employeeType: 'FULL_TIME',
      paymentFrequency: 'MONTHLY',
      reportsToId: b.tl.id,
    });
    expect(person.status, JSON.stringify(person.body)).toBe(201);
    const personId = (person.body as { id: string }).id;
    userIds.push(personId);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: personId } }))
        .agencyId,
    ).toBe(otherAgencyId);
  });

  it('a manager, a reporting line or a vendor owner from another agency is refused', async () => {
    const name = `Delta ${randomUUID()}`;
    await post(a.boss, '/clients', { name, managerId: b.manager.id }).expect(
      400,
    );
    await post(a.boss, '/employees', {
      name: 'Deepa',
      email: `deepa+${randomUUID()}@example.test`,
      password: 'correct-horse-battery',
      role: 'RECRUITER',
      employeeType: 'FULL_TIME',
      paymentFrequency: 'MONTHLY',
      reportsToId: b.tl.id,
    }).expect(400);
    await post(a.boss, '/vendors', {
      name: `Epsilon ${randomUUID()}`,
      city: 'Pune',
      contactName: 'Deepa',
      contactPhone: phone(),
      ownerId: b.manager.id,
    }).expect(400);
    expect(await prisma.client.count({ where: { name } })).toBe(0);

    // The same bodies with a person of the caller's own agency are accepted, so the refusals above
    // are about the agency and nothing else.
    const vendor = await post(a.boss, '/vendors', {
      name: `Epsilon ${randomUUID()}`,
      city: 'Pune',
      contactName: 'Deepa',
      contactPhone: phone(),
      ownerId: a.manager.id,
    });
    expect(vendor.status, JSON.stringify(vendor.body)).toBe(201);
    vendorIds.push((vendor.body as { id: string }).id);
    const client = await post(a.boss, '/clients', {
      name,
      managerId: a.manager.id,
    });
    expect(client.status, JSON.stringify(client.body)).toBe(201);
    clientIds.push((client.body as { id: string }).id);
    const person = await post(a.boss, '/employees', {
      name: 'Deepa',
      email: `deepa+${randomUUID()}@example.test`,
      password: 'correct-horse-battery',
      role: 'RECRUITER',
      employeeType: 'FULL_TIME',
      paymentFrequency: 'MONTHLY',
      reportsToId: a.tl.id,
    });
    expect(person.status, JSON.stringify(person.body)).toBe(201);
    userIds.push((person.body as { id: string }).id);
  });

  it('the identity and documents of another agency’s person are not readable or writable (404), whatever the role', async () => {
    for (const who of [a.boss, a.accounts]) {
      await get(who, `/employees/${b.recruiter.id}/identity`).expect(404);
      await patch(who, `/employees/${b.recruiter.id}/identity`, {
        bankName: 'Deepa Bank',
      }).expect(404);
      await post(who, `/employees/${b.recruiter.id}/identity/reveal`, {
        field: 'BANK_ACCOUNT',
      }).expect(404);
      await get(who, `/employees/${b.recruiter.id}/documents`).expect(404);
    }
    // The same person is open to their own agency's Owner and Accounts.
    await get(b.boss, `/employees/${b.recruiter.id}/identity`).expect(200);
    await get(b.accounts, `/employees/${b.recruiter.id}/documents`).expect(200);
  });

  it('a payroll run reaches only the caller’s own agency', async () => {
    await prisma.user.updateMany({
      where: { id: { in: [a.recruiter.id, b.recruiter.id] } },
      data: { salaryPaise: 3_000_000, paymentFrequency: 'MONTHLY' },
    });
    const run = await post(b.accounts, '/payslips/run', { month: '2026-01' });
    expect(run.status, JSON.stringify(run.body)).toBe(200);
    expect(
      await prisma.payslip.count({ where: { userId: b.recruiter.id } }),
    ).toBeGreaterThan(0);
    expect(
      await prisma.payslip.count({ where: { userId: a.recruiter.id } }),
    ).toBe(0);
  });

  it('the audit trail lists only what people of the caller’s agency did', async () => {
    const made = await post(b.boss, '/clients', {
      name: `Audit ${randomUUID()}`,
      managerId: b.manager.id,
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    clientIds.push((made.body as { id: string }).id);
    const own = await get(
      b.boss,
      `/audit-events?actorId=${b.boss.id}&pageSize=100`,
    ).expect(200);
    expect((own.body as { total: number }).total).toBeGreaterThan(0);
    const other = await get(
      a.boss,
      `/audit-events?actorId=${b.boss.id}&pageSize=100`,
    ).expect(200);
    expect((other.body as { total: number }).total).toBe(0);
  });

  it('the company channel and direct messages never cross agencies', async () => {
    const body = `Beta notice ${randomUUID()}`;
    await post(b.boss, '/chat/messages', { body }).expect(201);
    const seenByB = await get(b.recruiter, '/chat/messages?pageSize=50').expect(
      200,
    );
    expect(
      (seenByB.body as { items: { body: string }[] }).items.map((m) => m.body),
    ).toContain(body);
    const seenByA = await get(a.recruiter, '/chat/messages?pageSize=50').expect(
      200,
    );
    expect(
      (seenByA.body as { items: { body: string }[] }).items.map((m) => m.body),
    ).not.toContain(body);
    const unreadOf = async () =>
      (
        (await get(a.recruiter, '/chat/unread').expect(200)).body as {
          company: number;
        }
      ).company;
    const unreadBefore = await unreadOf();
    await post(b.boss, '/chat/messages', { body: `${body} again` }).expect(201);
    expect(await unreadOf()).toBe(unreadBefore);

    // A person of the other agency is not a peer: sending is 404, and a conversation that predates the rule
    // (written straight in the database) is not listed or readable.
    await post(a.boss, '/chat/messages', {
      body: 'hello',
      peerId: b.boss.id,
    }).expect(404);
    await prisma.chatMessage.create({
      data: { senderId: b.boss.id, recipientId: a.boss.id, body: 'earlier' },
    });
    await get(a.boss, `/chat/messages?peerId=${b.boss.id}`).expect(404);
    const conversations = await get(a.boss, '/chat/conversations').expect(200);
    expect(
      (conversations.body as { items: { peer: { id: string } }[] }).items.map(
        (c) => c.peer.id,
      ),
    ).not.toContain(b.boss.id);
  });

  it('a job published to every vendor is shown to the vendors of its own agency only', async () => {
    await prisma.requirement.updateMany({
      where: { id: { in: [a.requirement.id, b.requirement.id] } },
      data: { publishedToVendors: true, publishedAt: new Date('2026-01-01') },
    });
    const email = `vendor+${randomUUID()}@agency.test`;
    await prisma.vendor.update({
      where: { id: a.vendor.id },
      data: {
        logins: {
          create: {
            email,
            isMain: true,
            passwordHash: await hashPassword(vendorPassword),
            createdById: a.boss.id,
          },
        },
      },
    });
    const login = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: vendorPassword })
      .expect(200);
    const cookie = (login.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('fa_vendor_session='))!
      .split(';')[0];
    const listed = await http()
      .get('/api/v1/vendor-portal/requirements?pageSize=100')
      .set('Cookie', cookie)
      .expect(200);
    const seen = (listed.body as { items: { id: string }[] }).items.map(
      (r) => r.id,
    );
    expect(seen).toContain(a.requirement.id);
    expect(seen).not.toContain(b.requirement.id);
    await http()
      .get(`/api/v1/vendor-portal/requirements/${b.requirement.id}`)
      .set('Cookie', cookie)
      .expect(404);
  });

  it('deployments, shifts and tax regimes only reach people of the caller’s own agency', async () => {
    await post(a.boss, '/deployments', {
      userId: b.recruiter.id,
      clientId: a.client.id,
      site: 'Pune',
      startsOn: '2026-01-01',
    }).expect(404);

    const shiftBody = {
      name: `Allday ${randomUUID().slice(0, 8)}`,
      shiftStart: '00:00',
      shiftEnd: '23:59',
    };
    const shiftA = await post(a.boss, '/shifts', shiftBody);
    expect(shiftA.status, JSON.stringify(shiftA.body)).toBe(201);
    const shiftAId = (shiftA.body as { id: string }).id;
    shiftIds.push(shiftAId);
    // The same name in another agency is no clash.
    const shiftB = await post(b.boss, '/shifts', shiftBody);
    expect(shiftB.status, JSON.stringify(shiftB.body)).toBe(201);
    const shiftBId = (shiftB.body as { id: string }).id;
    shiftIds.push(shiftBId);
    const listedB = await get(b.boss, '/shifts?pageSize=100').expect(200);
    const idsB = (listedB.body as { items: { id: string }[] }).items.map(
      (x) => x.id,
    );
    expect(idsB).toContain(shiftBId);
    expect(idsB).not.toContain(shiftAId);
    await post(a.boss, `/shifts/${shiftAId}/assign`, {
      userIds: [b.recruiter.id],
    }).expect(404);
    await post(b.boss, `/shifts/${shiftAId}/assign`, {
      userIds: [b.recruiter.id],
    }).expect(404);
    await patch(b.boss, `/shifts/${shiftAId}`, { name: 'Hijacked' }).expect(
      404,
    );
    await post(b.boss, `/shifts/${shiftAId}/archive`, {}).expect(404);
    const assigned = await post(b.boss, `/shifts/${shiftBId}/assign`, {
      userIds: [b.recruiter.id],
    });
    expect(assigned.status, JSON.stringify(assigned.body)).toBeLessThan(300);

    await patch(a.boss, `/tax/people/${b.recruiter.id}`, {
      regime: 'OLD',
    }).expect(404);
    const q = encodeURIComponent(b.recruiter.email);
    const people = await get(a.boss, `/tax/people?q=${q}`).expect(200);
    expect((people.body as { total: number }).total).toBe(0);
    const own = await get(b.boss, `/tax/people?q=${q}`).expect(200);
    expect((own.body as { total: number }).total).toBe(1);

    // Each agency enters its own tax rules.
    const rules = {
      standardDeductionPaise: 5_000_000,
      rebateLimitPaise: 50_000_000,
      rebateMaxPaise: 1_250_000,
      cessBasisPoints: 777,
      slabs: [
        { fromPaise: 0, rateBasisPoints: 0 },
        { fromPaise: 30_000_000, rateBasisPoints: 500 },
      ],
    };
    const saved = await put(b.boss, '/tax/config/NEW', rules);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    type Regimes = { regimes: { regime: string; cessBasisPoints: number }[] };
    const cessOf = (body: unknown) =>
      (body as Regimes).regimes.find((r) => r.regime === 'NEW')
        ?.cessBasisPoints;
    expect(cessOf((await get(b.boss, '/tax/config').expect(200)).body)).toBe(
      777,
    );
    expect(
      cessOf((await get(a.boss, '/tax/config').expect(200)).body),
    ).not.toBe(777);
    const changes = await get(a.boss, '/tax/changes?pageSize=100').expect(200);
    expect(
      (changes.body as { items: { changedBy: { id: string } }[] }).items.map(
        (c) => c.changedBy.id,
      ),
    ).not.toContain(b.boss.id);
  });

  it('per-person deduction exceptions and their log stay inside the agency (T-1674)', async () => {
    // Inactive, so no payroll run in this file applies it.
    const componentId = randomUUID();
    const component = await prisma.deductionComponent.create({
      data: {
        id: componentId,
        seriesId: componentId,
        effectiveFrom: new Date('2000-01-01'),
        agencyId: otherAgencyId,
        name: `Beta loan ${run}`,
        kind: 'FLAT_PAISE',
        value: 10_000,
        active: false,
        createdById: b.boss.id,
      },
    });
    const made = await post(b.boss, '/deduction-overrides', {
      userId: b.recruiter.id,
      componentId: component.id,
      exempt: true,
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const overrideId = (made.body as { id: string }).id;
    type Rows = { items: { id: string; user: { id: string } }[] };

    const ownList = await get(b.boss, '/deduction-overrides?pageSize=100');
    expect((ownList.body as Rows).items.map((x) => x.id)).toContain(overrideId);
    const ownLog = await get(
      b.boss,
      '/deduction-overrides/changes?pageSize=100',
    );
    expect((ownLog.body as Rows).items.map((x) => x.user.id)).toContain(
      b.recruiter.id,
    );

    const list = await get(a.boss, '/deduction-overrides?pageSize=100');
    expect(list.status).toBe(200);
    expect((list.body as Rows).items.map((x) => x.id)).not.toContain(
      overrideId,
    );
    const byPerson = await get(
      a.boss,
      `/deduction-overrides?userId=${b.recruiter.id}`,
    ).expect(200);
    expect((byPerson.body as { total: number }).total).toBe(0);
    const log = await get(a.boss, '/deduction-overrides/changes?pageSize=100');
    expect(log.status).toBe(200);
    expect((log.body as Rows).items.map((x) => x.user.id)).not.toContain(
      b.recruiter.id,
    );

    await patch(a.boss, `/deduction-overrides/${overrideId}`, {
      exempt: false,
      kind: 'FLAT_PAISE',
      value: 1,
    }).expect(404);
    await post(a.boss, `/deduction-overrides/${overrideId}/archive`, {}).expect(
      404,
    );
    const kept = await prisma.deductionOverride.findUniqueOrThrow({
      where: { id: overrideId },
    });
    expect(kept).toMatchObject({ exempt: true, archivedAt: null });
  });

  it('a job can only be given to people of the caller’s own agency', async () => {
    await post(a.boss, `/requirements/${a.requirement.id}/assignments`, {
      userId: b.recruiter.id,
    }).expect(400);
  });

  it('a candidate’s phone and email are unique inside an agency, not across agencies', async () => {
    const shared = phone();
    const email = `deepa+${randomUUID()}@example.test`;
    const own = await post(a.recruiter, '/candidates', {
      name: 'Deepa',
      phone: shared,
      email,
    });
    expect(own.status, JSON.stringify(own.body)).toBe(201);
    candidateIds.push((own.body as { id: string }).id);
    // The other agency has nothing to warn about, and can add the same person.
    const check = await get(
      b.boss,
      `/candidates/duplicates?phone=${shared}&email=${encodeURIComponent(email)}`,
    ).expect(200);
    expect(check.body).toMatchObject({
      phoneTaken: false,
      emailTaken: false,
      matches: [],
    });
    const other = await post(b.recruiter, '/candidates', {
      name: 'Deepa',
      phone: shared,
      email,
    });
    expect(other.status, JSON.stringify(other.body)).toBe(201);
    candidateIds.push((other.body as { id: string }).id);
    // Inside one agency it is still a clash.
    await post(a.boss, '/candidates', { name: 'Deepa', phone: shared }).expect(
      409,
    );
    await post(b.boss, '/candidates', {
      name: 'Deepa',
      phone: phone(),
      email,
    }).expect(409);
    const row = await prisma.candidate.findUniqueOrThrow({
      where: { id: (other.body as { id: string }).id },
    });
    expect(row.agencyId).toBe(otherAgencyId);
  });

  it('privacy requests, their export and the review list stay inside the agency', async () => {
    const created = await post(
      b.boss,
      `/candidates/${b.candidate.id}/privacy-requests`,
      { kind: 'ACCESS' },
    );
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const requestId = (created.body as { id: string }).id;
    const idsOf = (body: unknown) =>
      (body as { items: { id: string }[] }).items.map((r) => r.id);
    const queueA = await get(a.boss, '/privacy/requests?pageSize=100').expect(
      200,
    );
    expect(idsOf(queueA.body)).not.toContain(requestId);
    const queueB = await get(b.boss, '/privacy/requests?pageSize=100').expect(
      200,
    );
    expect(idsOf(queueB.body)).toContain(requestId);
    await get(a.boss, `/privacy/requests/${requestId}/export`).expect(404);
    await post(a.boss, `/privacy/requests/${requestId}/complete`, {}).expect(
      404,
    );
    await post(a.boss, `/privacy/requests/${requestId}/reject`, {
      note: 'No',
    }).expect(404);
    await get(b.boss, `/privacy/requests/${requestId}/export`).expect(200);
  });

  it('webhook events and automation rules fire only inside the agency the event happened in', async () => {
    const integration = async (owner: TestUser) => {
      const row = await prisma.integration.create({
        data: {
          name: `Hook ${run} ${randomUUID().slice(0, 8)}`,
          targetUrl: 'https://example.test/hook',
          events: ['candidate.created'],
          secretCipher: 'x',
          secretHint: 'x',
          createdById: owner.id,
        },
      });
      integrationIds.push(row.id);
      return row;
    };
    const hookARow = await integration(a.boss);
    const hookA = hookARow.id;
    const hookB = (await integration(b.boss)).id;
    const deliveries = app.get(WebhookDeliveryService);
    await deliveries.emit(
      'candidate.created',
      { candidateId: a.candidate.id },
      a.boss.agencyId,
    );
    expect(
      await prisma.webhookDelivery.count({ where: { integrationId: hookA } }),
    ).toBe(1);
    expect(
      await prisma.webhookDelivery.count({ where: { integrationId: hookB } }),
    ).toBe(0);

    // The integrations page of one agency does not list, open or change the other's.
    const listed = await get(
      a.boss,
      `/integrations?q=${encodeURIComponent(hookARow.name)}&pageSize=100`,
    ).expect(200);
    const hookIds = (listed.body as { items: { id: string }[] }).items.map(
      (i) => i.id,
    );
    expect(hookIds).toContain(hookA);
    expect(hookIds).not.toContain(hookB);
    await get(a.boss, `/integrations/${hookB}/deliveries`).expect(404);
    await post(a.boss, `/integrations/${hookB}/pause`, {}).expect(404);

    // A rule made by one agency's Owner does not run on the other agency's events, and is not listed.
    const rule = await prisma.automationRule.create({
      data: {
        name: 'Deepa rule',
        event: 'submission.stage_changed',
        conditions: [],
        actions: [{ type: 'NOTIFY', userId: b.manager.id, text: 'Deepa' }],
        createdById: b.boss.id,
      },
    });
    ruleIds.push(rule.id);
    const subject = randomUUID();
    const runner = app.get(AutomationRunnerService);
    await runner.handle(
      'submission.stage_changed',
      { submissionId: subject, stage: 'DROPPED' },
      a.boss.agencyId,
    );
    expect(
      await prisma.automationRun.count({ where: { ruleId: rule.id } }),
    ).toBe(0);
    await runner.handle(
      'submission.stage_changed',
      { submissionId: subject, stage: 'DROPPED' },
      b.boss.agencyId,
    );
    expect(
      await prisma.automationRun.count({ where: { ruleId: rule.id } }),
    ).toBe(1);
    const rules = await get(a.boss, '/automation-rules?pageSize=100').expect(
      200,
    );
    expect(
      (rules.body as { items: { id: string }[] }).items.map((r) => r.id),
    ).not.toContain(rule.id);
    await post(a.boss, `/automation-rules/${rule.id}/archive`, {}).expect(404);
  });

  it('inAgency is the one tenant filter', () => {
    expect(inAgency(a.boss)).toEqual({ agencyId: BOOTSTRAP_AGENCY_ID });
  });
});
