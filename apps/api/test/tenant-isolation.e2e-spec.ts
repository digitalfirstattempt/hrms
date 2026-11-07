import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { BOOTSTRAP_AGENCY_ID, inAgency } from './../src/common/agency.js';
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
        title: `${label} job`,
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
        name: `${label} Deepa`,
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
        `/clients?q=${encodeURIComponent('Textiles')}&pageSize=100`,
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
    const vendors = await get(a.boss, '/vendors?pageSize=100').expect(200);
    const vendorIdsSeen = (
      vendors.body as { items: { id: string }[] }
    ).items.map((v) => v.id);
    expect(vendorIdsSeen).toContain(a.vendor.id);
    expect(vendorIdsSeen).not.toContain(b.vendor.id);
    await get(a.boss, `/vendors/${b.vendor.id}`).expect(404);

    const candidates = await get(a.boss, '/candidates?pageSize=100').expect(
      200,
    );
    const candidateIdsSeen = (
      candidates.body as { items: { id: string }[] }
    ).items.map((c) => c.id);
    expect(candidateIdsSeen).toContain(a.candidate.id);
    expect(candidateIdsSeen).not.toContain(b.candidate.id);
    await get(a.boss, `/candidates/${b.candidate.id}`).expect(404);

    const people = await get(a.recruiter, '/employees?pageSize=100').expect(
      200,
    );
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
    const listed = await get(a.boss, '/requirements?pageSize=100').expect(200);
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

  it('inAgency is the one tenant filter', () => {
    expect(inAgency(a.boss)).toEqual({ agencyId: BOOTSTRAP_AGENCY_ID });
  });
});
