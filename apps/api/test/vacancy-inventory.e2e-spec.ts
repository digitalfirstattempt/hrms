import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  type TestUser,
} from './helpers.js';

type Job = { id: string; status: string };
type Counts = {
  jobs: number;
  openings: number;
  open: number;
  filled: number;
  onHold: number;
  cancelled: number;
};
type Inventory = {
  items: ({ client: { id: string; name: string } } & Counts)[];
  total: number;
  page: number;
  pageSize: number;
  totals: Counts;
};

// T-838 (D-195): vacancies by state from each requirement's status, openings and Joined candidates.
describe('Vacancy inventory (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());
  const get = async (user: TestUser, path: string) =>
    http()
      .get(`/api/v1${path}`)
      .set('Cookie', await sessionFor(user));
  const send = async (
    method: 'post' | 'patch',
    user: TestUser,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    const client = await prisma.client.create({
      data: {
        // A requirement needs an approved client (T-2052, D-2171).
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    return { boss, manager, tl, recruiter, clientId: client.id };
  }

  async function job(
    o: Awaited<ReturnType<typeof org>>,
    body: object,
  ): Promise<Job> {
    // Starting On hold or Closed is the Owner's call (T-1734), so the Owner creates those.
    const res = await send(
      'post',
      'status' in body ? o.boss : o.manager,
      '/requirements',
      {
        clientId: o.clientId,
        title: `Telecaller ${randomUUID().slice(0, 8)}`,
        openings: 2,
        ...body,
      },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    await prisma.requirementAssignment.create({
      data: {
        requirementId: res.body.id,
        userId: o.recruiter.id,
        assignedById: o.manager.id,
      },
    });
    return res.body;
  }

  /** A candidate of the recruiter at Selected on the job. */
  async function selected(o: Awaited<ReturnType<typeof org>>, id: string) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${randomUUID().slice(0, 8)}`,
        phone: `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`,
        ownerId: o.recruiter.id,
      },
      select: { id: true },
    });
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId: id,
        ownerId: o.recruiter.id,
        stage: 'SELECTED',
        stageChanges: {
          create: { toStage: 'SELECTED', changedById: o.manager.id },
        },
      },
      select: { id: true },
    });
    await prisma.joining.create({
      data: {
        submissionId: submission.id,
        joiningDate: new Date('2031-03-03'),
        createdById: o.manager.id,
      },
    });
    return submission.id;
  }

  /** A live submission at Joined on the job. */
  async function joined(
    o: Awaited<ReturnType<typeof org>>,
    requirementId: string,
  ) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${randomUUID().slice(0, 8)}`,
        phone: `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`,
        ownerId: o.recruiter.id,
      },
      select: { id: true },
    });
    await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId,
        ownerId: o.recruiter.id,
        stage: 'JOINED',
        stageChanges: {
          create: { toStage: 'JOINED', changedById: o.manager.id },
        },
      },
    });
  }

  const inventory = async (user: TestUser, query = '') =>
    get(user, `/requirements/inventory${query}`);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.stageRequestStatusChange.deleteMany({
      where: { request: { submission: mine } },
    });
    await prisma.stageChangeRequest.deleteMany({ where: { submission: mine } });
    await prisma.joining.deleteMany({ where: { submission: mine } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: mine },
    });
    await prisma.submission.deleteMany({ where: mine });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.requirementChange.deleteMany({
      where: { requirement: { createdById: { in: userIds } } },
    });
    await prisma.requirementAssignment.deleteMany({
      where: { requirement: { createdById: { in: userIds } } },
    });
    await prisma.requirement.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.client.deleteMany({ where: { managerId: { in: userIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role },
      });
    }
    await app.close();
  });

  it('splits openings into filled, open, on hold and cancelled', async () => {
    const o = await org();
    const open = await job(o, { openings: 3 });
    const hold = await job(o, { openings: 2, status: 'ON_HOLD' });
    const done = await job(o, { openings: 2, status: 'CLOSED' });
    const dropped = await job(o, { openings: 4, status: 'CLOSED' });
    await joined(o, open.id);
    await joined(o, done.id);
    await joined(o, done.id);
    await joined(o, dropped.id);
    expect(hold.status).toBe('ON_HOLD');

    const res = await inventory(o.manager);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as Inventory;
    const expected = {
      jobs: 4,
      openings: 11,
      open: 2,
      filled: 4,
      onHold: 2,
      cancelled: 3,
    };
    expect(body.totals).toEqual(expected);
    expect(body.total).toBe(1);
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      client: { id: o.clientId },
      ...expected,
    });
  });

  it('leaves archived requirements out and caps filled at the openings', async () => {
    const o = await org();
    const gone = await job(o, { openings: 5 });
    const full = await job(o, { openings: 1 });
    await joined(o, full.id);
    await joined(o, full.id);
    const archived = await send(
      'post',
      o.manager,
      `/requirements/${gone.id}/archive`,
    );
    expect(archived.status).toBe(200);
    const body = (await inventory(o.manager)).body as Inventory;
    expect(body.totals).toEqual({
      jobs: 1,
      openings: 1,
      open: 0,
      filled: 1,
      onHold: 0,
      cancelled: 0,
    });
  });

  it('follows data scope and role', async () => {
    const o = await org();
    const other = await org();
    const mine = await job(o, { openings: 3 });
    await job(o, { openings: 2 });
    await job(other, { openings: 7 });
    await prisma.requirementAssignment.deleteMany({
      where: { requirementId: { not: mine.id }, userId: o.recruiter.id },
    });
    const asRecruiter = (await inventory(o.recruiter)).body as Inventory;
    expect(asRecruiter.totals).toMatchObject({ jobs: 1, openings: 3, open: 3 });
    const asManager = (await inventory(o.manager)).body as Inventory;
    expect(asManager.totals).toMatchObject({ jobs: 2, openings: 5 });
    const asBoss = (await inventory(o.boss)).body as Inventory;
    expect(asBoss.totals.openings).toBeGreaterThanOrEqual(12);
    const accounts = await createDeepa('ACCOUNTS', o.boss.id);
    expect((await inventory(accounts)).status).toBe(403);
    const anon = await http().get('/api/v1/requirements/inventory');
    expect(anon.status).toBe(401);
  });

  it('pages clients by name, filters by client and validates input', async () => {
    const o = await org();
    const second = await prisma.client.create({
      data: {
        // A requirement needs an approved client (T-2052, D-2171).
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Mills ${randomUUID().slice(0, 8)}`,
        managerId: o.manager.id,
        createdById: o.boss.id,
      },
      select: { id: true },
    });
    await job(o, { openings: 1 });
    await send('post', o.manager, '/requirements', {
      clientId: second.id,
      title: 'Operator',
      openings: 2,
    });
    const first = (await inventory(o.manager, '?pageSize=1')).body as Inventory;
    expect(first.total).toBe(2);
    expect(first.items).toHaveLength(1);
    expect(first.totals.openings).toBe(3);
    const next = (await inventory(o.manager, '?pageSize=1&page=2'))
      .body as Inventory;
    expect(next.items).toHaveLength(1);
    expect(next.items[0]?.client.id).not.toBe(first.items[0]?.client.id);
    const one = (await inventory(o.manager, `?clientId=${second.id}`))
      .body as Inventory;
    expect(one.totals.openings).toBe(2);
    expect(one.total).toBe(1);
    expect((await inventory(o.manager, '?clientId=nope')).status).toBe(400);
  });
});
