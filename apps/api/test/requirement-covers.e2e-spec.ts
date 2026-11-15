import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { RequirementCoversService } from './../src/requirements/requirement-covers.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

describe('Requirement covers (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let covers: RequirementCoversService;
  const clientIds: string[] = [];
  const http = () => request(app.getHttpServer());
  const today = () => indiaDay(new Date());

  /** An Owner, a Manager, a TL and two recruiters; one requirement with `rec1` assigned. */
  async function setup() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec1 = await createDeepa('RECRUITER', tl.id);
    const rec2 = await createDeepa('RECRUITER', tl.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa Traders',
        managerId: manager.id,
        createdById: manager.id,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: 'Telecaller',
        openings: 2,
        createdById: manager.id,
      },
      select: { id: true },
    });
    await prisma.requirementAssignment.create({
      data: {
        requirementId: requirement.id,
        userId: rec1.id,
        assignedById: manager.id,
      },
    });
    return {
      boss,
      manager,
      rec1,
      rec2,
      tl,
      requirementId: requirement.id,
      cookie: await sessionFor(manager),
    };
  }

  const post = (cookie: string, url: string, body: object = {}) =>
    http()
      .post(`/api/v1${url}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  const assignedIds = async (requirementId: string) =>
    (
      await prisma.requirementAssignment.findMany({
        where: { requirementId },
        select: { userId: true },
      })
    ).map((a) => a.userId);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    covers = app.get(RequirementCoversService);
  });

  afterAll(async () => {
    const where = { requirement: { clientId: { in: clientIds } } };
    await prisma.requirementCover.deleteMany({ where });
    await prisma.requirementAssignmentChange.deleteMany({ where });
    await prisma.requirementAssignment.deleteMany({ where });
    await prisma.requirement.deleteMany({
      where: { clientId: { in: clientIds } },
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

  it('a cover starting today swaps at once, and the original comes back the day after the end date, both audited', async () => {
    const s = await setup();
    const res = await post(
      s.cookie,
      `/requirements/${s.requirementId}/covers`,
      {
        fromUserId: s.rec1.id,
        toUserId: s.rec2.id,
        startsOn: today(),
        endsOn: addDays(today(), 2),
      },
    ).expect(201);
    expect(res.body).toMatchObject({ status: 'ACTIVE' });
    expect(await assignedIds(s.requirementId)).toEqual([s.rec2.id]);

    // Still covering on the end date itself.
    await covers.processDue(new Date(Date.now() + 2 * 86_400_000));
    expect(await assignedIds(s.requirementId)).toEqual([s.rec2.id]);

    // The day after, the original is restored.
    await covers.processDue(new Date(Date.now() + 3 * 86_400_000));
    expect(await assignedIds(s.requirementId)).toEqual([s.rec1.id]);
    const cover = await prisma.requirementCover.findFirstOrThrow({
      where: { requirementId: s.requirementId },
    });
    expect(cover.status).toBe('ENDED');

    const trail = await prisma.requirementAssignmentChange.findMany({
      where: { requirementId: s.requirementId },
      orderBy: { createdAt: 'asc' },
    });
    expect(trail.map((t) => `${t.action}:${t.userId}`).sort()).toEqual(
      [
        `REMOVED:${s.rec1.id}`,
        `ASSIGNED:${s.rec2.id}`,
        `REMOVED:${s.rec2.id}`,
        `ASSIGNED:${s.rec1.id}`,
      ].sort(),
    );
    expect(trail.every((t) => t.changedById === s.manager.id)).toBe(true);
  });

  it('a cover starting later waits, then starts on its date', async () => {
    const s = await setup();
    const startsOn = addDays(today(), 2);
    const res = await post(
      s.cookie,
      `/requirements/${s.requirementId}/covers`,
      {
        fromUserId: s.rec1.id,
        toUserId: s.rec2.id,
        startsOn,
        endsOn: addDays(startsOn, 3),
      },
    ).expect(201);
    expect(res.body.status).toBe('PENDING');
    expect(await assignedIds(s.requirementId)).toEqual([s.rec1.id]);
    await covers.processDue(new Date(Date.now() + 2 * 86_400_000));
    expect(await assignedIds(s.requirementId)).toEqual([s.rec2.id]);
  });

  it('cancelling a running cover hands the work back at once', async () => {
    const s = await setup();
    const res = await post(
      s.cookie,
      `/requirements/${s.requirementId}/covers`,
      {
        fromUserId: s.rec1.id,
        toUserId: s.rec2.id,
        startsOn: today(),
        endsOn: addDays(today(), 5),
      },
    ).expect(201);
    const done = await post(
      s.cookie,
      `/requirements/${s.requirementId}/covers/${res.body.id}/cancel`,
    ).expect(200);
    expect(done.body.status).toBe('CANCELLED');
    expect(await assignedIds(s.requirementId)).toEqual([s.rec1.id]);
    await post(
      s.cookie,
      `/requirements/${s.requirementId}/covers/${res.body.id}/cancel`,
    ).expect(409);
    const list = await http()
      .get(`/api/v1/requirements/${s.requirementId}/covers`)
      .set('Cookie', s.cookie)
      .expect(200);
    expect(list.body.total).toBe(1);
  });

  it('refuses bad dates, a person who is not assigned, and an already assigned cover', async () => {
    const s = await setup();
    const url = `/requirements/${s.requirementId}/covers`;
    const ok = { fromUserId: s.rec1.id, toUserId: s.rec2.id };
    await post(s.cookie, url, {
      ...ok,
      startsOn: addDays(today(), -1),
      endsOn: today(),
    }).expect(400);
    await post(s.cookie, url, {
      ...ok,
      startsOn: addDays(today(), 3),
      endsOn: addDays(today(), 1),
    }).expect(400);
    await post(s.cookie, url, {
      ...ok,
      startsOn: today(),
      endsOn: addDays(today(), 200),
    }).expect(400);
    await post(s.cookie, url, {
      fromUserId: s.rec2.id,
      toUserId: s.rec1.id,
      startsOn: today(),
      endsOn: addDays(today(), 1),
    }).expect(400);
    await prisma.requirementAssignment.create({
      data: {
        requirementId: s.requirementId,
        userId: s.rec2.id,
        assignedById: s.manager.id,
      },
    });
    await post(s.cookie, url, {
      ...ok,
      startsOn: today(),
      endsOn: addDays(today(), 1),
    }).expect(409);
    await post(s.cookie, url, {
      fromUserId: s.tl.id,
      toUserId: s.rec2.id,
      startsOn: today(),
      endsOn: addDays(today(), 1),
    }).expect(400);
  });

  it('a Recruiter cannot set up a cover (403) and another Manager gets 404', async () => {
    const s = await setup();
    const other = await setup();
    const url = `/requirements/${s.requirementId}/covers`;
    const body = {
      fromUserId: s.rec1.id,
      toUserId: s.rec2.id,
      startsOn: today(),
      endsOn: addDays(today(), 1),
    };
    await post(await sessionFor(s.rec1), url, body).expect(403);
    await post(other.cookie, url, body).expect(404);
  });

  it('during a cover only the covered-in person reaches the requirement and its pipeline, and the original gets access back at the end (T-1731)', async () => {
    const s = await setup();
    const rec1Cookie = await sessionFor(s.rec1);
    const rec2Cookie = await sessionFor(s.rec2);
    const get = (cookie: string, path: string) =>
      http()
        .get(`/api/v1/requirements/${s.requirementId}${path}`)
        .set('Cookie', cookie);
    await get(rec1Cookie, '').expect(200);
    await get(rec2Cookie, '').expect(404);

    await post(s.cookie, `/requirements/${s.requirementId}/covers`, {
      fromUserId: s.rec1.id,
      toUserId: s.rec2.id,
      startsOn: today(),
      endsOn: addDays(today(), 1),
    }).expect(201);
    await get(rec2Cookie, '').expect(200);
    await get(rec2Cookie, '/pipeline').expect(200);
    await get(rec1Cookie, '').expect(404);
    await get(rec1Cookie, '/pipeline').expect(404);

    await covers.processDue(new Date(Date.now() + 2 * 86_400_000));
    await get(rec1Cookie, '').expect(200);
    await get(rec1Cookie, '/pipeline').expect(200);
    await get(rec2Cookie, '').expect(404);
    await get(rec2Cookie, '/pipeline').expect(404);
  });

  it('a Manager and the Owner can cancel a cover, a Team Lead cannot (T-1731)', async () => {
    const s = await setup();
    const url = `/requirements/${s.requirementId}/covers`;
    const body = {
      fromUserId: s.rec1.id,
      toUserId: s.rec2.id,
      startsOn: addDays(today(), 3),
      endsOn: addDays(today(), 4),
    };
    const made = await post(s.cookie, url, body).expect(201);
    const id = (made.body as { id: string }).id;
    await post(await sessionFor(s.tl), `${url}/${id}/cancel`).expect(403);
    const done = await post(s.cookie, `${url}/${id}/cancel`).expect(200);
    expect((done.body as { status: string }).status).toBe('CANCELLED');
    const again = await post(s.cookie, url, body).expect(201);
    const ownerCookie = await sessionFor(s.boss);
    const byOwner = await post(
      ownerCookie,
      `${url}/${(again.body as { id: string }).id}/cancel`,
    ).expect(200);
    expect((byOwner.body as { status: string }).status).toBe('CANCELLED');
  });

  it('a Team Lead cannot create or cancel a cover (403), a Manager can (T-1731)', async () => {
    const s = await setup();
    const url = `/requirements/${s.requirementId}/covers`;
    const body = {
      fromUserId: s.rec1.id,
      toUserId: s.rec2.id,
      startsOn: today(),
      endsOn: addDays(today(), 1),
    };
    const tlCookie = await sessionFor(s.tl);
    await post(tlCookie, url, body).expect(403);
    const made = await post(s.cookie, url, body).expect(201);
    await post(
      tlCookie,
      `${url}/${(made.body as { id: string }).id}/cancel`,
      {},
    ).expect(403);
  });
});
