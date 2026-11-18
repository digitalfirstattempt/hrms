import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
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
  let agencyId: string;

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
    // A private agency (T-1932, as T-963): a request tells every Owner of the agency, so in the shared one an Owner
    // another spec deletes mid-request broke the notice insert (a foreign-key 409).
    agencyId = (
      await prisma.agency.create({
        data: { name: `Deepa Job Status ${randomUUID().slice(0, 8)}` },
      })
    ).id;
    boss = await createDeepa('BOSS', null, { agencyId });
    manager = await createDeepa('MANAGER', boss.id, { agencyId });
    other = await createDeepa('MANAGER', boss.id, { agencyId });
    recruiter = await createDeepa('RECRUITER', manager.id, { agencyId });
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.other = await sessionFor(other);
    c.recruiter = await sessionFor(recruiter);
    const client = await prisma.client.create({
      data: {
        // A requirement needs an approved client (T-2052, D-2171).
        approvalStatus: 'APPROVED',
        agencyId,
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
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.deleteMany({ where: { id: agencyId } });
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

  it('a Manager cannot create a requirement already On hold or Closed; the Owner can, and Open is fine', async () => {
    const body = (status: string) => ({
      clientId,
      title: `Created ${status} ${run}`,
      openings: 1,
      status,
    });
    await post(c.manager, '/requirements', body('ON_HOLD')).expect(403);
    await post(c.manager, '/requirements', body('CLOSED')).expect(403);
    expect(
      await prisma.requirement.count({
        where: { title: { startsWith: 'Created ', endsWith: run } },
      }),
    ).toBe(0);
    for (const [who, status] of [
      ['manager', 'OPEN'],
      ['boss', 'ON_HOLD'],
    ] as const) {
      const made = await post(c[who], '/requirements', body(status)).expect(
        201,
      );
      requirementIds.push(made.body.id);
      expect(made.body.status).toBe(status);
    }
  });

  it('only a Manager asks: a Recruiter, a Manager of another client and the Owner are refused', async () => {
    const id = await make('WhoAsks');
    const path = `/requirements/${id}/status-requests`;
    await post(c.recruiter, path, { status: 'CLOSED', reason: 'x' }).expect(
      403,
    );
    await post(c.other, path, { status: 'CLOSED', reason: 'x' }).expect(404);
    await post(c.boss, path, { status: 'CLOSED', reason: 'x' }).expect(400);
    expect(
      await prisma.requirementStatusRequest.count({
        where: { requirementId: id },
      }),
    ).toBe(0);
    await post(c.manager, path, { status: 'CLOSED', reason: 'x' }).expect(201);
  });

  it('an approved hold moves the openings into the on-hold count of the vacancy inventory', async () => {
    const other2 = await createDeepa('MANAGER', boss.id, { agencyId });
    const cookie = await sessionFor(other2);
    const own = await prisma.client.create({
      data: {
        // A requirement needs an approved client (T-2052, D-2171).
        approvalStatus: 'APPROVED',
        agencyId,
        name: `Deepa ${run} Inventory`,
        managerId: other2.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientIds.push(own.id);
    const job = await prisma.requirement.create({
      data: {
        clientId: own.id,
        title: `Inventory ${run}`,
        openings: 3,
        createdById: other2.id,
      },
      select: { id: true },
    });
    requirementIds.push(job.id);
    const totals = async () =>
      (
        await get(cookie, `/requirements/inventory?clientId=${own.id}`).expect(
          200,
        )
      ).body.totals;
    expect(await totals()).toMatchObject({ open: 3, onHold: 0, cancelled: 0 });

    const path = `/requirements/${job.id}/status-requests`;
    const asked = await post(cookie, path, {
      status: 'ON_HOLD',
      reason: 'Client paused hiring',
    }).expect(201);
    // Waiting does not move the inventory.
    expect(await totals()).toMatchObject({ open: 3, onHold: 0 });
    await post(c.boss, `${path}/${asked.body.id}/approve`).expect(200);
    expect(await totals()).toMatchObject({ open: 0, onHold: 3, openings: 3 });

    const closed = await post(cookie, path, {
      status: 'CLOSED',
      reason: 'Hiring done',
    }).expect(201);
    await post(c.boss, `${path}/${closed.body.id}/approve`).expect(200);
    expect(await totals()).toMatchObject({ onHold: 0, cancelled: 3 });
  });

  it('an approval hands the status to a person: autoStatusAt is cleared and the filled rule never reopens it', async () => {
    const row = await prisma.requirement.create({
      data: {
        clientId,
        title: `AutoHeld ${run}`,
        openings: 1,
        status: 'ON_HOLD',
        filledRule: 'HOLD',
        autoReopen: true,
        autoStatusAt: new Date(),
        createdById: manager.id,
      },
      select: { id: true },
    });
    requirementIds.push(row.id);
    const path = `/requirements/${row.id}/status-requests`;
    const asked = await post(c.manager, path, {
      status: 'CLOSED',
      reason: 'Position cancelled',
    }).expect(201);
    await post(c.boss, `${path}/${asked.body.id}/approve`).expect(200);
    const after = await prisma.requirement.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(after).toMatchObject({ status: 'CLOSED', autoStatusAt: null });
    // Nobody is Joined, so the rule would reopen a job it closed itself; an edit of openings runs it.
    await patch(c.manager, `/requirements/${row.id}`, { openings: 2 }).expect(
      200,
    );
    expect(await statusOf(row.id)).toBe('CLOSED');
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
