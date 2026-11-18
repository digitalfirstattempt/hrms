import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

type RequestBody = {
  id: string;
  fromDays: number | null;
  toDays: number | null;
  status: string;
  decisionNote: string | null;
  decidedBy: { id: string } | null;
};

// T-1746 (D-2360, Excel FLOW-043): a Team Lead's change of a JD's replacement days waits for the client's Manager or
// the Owner; Owner and Manager edits apply directly with a change-log row.
describe('Requirement replacement days override (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let clientId: string;
  let requirementId: string;
  const c: Record<string, string> = {};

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
  const base = () => `/requirements/${requirementId}/replacement-days-requests`;
  const days = async () =>
    (
      await prisma.requirement.findUniqueOrThrow({
        where: { id: requirementId },
        select: { replacementDays: true },
      })
    ).replacementDays;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.otherManager = await sessionFor(otherManager);
    c.tl = await sessionFor(tl);
    c.recruiter = await sessionFor(recruiter);
    clientId = (
      await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa ${run} Foods`,
          managerId: manager.id,
          createdById: boss.id,
          approvalStatus: 'APPROVED',
          replacementDeadlineDays: 5,
        },
        select: { id: true },
      })
    ).id;
    requirementId = (
      await prisma.requirement.create({
        data: {
          clientId,
          title: `Packer ${run}`,
          createdById: manager.id,
          approvalStatus: 'APPROVED',
          replacementDays: 15,
          assignments: {
            create: [
              { userId: tl.id, assignedById: manager.id },
              { userId: recruiter.id, assignedById: manager.id },
            ],
          },
        },
        select: { id: true },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.requirementReplacementDaysRequest.deleteMany({
      where: { requirementId },
    });
    await prisma.requirementChange.deleteMany({ where: { requirementId } });
    await prisma.requirementAssignment.deleteMany({ where: { requirementId } });
    await prisma.requirement.deleteMany({ where: { clientId } });
    await prisma.client.deleteMany({ where: { id: clientId } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('a Team Lead reads the days but cannot set them directly', async () => {
    const res = await get(c.tl, `/requirements/${requirementId}`).expect(200);
    expect(res.body.replacementDays).toBe(15);
    expect(res.body).not.toHaveProperty('feePaise');
    await patch(c.tl, `/requirements/${requirementId}`, {
      replacementDays: 30,
    }).expect(403);
    const recruiterView = await get(
      c.recruiter,
      `/requirements/${requirementId}`,
    ).expect(200);
    expect(recruiterView.body).not.toHaveProperty('replacementDays');
  });

  it('only a Team Lead asks; the reason is required', async () => {
    await post(c.tl, base(), { replacementDays: 30 }).expect(400);
    await post(c.tl, base(), { reason: 'x' }).expect(400);
    await post(c.manager, base(), {
      replacementDays: 30,
      reason: 'Longer cover',
    }).expect(400);
    await post(c.recruiter, base(), {
      replacementDays: 30,
      reason: 'Longer cover',
    }).expect(403);
    await post(c.tl, base(), {
      replacementDays: 15,
      reason: 'Same days',
    }).expect(409);
    await get(c.recruiter, base()).expect(403);
  });

  it("waits for the client's Manager, who approves: the days change and the log has a row", async () => {
    const asked = await post(c.tl, base(), {
      replacementDays: 30,
      reason: 'The client asked for a longer replacement window.',
    }).expect(201);
    const req = asked.body as RequestBody;
    expect(req).toMatchObject({ fromDays: 15, toDays: 30, status: 'PENDING' });
    expect(await days()).toBe(15);
    // One waiting request per requirement.
    await post(c.tl, base(), {
      replacementDays: 45,
      reason: 'Another',
    }).expect(409);
    // The Manager is told.
    const notice = await prisma.notification.findFirst({
      where: { userId: manager.id, kind: 'REQUIREMENT_APPROVAL_ASKED' },
      select: { message: true },
    });
    expect(notice?.message).toContain('from 15 days to 30 days');

    // Another Manager does not run this client: 404. A Team Lead does not decide: 403.
    await post(c.otherManager, `${base()}/${req.id}/approve`).expect(404);
    await post(c.tl, `${base()}/${req.id}/approve`).expect(403);

    const approved = await post(
      c.manager,
      `${base()}/${req.id}/approve`,
    ).expect(200);
    expect((approved.body as RequestBody).status).toBe('APPROVED');
    expect((approved.body as RequestBody).decidedBy?.id).toBe(manager.id);
    expect(await days()).toBe(30);
    await post(c.manager, `${base()}/${req.id}/approve`).expect(409);

    const log = await get(
      c.manager,
      `/requirements/${requirementId}/changes`,
    ).expect(200);
    expect(log.body.items[0]).toMatchObject({
      fromReplacementDays: 15,
      toReplacementDays: 30,
      changedBy: { id: manager.id },
    });
    const told = await prisma.notification.findFirst({
      where: { userId: tl.id, kind: 'REQUIREMENT_APPROVAL_DECIDED' },
      select: { message: true },
    });
    expect(told?.message).toContain('30 days of replacement');
  });

  it('the Owner rejects with a reason; the days stay. The asker withdraws one of their own', async () => {
    const asked = await post(c.tl, base(), {
      replacementDays: null,
      reason: 'No replacement promised in the new contract.',
    }).expect(201);
    const id = (asked.body as RequestBody).id;
    await post(c.boss, `${base()}/${id}/reject`, {}).expect(400);
    const rejected = await post(c.boss, `${base()}/${id}/reject`, {
      reason: 'The contract still promises it.',
    }).expect(200);
    expect(rejected.body).toMatchObject({
      status: 'REJECTED',
      decisionNote: 'The contract still promises it.',
    });
    expect(await days()).toBe(30);

    const again = await post(c.tl, base(), {
      replacementDays: 60,
      reason: 'Longer still',
    }).expect(201);
    const againId = (again.body as RequestBody).id;
    await post(c.manager, `${base()}/${againId}/cancel`).expect(403);
    const withdrawn = await post(c.tl, `${base()}/${againId}/cancel`).expect(
      200,
    );
    expect((withdrawn.body as RequestBody).status).toBe('CANCELLED');

    const page = await get(c.tl, base()).expect(200);
    expect(page.body.total).toBe(3);
    expect((page.body.items as RequestBody[]).map((r) => r.status)).toEqual([
      'CANCELLED',
      'REJECTED',
      'APPROVED',
    ]);
  });

  it("a Manager's own edit applies directly and writes a change row", async () => {
    await patch(c.manager, `/requirements/${requirementId}`, {
      replacementDays: 45,
    }).expect(200);
    expect(await days()).toBe(45);
    const log = await get(
      c.boss,
      `/requirements/${requirementId}/changes`,
    ).expect(200);
    expect(log.body.items[0]).toMatchObject({
      fromReplacementDays: 30,
      toReplacementDays: 45,
      changedBy: { id: manager.id },
    });
    // The same days again write nothing.
    await patch(c.manager, `/requirements/${requirementId}`, {
      replacementDays: 45,
    }).expect(200);
    const after = await get(
      c.boss,
      `/requirements/${requirementId}/changes`,
    ).expect(200);
    expect(after.body.total).toBe(log.body.total);
  });
});
