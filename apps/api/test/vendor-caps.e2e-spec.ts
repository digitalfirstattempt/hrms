import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  PASSWORD,
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  acceptedAgreement,
  logInterested,
} from './helpers.js';

function randomPhone(): string {
  return `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-880 (F-147, D-246 to D-248): per-vendor caps on active jobs and open submissions per job,
// enforced for staff and portal submits through SubmissionsService.create, safe under parallel submits.
describe('Vendor submission caps (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  const clientIds: string[] = [];
  const requirementIds: string[] = [];
  const candidateIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const send = (
    method: 'post' | 'patch',
    cookie: string,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  let boss: TestUser;
  let manager: TestUser;
  let other: TestUser;
  const c: Record<string, string> = {};
  let clientId: string;

  async function vendor(
    label: string,
    caps: { maxActiveJobs?: number; maxOpenPerJob?: number } = {},
  ) {
    const row = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} ${label}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: manager.id,
        createdById: boss.id,
        agreementAcceptances: await acceptedAgreement(prisma, boss.id),
        ...caps,
      },
      select: { id: true },
    });
    vendorIds.push(row.id);
    return row.id;
  }
  async function job(title: string) {
    const row = await prisma.requirement.create({
      data: {
        clientId,
        title: `${title} ${run}`,
        createdById: manager.id,
        location: 'Surat',
        description: 'Deepa job',
      },
      select: { id: true },
    });
    requirementIds.push(row.id);
    return row.id;
  }
  async function candidate(vendorId: string) {
    const row = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: randomPhone(),
        ownerId: manager.id,
        vendorId,
        vendorConsentAt: new Date(),
      },
      select: { id: true },
    });
    candidateIds.push(row.id);
    await logInterested(prisma, row.id);
    return row.id;
  }
  const submit = (cookie: string, candidateId: string, requirementId: string) =>
    send('post', cookie, '/submissions', { candidateId, requirementId });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    other = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.other = await sessionFor(other);
    c.tl = await sessionFor(tl);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} Textiles`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientId = client.id;
    clientIds.push(clientId);
  });

  afterAll(async () => {
    const subs = await prisma.submission.findMany({
      where: { candidateId: { in: candidateIds } },
      select: { id: true },
    });
    const ids = subs.map((s) => s.id);
    await prisma.prescreenAnswer.deleteMany({
      where: { submissionId: { in: ids } },
    });
    await prisma.submissionStageChange.deleteMany({
      where: { submissionId: { in: ids } },
    });
    await prisma.submission.deleteMany({ where: { id: { in: ids } } });
    await prisma.candidateContact.deleteMany({
      where: { candidate: { id: { in: candidateIds } } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorAgreementAcceptance.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.requirement.deleteMany({
      where: { id: { in: requirementIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('no caps means no limit', async () => {
    const v = await vendor('Free');
    const r = await job('Free job');
    for (let i = 0; i < 4; i++) {
      await submit(c.manager, await candidate(v), r).expect(201);
    }
  });

  it('refuses a submission over the per-job cap with 409, and frees the slot when one closes', async () => {
    const v = await vendor('PerJob', { maxOpenPerJob: 2 });
    const r = await job('Per job');
    const first = await submit(c.manager, await candidate(v), r).expect(201);
    await submit(c.manager, await candidate(v), r).expect(201);
    const refused = await submit(c.manager, await candidate(v), r);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain('Limit reached');
    expect(refused.body.message).toContain('limit 2');
    await prisma.submission.update({
      where: { id: first.body.id },
      data: { stage: 'DROPPED' },
    });
    await submit(c.manager, await candidate(v), r).expect(201);
  });

  it('refuses a new job over the active-job cap, but not more candidates on a job already active', async () => {
    const v = await vendor('Active', { maxActiveJobs: 1 });
    const a = await job('Active A');
    const b = await job('Active B');
    await submit(c.manager, await candidate(v), a).expect(201);
    await submit(c.manager, await candidate(v), a).expect(201);
    const refused = await submit(c.manager, await candidate(v), b);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain('open submissions on 1 job');
  });

  it('a closed job does not hold an active-job slot', async () => {
    const v = await vendor('Closed', { maxActiveJobs: 1 });
    const a = await job('Closed A');
    const b = await job('Closed B');
    await submit(c.manager, await candidate(v), a).expect(201);
    await prisma.requirement.update({
      where: { id: a },
      data: { status: 'CLOSED' },
    });
    await submit(c.manager, await candidate(v), b).expect(201);
  });

  it('an on-hold job keeps its active-job slot', async () => {
    const v = await vendor('Hold', { maxActiveJobs: 1 });
    const a = await job('Hold A');
    const b = await job('Hold B');
    await submit(c.manager, await candidate(v), a).expect(201);
    await prisma.requirement.update({
      where: { id: a },
      data: { status: 'ON_HOLD' },
    });
    const refused = await submit(c.manager, await candidate(v), b);
    expect(refused.status).toBe(409);
  });

  it('parallel submits never pass the cap', async () => {
    const v = await vendor('Race', { maxOpenPerJob: 1 });
    const r = await job('Race job');
    const ids = await Promise.all(
      Array.from({ length: 6 }, () => candidate(v)),
    );
    const results = await Promise.all(
      ids.map((id) => submit(c.manager, id, r)),
    );
    const codes = results.map((x) => x.status).sort();
    expect(codes).toEqual([201, 409, 409, 409, 409, 409]);
    const open = await prisma.submission.count({
      where: { requirementId: r, candidate: { vendorId: v } },
    });
    expect(open).toBe(1);
  });

  it('a candidate staff added themselves is not limited', async () => {
    const r = await job('Staff job');
    const own = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: randomPhone(),
        ownerId: manager.id,
      },
      select: { id: true },
    });
    candidateIds.push(own.id);
    await logInterested(prisma, own.id);
    await submit(c.manager, own.id, r).expect(201);
  });

  it('the Owner and the vendor’s Manager set the caps; others cannot; usage is shown', async () => {
    const v = await vendor('Set');
    const r = await job('Set job');
    await submit(c.manager, await candidate(v), r).expect(201);
    const set = await send('patch', c.manager, `/vendors/${v}`, {
      maxActiveJobs: 3,
      maxOpenPerJob: 5,
    });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect(set.body).toMatchObject({ maxActiveJobs: 3, maxOpenPerJob: 5 });
    await send('patch', c.boss, `/vendors/${v}`, { maxOpenPerJob: 7 }).expect(
      200,
    );
    await send('patch', c.other, `/vendors/${v}`, { maxOpenPerJob: 1 }).expect(
      404,
    );
    await send('patch', c.tl, `/vendors/${v}`, { maxOpenPerJob: 1 }).expect(
      403,
    );
    await send('patch', c.boss, `/vendors/${v}`, { maxOpenPerJob: 0 }).expect(
      400,
    );
    await send('patch', c.boss, `/vendors/${v}`, {
      maxActiveJobs: 1001,
    }).expect(400);
    const caps = await get(c.manager, `/vendors/${v}/caps`).expect(200);
    expect(caps.body).toMatchObject({
      maxActiveJobs: 3,
      maxOpenPerJob: 7,
      activeJobs: 1,
      jobs: [{ requirementId: r, openSubmissions: 1 }],
    });
    await get(c.other, `/vendors/${v}/caps`).expect(404);
    await send('patch', c.boss, `/vendors/${v}`, {
      maxOpenPerJob: null,
    }).expect(200);
    const cleared = await get(c.boss, `/vendors/${v}/caps`).expect(200);
    expect(cleared.body.maxOpenPerJob).toBeNull();
  });

  it('the vendor sees its own caps and usage in the portal', async () => {
    const v = await vendor('Portal', { maxOpenPerJob: 4 });
    const r = await job('Portal job');
    await submit(c.manager, await candidate(v), r).expect(201);
    const email = `deepa.vendor.${randomUUID().slice(0, 8)}@agency.test`;
    await send('post', c.boss, `/vendors/${v}/login`, {
      email,
      password: PASSWORD,
    });
    const login = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: PASSWORD })
      .expect(200);
    const cookie = (login.headers['set-cookie'] as unknown as string[])
      .find((h) => h.startsWith('fa_vendor_session='))!
      .split(';')[0];
    const res = await get(cookie, '/vendor-portal/submissions/limits').expect(
      200,
    );
    expect(res.body).toMatchObject({
      maxActiveJobs: null,
      maxOpenPerJob: 4,
      activeJobs: 1,
      jobs: [{ requirementId: r, openSubmissions: 1 }],
    });
    await get(c.manager, '/vendor-portal/submissions/limits').expect(401);
  });
});
