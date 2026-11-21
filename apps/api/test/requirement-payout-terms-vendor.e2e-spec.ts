import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  PASSWORD,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

// T-1791 (Excel FLOW-015, FLOW-016): a vendor reads its own payout term on a shared job, and no
// recruiter-facing response carries the client's rate or another person's term.
describe('Requirement payout terms: vendor view and no leakage (e2e, T-1791)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  const clientIds: string[] = [];
  const http = () => request(app.getHttpServer());
  const staff = (
    method: 'get' | 'put' | 'post',
    cookie: string,
    path: string,
    body?: object,
  ) => {
    const r = http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch');
    return body ? r.send(body) : r;
  };
  const portal = (cookie: string, path: string) =>
    http().get(`/api/v1/vendor-portal${path}`).set('Cookie', cookie);

  async function vendorLogin(email: string) {
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header
      .find((h) => h.startsWith('fa_vendor_session='))!
      .split(';')[0];
  }

  async function setup() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} Traders`,
        managerId: manager.id,
        createdById: manager.id,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: `Telecaller ${run}`,
        openings: 2,
        feePaise: 2_000_000,
        createdById: manager.id,
      },
      select: { id: true },
    });
    await prisma.requirementAssignment.create({
      data: {
        requirementId: requirement.id,
        userId: rec.id,
        assignedById: manager.id,
      },
    });
    const bossCookie = await sessionFor(boss);
    const managerCookie = await sessionFor(manager);
    const makeVendor = async (label: string) => {
      const v = await prisma.vendor.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa ${run} ${label}`,
          city: 'Pune',
          contactName: 'Deepa',
          contactPhone: `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`,
          ownerId: manager.id,
          createdById: boss.id,
        },
        select: { id: true },
      });
      vendorIds.push(v.id);
      const email = `deepa.${randomUUID().slice(0, 8)}@agency.test`;
      await staff('post', bossCookie, `/vendors/${v.id}/login`, {
        email,
        password: PASSWORD,
      }).expect(201);
      return { id: v.id, cookie: await vendorLogin(email) };
    };
    const mine = await makeVendor('Mine');
    const theirs = await makeVendor('Theirs');
    for (const v of [mine, theirs]) {
      await prisma.vendorRequirement.create({
        data: {
          vendorId: v.id,
          requirementId: requirement.id,
          assignedById: manager.id,
        },
      });
    }
    return {
      requirementId: requirement.id,
      managerCookie,
      recCookie: await sessionFor(rec),
      accountsCookie: await sessionFor(accounts),
      mine,
      theirs,
    };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const where = { requirement: { clientId: { in: clientIds } } };
    await prisma.requirementPayoutTermChange.deleteMany({ where });
    await prisma.requirementPayoutTerm.deleteMany({ where });
    await prisma.vendorRequirement.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.requirementAssignmentChange.deleteMany({ where });
    await prisma.requirementAssignment.deleteMany({ where });
    await prisma.requirement.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    await prisma.vendorSeatEvent.deleteMany({
      where: { seat: { vendorId: { in: vendorIds } } },
    });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('a vendor reads only its own term; no term is 404; a staff session is 401', async () => {
    const s = await setup();
    const path = `/requirements/${s.requirementId}/payout-term`;
    await portal(s.mine.cookie, path).expect(404);
    await staff(
      'put',
      s.managerCookie,
      `/requirements/${s.requirementId}/vendors/${s.mine.id}/payout-term`,
      { kind: 'FLAT_PER_JOINING', amountPaise: 300000 },
    ).expect(200);
    await staff(
      'put',
      s.managerCookie,
      `/requirements/${s.requirementId}/vendors/${s.theirs.id}/payout-term`,
      { kind: 'PERCENT_OF_REVENUE', basisPoints: 500 },
    ).expect(200);

    const own = await portal(s.mine.cookie, path).expect(200);
    expect(own.body).toMatchObject({
      kind: 'FLAT_PER_JOINING',
      amountPaise: 300000,
      basisPoints: null,
    });
    expect(Object.keys(own.body).sort()).toEqual(
      [
        'amountPaise',
        'basisPoints',
        'kind',
        'replacementDays',
        'slabs',
        'updatedAt',
      ].sort(),
    );
    const other = await portal(s.theirs.cookie, path).expect(200);
    expect(other.body).toMatchObject({ kind: 'PERCENT_OF_REVENUE' });
    await http()
      .get(`/api/v1/vendor-portal${path}`)
      .set('Cookie', s.managerCookie)
      .expect(401);
  });

  it('a job not shared with the vendor is 404, and a recruiter seat is 403', async () => {
    const s = await setup();
    const path = `/requirements/${s.requirementId}/payout-term`;
    await prisma.vendorRequirement.deleteMany({
      where: { vendorId: s.theirs.id },
    });
    await portal(s.theirs.cookie, path).expect(404);

    const email = `seat.${randomUUID().slice(0, 8)}@agency.test`;
    await http()
      .post('/api/v1/vendor-portal/seats')
      .set('Cookie', s.mine.cookie)
      .set('X-Requested-With', 'fetch')
      .send({ name: 'Deepa Seat', email, password: PASSWORD })
      .expect(201);
    await portal(await vendorLogin(email), path).expect(403);
  });

  it('Accounts cannot read terms, and no recruiter-facing response carries the client rate', async () => {
    const s = await setup();
    await staff(
      'put',
      s.managerCookie,
      `/requirements/${s.requirementId}/payout-terms/same`,
      { kind: 'FLAT_PER_JOINING', amountPaise: 700000, applyTo: 'ALL' },
    ).expect(200);
    // Accounts have no requirement scope today (T-1794 waits on an Owner decision): a refusal, not a leak.
    const acc = await staff(
      'get',
      s.accountsCookie,
      `/requirements/${s.requirementId}/payout-terms`,
    );
    expect([403, 404]).toContain(acc.status);
    expect(acc.body.items).toBeUndefined();

    const list = await staff('get', s.recCookie, '/requirements').expect(200);
    const row = list.body.items.find(
      (r: { id: string }) => r.id === s.requirementId,
    );
    expect(row).toBeDefined();
    expect(row).not.toHaveProperty('feePaise');
    expect(row).not.toHaveProperty('feePercentBp');
    const terms = await staff(
      'get',
      s.recCookie,
      `/requirements/${s.requirementId}/payout-terms`,
    ).expect(200);
    expect(JSON.stringify(terms.body)).not.toContain('2000000');

    const job = await portal(
      s.mine.cookie,
      `/requirements/${s.requirementId}`,
    ).expect(200);
    expect(job.body).not.toHaveProperty('feePaise');
    expect(job.body).not.toHaveProperty('client');
  });
});
