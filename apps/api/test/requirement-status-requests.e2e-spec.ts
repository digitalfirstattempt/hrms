import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

// T-1734 (Excel FLOW-017, D-1734): a Manager asks to put a requirement On hold or Close it, with a reason; the
// status moves only when the Owner approves. The requests are the history.
describe('Requirement hold and close approval (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const clientIds: string[] = [];
  const requirementIds: string[] = [];
  const c: Record<string, string> = {};
  let boss: TestUser;
  let manager: TestUser;
  let other: TestUser;
  let recruiter: TestUser;
  let clientId: string;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const patch = (cookie: string, path: string, body: object) =>
    http()
      .patch(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function make(title: string) {
    const row = await prisma.requirement.create({
      data: {
        clientId,
        title: `${title} ${run}`,
        createdById: manager.id,
      },
      select: { id: true },
    });
    requirementIds.push(row.id);
    return row.id;
  }
  const statusOf = async (id: string) =>
    (await prisma.requirement.findUniqueOrThrow({ where: { id } })).status;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    other = await createDeepa('MANAGER', boss.id);
    recruiter = await createDeepa('RECRUITER', manager.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.other = await sessionFor(other);
    c.recruiter = await sessionFor(recruiter);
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
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.requirementStatusRequest.deleteMany({
      where: { requirementId: { in: requirementIds } },
    });
    await prisma.requirementChange.deleteMany({
      where: { requirementId: { in: requirementIds } },
    });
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

  it('a Manager cannot put a requirement on hold or close it directly, but may reopen', async () => {
    const id = await make('Direct');
    await patch(c.manager, `/requirements/${id}`, {
      status: 'ON_HOLD',
    }).expect(403);
    await patch(c.manager, `/requirements/${id}`, { status: 'CLOSED' }).expect(
      403,
    );
    expect(await statusOf(id)).toBe('OPEN');
    // The Owner still changes it directly, then the Manager reopens it.
    await patch(c.boss, `/requirements/${id}`, { status: 'ON_HOLD' }).expect(
      200,
    );
    await patch(c.manager, `/requirements/${id}`, { status: 'OPEN' }).expect(
      200,
    );
    expect(await statusOf(id)).toBe('OPEN');
  });

  it('a request needs a reason and a valid status; the Owner and other roles cannot ask', async () => {
    const id = await make('Validate');
    const path = `/requirements/${id}/status-requests`;
    await post(c.manager, path, { status: 'ON_HOLD' }).expect(400);
    await post(c.manager, path, { status: 'ON_HOLD', reason: '  ' }).expect(
      400,
    );
    await post(c.manager, path, { status: 'OPEN', reason: 'why' }).expect(400);
    await post(c.boss, path, { status: 'ON_HOLD', reason: 'why' }).expect(400);
    await post(c.recruiter, path, { status: 'ON_HOLD', reason: 'why' }).expect(
      403,
    );
    // A Manager of another client's job gets a 404, not a hint it exists.
    await post(c.other, path, { status: 'ON_HOLD', reason: 'why' }).expect(404);
    expect(
      await prisma.requirementStatusRequest.count({
        where: { requirementId: id },
      }),
    ).toBe(0);
  });

  it('a request keeps the job open until the Owner approves, then the history lists request, reason and decision', async () => {
    const id = await make('Hold');
    const path = `/requirements/${id}/status-requests`;
    const asked = await post(c.manager, path, {
      status: 'ON_HOLD',
      reason: 'Client paused hiring',
    }).expect(201);
    expect(asked.body).toMatchObject({
      requestedStatus: 'ON_HOLD',
      reason: 'Client paused hiring',
      status: 'PENDING',
      requestedBy: { id: manager.id, role: 'MANAGER' },
      decidedBy: null,
    });
    expect(await statusOf(id)).toBe('OPEN');
    const notes = await prisma.notification.findMany({
      where: { userId: boss.id, kind: 'REQUIREMENT_APPROVAL_ASKED' },
    });
    expect(notes.some((n) => n.message.includes('Client paused hiring'))).toBe(
      true,
    );

    // One at a time.
    await post(c.manager, path, {
      status: 'CLOSED',
      reason: 'Second',
    }).expect(409);
    // Only the Owner decides.
    await post(c.manager, `${path}/${asked.body.id}/approve`).expect(403);
    await post(c.other, `${path}/${asked.body.id}/approve`).expect(403);
    expect(await statusOf(id)).toBe('OPEN');

    const approved = await post(
      c.boss,
      `${path}/${asked.body.id}/approve`,
    ).expect(200);
    expect(approved.body).toMatchObject({
      status: 'APPROVED',
      decidedBy: { id: boss.id },
    });
    expect(await statusOf(id)).toBe('ON_HOLD');
    // Deciding twice is a 409.
    await post(c.boss, `${path}/${asked.body.id}/approve`).expect(409);

    const log = await prisma.requirementChange.findMany({
      where: { requirementId: id },
    });
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      fromStatus: 'OPEN',
      toStatus: 'ON_HOLD',
      changedById: boss.id,
    });
    const told = await prisma.notification.findMany({
      where: { userId: manager.id, kind: 'REQUIREMENT_APPROVAL_DECIDED' },
    });
    expect(told.some((n) => n.message.includes('approved'))).toBe(true);

    const history = await get(c.manager, path).expect(200);
    expect(history.body).toMatchObject({ total: 1 });
    expect(history.body.items[0]).toMatchObject({
      status: 'APPROVED',
      reason: 'Client paused hiring',
      decidedAt: expect.any(String),
    });
    // Out of scope: 404, not an empty page.
    await get(c.other, path).expect(404);
  });

  it('a rejected request leaves the status, keeps the reason in the history and lets the Manager ask again', async () => {
    const id = await make('Reject');
    const path = `/requirements/${id}/status-requests`;
    const asked = await post(c.manager, path, {
      status: 'CLOSED',
      reason: 'Done hiring',
    }).expect(201);
    await post(c.boss, `${path}/${asked.body.id}/reject`, {}).expect(400);
    await post(c.manager, `${path}/${asked.body.id}/reject`, {
      reason: 'No',
    }).expect(403);
    await post(c.boss, `${path}/${asked.body.id}/reject`, {
      reason: 'Still hiring for two',
    }).expect(200);
    expect(await statusOf(id)).toBe('OPEN');
    expect(
      await prisma.requirementChange.count({ where: { requirementId: id } }),
    ).toBe(0);
    await post(c.manager, path, {
      status: 'CLOSED',
      reason: 'Done hiring, final',
    }).expect(201);
    const history = await get(c.boss, path).expect(200);
    expect(history.body.total).toBe(2);
    expect(history.body.items[1]).toMatchObject({
      status: 'REJECTED',
      decisionNote: 'Still hiring for two',
    });
  });

  it('only the person who asked cancels a waiting request', async () => {
    const id = await make('Cancel');
    const path = `/requirements/${id}/status-requests`;
    const asked = await post(c.manager, path, {
      status: 'ON_HOLD',
      reason: 'Maybe',
    }).expect(201);
    await post(c.boss, `${path}/${asked.body.id}/cancel`).expect(403);
    await post(c.manager, `${path}/${asked.body.id}/cancel`).expect(200);
    await post(c.boss, `${path}/${asked.body.id}/approve`).expect(409);
    expect(await statusOf(id)).toBe('OPEN');
  });
});
