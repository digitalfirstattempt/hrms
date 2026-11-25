import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import type { RequirementResponse } from './../src/requirements/dto/requirement.response.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

describe('Requirements (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const clientIds: string[] = [];

  async function createClient(managerId: string, name = 'Deepa Traders') {
    const client = await prisma.client.create({
      data: {
        // A requirement needs an approved client (T-2052, D-2171).
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name,
        managerId,
        createdById: managerId,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    return client;
  }

  const http = () => request(app.getHttpServer());

  /** A Manager with one client, a TL and the TL's recruiter, under a fresh Owner. */
  async function branch() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const client = await createClient(manager.id);
    return { boss, manager, tl, rec, client };
  }

  /** Creates a requirement as this user through the API. */
  async function createRequirement(
    user: TestUser,
    clientId: string,
    title = 'Customer support executive',
  ): Promise<RequirementResponse> {
    const userCookie = await sessionFor(user);
    const res = await http()
      .post('/api/v1/requirements')
      .set('Cookie', userCookie)
      .set('X-Requested-With', 'fetch')
      .send({ clientId, title, openings: 3 })
      .expect(201);
    return res.body as RequirementResponse;
  }

  async function assign(
    cookie: string,
    requirementId: string,
    userId: string,
    status = 201,
  ) {
    return http()
      .post(`/api/v1/requirements/${requirementId}/assignments`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({ userId })
      .expect(status);
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.requirementChange.deleteMany({
      where: { requirement: { clientId: { in: clientIds } } },
    });
    await prisma.requirementAssignmentChange.deleteMany({
      where: { requirement: { clientId: { in: clientIds } } },
    });
    await prisma.requirementAssignment.deleteMany({
      where: { requirement: { clientId: { in: clientIds } } },
    });
    await prisma.requirement.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    // Lowest rung first: reportsToId restricts deletes.
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('POST /requirements', () => {
    it('a Manager adds a requirement for their own client (201)', async () => {
      const { manager, client } = await branch();
      const managerCookie = await sessionFor(manager);
      const res = await http()
        .post('/api/v1/requirements')
        .set('Cookie', managerCookie)
        .set('X-Requested-With', 'fetch')
        .send({ clientId: client.id, title: '  Telecaller  ', openings: 4 })
        .expect(201);
      expect(res.body).toMatchObject({
        title: 'Telecaller',
        openings: 4,
        status: 'OPEN',
        client: { id: client.id, name: 'Deepa Traders' },
        assignments: [],
        archivedAt: null,
        archivedBy: null,
      });
      expect(typeof res.body.code).toBe('number');
      const row = await prisma.requirement.findUniqueOrThrow({
        where: { id: res.body.id },
      });
      expect(row.createdById).toBe(manager.id);
    });

    it("another Manager's client is a 400", async () => {
      const mine = await branch();
      const other = await branch();
      const mineManagerCookie = await sessionFor(mine.manager);
      const res = await http()
        .post('/api/v1/requirements')
        .set('Cookie', mineManagerCookie)
        .set('X-Requested-With', 'fetch')
        .send({ clientId: other.client.id, title: 'Deepa', openings: 1 })
        .expect(400);
      expect(res.body.message).toBe('Choose an active client that you manage.');
    });

    it.each<Role>(['TL', 'RECRUITER', 'ACCOUNTS'])(
      'a %s gets 403',
      async (role) => {
        const { client } = await branch();
        const user = await createDeepa(role);
        const userCookie = await sessionFor(user);
        await http()
          .post('/api/v1/requirements')
          .set('Cookie', userCookie)
          .set('X-Requested-With', 'fetch')
          .send({ clientId: client.id, title: 'Deepa', openings: 1 })
          .expect(403);
      },
    );

    it('validates the body (400)', async () => {
      const { boss, client } = await branch();
      const cookie = await sessionFor(boss);
      const res = await http()
        .post('/api/v1/requirements')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ clientId: client.id, title: ' ', openings: 0, status: null })
        .expect(400);
      expect(res.body.message).toEqual(
        expect.arrayContaining([
          'Enter the job title.',
          'Openings must be 1 or more.',
          'Choose open, on hold or closed.',
        ]),
      );
      await http()
        .post('/api/v1/requirements')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({
          clientId: client.id,
          title: 'Deepa',
          openings: 1,
          createdById: boss.id,
        })
        .expect(400);
    });
  });

  describe('assignments', () => {
    it('a Manager assigns their TL, the TL assigns their recruiter, and both then see it', async () => {
      const { manager, tl, rec, client } = await branch();
      const requirement = await createRequirement(manager, client.id);
      const tlCookie = await sessionFor(tl);
      const recCookie = await sessionFor(rec);

      // Before any assignment, the TL and recruiter cannot see it.
      await http()
        .get(`/api/v1/requirements/${requirement.id}`)
        .set('Cookie', tlCookie)
        .expect(404);

      const byManager = await assign(
        await sessionFor(manager),
        requirement.id,
        tl.id,
      );
      expect(byManager.body.assignments).toEqual([
        {
          user: { id: tl.id, name: 'Deepa', role: 'TL' },
          assignedBy: { id: manager.id, name: 'Deepa', role: 'MANAGER' },
          assignedAt: expect.any(String),
        },
      ]);

      const byTl = await assign(tlCookie, requirement.id, rec.id);
      expect(
        (byTl.body as RequirementResponse).assignments.map((a) => [
          a.user.id,
          a.assignedBy.id,
        ]),
      ).toEqual([
        [tl.id, manager.id],
        [rec.id, tl.id],
      ]);

      const mine = await http()
        .get('/api/v1/requirements')
        .set('Cookie', recCookie)
        .expect(200);
      expect(mine.body).toMatchObject({ total: 1, page: 1 });
      expect(mine.body.items[0].id).toBe(requirement.id);
      await http()
        .get(`/api/v1/requirements/${requirement.id}`)
        .set('Cookie', recCookie)
        .expect(200);
    });

    it('assigning the same person twice is a 409', async () => {
      const { boss, tl, client } = await branch();
      const requirement = await createRequirement(boss, client.id);
      const cookie = await sessionFor(boss);
      await assign(cookie, requirement.id, tl.id);
      const res = await assign(cookie, requirement.id, tl.id, 409);
      expect(res.body.message).toBe(
        'This person is already assigned to this requirement.',
      );
    });

    it('only a team lead or recruiter the caller may assign (400)', async () => {
      const mine = await branch();
      const other = await branch();
      const requirement = await createRequirement(mine.manager, mine.client.id);
      const managerCookie = await sessionFor(mine.manager);
      // Another Manager's recruiter, a Manager, an archived TL.
      await assign(managerCookie, requirement.id, other.rec.id, 400);
      await assign(
        await sessionFor(mine.boss),
        requirement.id,
        mine.manager.id,
        400,
      );
      const leftTl = await createDeepa('TL', mine.manager.id);
      await prisma.user.update({
        where: { id: leftTl.id },
        data: { archivedAt: new Date() },
      });
      await assign(managerCookie, requirement.id, leftTl.id, 400);

      // A TL can't assign a recruiter outside their own team.
      await assign(managerCookie, requirement.id, mine.tl.id);
      const res = await assign(
        await sessionFor(mine.tl),
        requirement.id,
        other.rec.id,
        400,
      );
      expect(res.body.message).toBe(
        'Choose yourself or one of your active recruiters.',
      );
    });

    it('a requirement outside the scope is a 404', async () => {
      const mine = await branch();
      const other = await branch();
      const requirement = await createRequirement(
        other.manager,
        other.client.id,
      );
      const cookie = await sessionFor(mine.manager);
      await assign(cookie, requirement.id, mine.tl.id, 404);
      await http()
        .get(`/api/v1/requirements/${requirement.id}`)
        .set('Cookie', cookie)
        .expect(404);
    });

    it.each<Role>(['RECRUITER', 'ACCOUNTS'])(
      'a %s may not assign (403)',
      async (role) => {
        const { boss, rec, client } = await branch();
        const requirement = await createRequirement(boss, client.id);
        const user = role === 'RECRUITER' ? rec : await createDeepa(role);
        await assign(await sessionFor(user), requirement.id, rec.id, 403);
      },
    );

    it('validates the body (400)', async () => {
      const { boss, client } = await branch();
      const requirement = await createRequirement(boss, client.id);
      const res = await assign(
        await sessionFor(boss),
        requirement.id,
        'not-a-uuid',
        400,
      );
      expect(res.body.message).toEqual(['Choose a team lead or recruiter.']);
    });

    it('a TL takes their recruiter off; the recruiter then gets 404', async () => {
      const { manager, tl, rec, client } = await branch();
      const requirement = await createRequirement(manager, client.id);
      const tlCookie = await sessionFor(tl);
      await assign(await sessionFor(manager), requirement.id, tl.id);
      await assign(tlCookie, requirement.id, rec.id);

      // A TL can't take off another TL.
      const other = await createDeepa('TL', manager.id);
      await assign(await sessionFor(manager), requirement.id, other.id);
      await http()
        .delete(
          `/api/v1/requirements/${requirement.id}/assignments/${other.id}`,
        )
        .set('Cookie', tlCookie)
        .set('X-Requested-With', 'fetch')
        .expect(404);

      const res = await http()
        .delete(`/api/v1/requirements/${requirement.id}/assignments/${rec.id}`)
        .set('Cookie', tlCookie)
        .set('X-Requested-With', 'fetch')
        .expect(200);
      expect(
        (res.body as RequirementResponse).assignments.map((a) => a.user.id),
      ).toEqual([tl.id, other.id]);
      const recCookie = await sessionFor(rec);
      await http()
        .get(`/api/v1/requirements/${requirement.id}`)
        .set('Cookie', recCookie)
        .expect(404);
    });
  });

  describe('change log (T-460, D-067)', () => {
    const edit = (
      cookie: string,
      requirementId: string,
      body: Record<string, unknown>,
      status = 200,
    ) =>
      http()
        .patch(`/api/v1/requirements/${requirementId}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body)
        .expect(status);

    const log = (cookie: string, requirementId: string, query = '') =>
      http()
        .get(`/api/v1/requirements/${requirementId}/changes${query}`)
        .set('Cookie', cookie);

    /** The change rows straight from the database, oldest first. */
    const rows = (requirementId: string) =>
      prisma.requirementChange.findMany({
        where: { requirementId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });

    it('a status, openings, priority or fee edit writes one row with the old and new value', async () => {
      const { boss, manager, client } = await branch();
      const requirement = await createRequirement(manager, client.id);
      const cookie = await sessionFor(manager);
      // Hold and close are the Owner's to approve (T-1734): a Manager asks, so the Owner edits the status here.
      await edit(await sessionFor(boss), requirement.id, {
        status: 'ON_HOLD',
      });
      await edit(cookie, requirement.id, { openings: 5 });
      await edit(cookie, requirement.id, { priority: 'HIGH' });
      await edit(cookie, requirement.id, { feePaise: 1_500_000 });
      // Two fields in one edit are one row; clearing the fee back to the client's is a change.
      await edit(await sessionFor(boss), requirement.id, {
        status: 'CLOSED',
        feePaise: null,
      });
      expect(
        (await rows(requirement.id)).map((r) => [
          r.fromStatus,
          r.toStatus,
          r.fromOpenings,
          r.toOpenings,
          r.fromPriority,
          r.toPriority,
          r.fromFeePaise,
          r.toFeePaise,
          r.changedById,
        ]),
      ).toEqual([
        ['OPEN', 'ON_HOLD', 3, 3, 'MEDIUM', 'MEDIUM', null, null, boss.id],
        [
          'ON_HOLD',
          'ON_HOLD',
          3,
          5,
          'MEDIUM',
          'MEDIUM',
          null,
          null,
          manager.id,
        ],
        ['ON_HOLD', 'ON_HOLD', 5, 5, 'MEDIUM', 'HIGH', null, null, manager.id],
        [
          'ON_HOLD',
          'ON_HOLD',
          5,
          5,
          'HIGH',
          'HIGH',
          null,
          1_500_000,
          manager.id,
        ],
        ['ON_HOLD', 'CLOSED', 5, 5, 'HIGH', 'HIGH', 1_500_000, null, boss.id],
      ]);

      const res = await log(cookie, requirement.id).expect(200);
      expect(res.body).toMatchObject({ total: 5, page: 1 });
      // Newest first: the Owner's close.
      expect(res.body.items[0]).toEqual({
        id: expect.any(String),
        fromStatus: 'ON_HOLD',
        toStatus: 'CLOSED',
        fromOpenings: 5,
        toOpenings: 5,
        fromPriority: 'HIGH',
        toPriority: 'HIGH',
        fromFeePaise: 1_500_000,
        toFeePaise: null,
        fromReplacementDays: null,
        toReplacementDays: null,
        fromJdFileName: null,
        toJdFileName: null,
        changedBy: { id: boss.id, name: 'Deepa', role: 'BOSS' },
        createdAt: expect.any(String),
      });
      const paged = await log(cookie, requirement.id, '?page=2&pageSize=2');
      expect(paged.body).toMatchObject({ total: 5, page: 2, pageSize: 2 });
      expect(paged.body.items).toHaveLength(2);
    });

    it('a name-only edit, a same-value edit, an archive and a refused edit write none', async () => {
      const { manager, tl, client } = await branch();
      const requirement = await createRequirement(manager, client.id);
      const cookie = await sessionFor(manager);
      await edit(cookie, requirement.id, { title: 'Telecaller' });
      await edit(cookie, requirement.id, {
        location: 'Pune',
        description: 'Day shift.',
        status: 'OPEN',
        openings: 3,
      });
      await edit(cookie, requirement.id, { openings: 0 }, 400);
      await edit(await sessionFor(tl), requirement.id, { openings: 1 }, 403);
      await http()
        .post(`/api/v1/requirements/${requirement.id}/archive`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .expect(200);
      await edit(cookie, requirement.id, { status: 'CLOSED' }, 404);
      expect(await rows(requirement.id)).toEqual([]);
      const res = await log(cookie, requirement.id).expect(200);
      expect(res.body).toMatchObject({ items: [], total: 0 });
    });

    it('two edits at once each log the value the other left', async () => {
      const { boss, client } = await branch();
      const requirement = await createRequirement(boss, client.id);
      const cookie = await sessionFor(boss);
      await Promise.all([
        edit(cookie, requirement.id, { openings: 7 }),
        edit(cookie, requirement.id, { openings: 9 }),
      ]);
      const changes = await rows(requirement.id);
      expect(changes).toHaveLength(2);
      // Under the lock the second edit starts from the first one's value, never from 3 as well.
      // `createdAt` is each transaction's start, so the rows are matched by value, not by order.
      const first = changes.find((c) => c.fromOpenings === 3);
      const second = changes.find((c) => c !== first);
      expect(second?.fromOpenings).toBe(first?.toOpenings);
    });

    it('follows the requirement scope; Owner and Manager read, TL, Recruiter and Accounts 403', async () => {
      const mine = await branch();
      const other = await branch();
      const accounts = await createDeepa('ACCOUNTS', mine.manager.id);
      const requirement = await createRequirement(mine.manager, mine.client.id);
      const managerCookie = await sessionFor(mine.manager);
      // Hold is the Owner's to approve (T-1734).
      await edit(await sessionFor(mine.boss), requirement.id, {
        status: 'ON_HOLD',
      });
      await assign(managerCookie, requirement.id, mine.tl.id);
      await log(await sessionFor(mine.tl), requirement.id).expect(403);
      for (const reader of [mine.boss, mine.manager]) {
        const res = await log(await sessionFor(reader), requirement.id).expect(
          200,
        );
        expect(res.body.total).toBe(1);
      }
      await log(await sessionFor(other.manager), requirement.id).expect(404);
      await log(await sessionFor(mine.rec), requirement.id).expect(403);
      await log(await sessionFor(accounts), requirement.id).expect(403);
      await log(managerCookie, randomUUID()).expect(404);
      await log(managerCookie, 'not-a-uuid').expect(400);
      await log(managerCookie, requirement.id, '?page=0').expect(400);
    });
  });

  describe('assignment trail (T-208, D-062)', () => {
    const unassign = (cookie: string, requirementId: string, userId: string) =>
      http()
        .delete(`/api/v1/requirements/${requirementId}/assignments/${userId}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch');

    const trail = (cookie: string, requirementId: string, query = '') =>
      http()
        .get(`/api/v1/requirements/${requirementId}/assignment-changes${query}`)
        .set('Cookie', cookie);

    /** The trail rows straight from the database, oldest first. */
    const rows = (requirementId: string) =>
      prisma.requirementAssignmentChange.findMany({
        where: { requirementId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });

    it('keeps who assigned and who removed whom after the assignment row is deleted', async () => {
      const { boss, manager, tl, rec, client } = await branch();
      const requirement = await createRequirement(manager, client.id);
      const managerCookie = await sessionFor(manager);
      const tlCookie = await sessionFor(tl);
      await assign(managerCookie, requirement.id, tl.id);
      await assign(tlCookie, requirement.id, rec.id);
      await unassign(tlCookie, requirement.id, rec.id).expect(200);
      // Put back, then taken off again by the Manager: the trail has both rounds.
      await assign(tlCookie, requirement.id, rec.id);
      await unassign(managerCookie, requirement.id, rec.id).expect(200);

      // The assignment row is gone (D-015); the trail is what is left.
      expect(
        await prisma.requirementAssignment.count({
          where: { requirementId: requirement.id, userId: rec.id },
        }),
      ).toBe(0);
      expect(
        (await rows(requirement.id)).map((r) => [
          r.userId,
          r.action,
          r.changedById,
        ]),
      ).toEqual([
        [tl.id, 'ASSIGNED', manager.id],
        [rec.id, 'ASSIGNED', tl.id],
        [rec.id, 'REMOVED', tl.id],
        [rec.id, 'ASSIGNED', tl.id],
        [rec.id, 'REMOVED', manager.id],
      ]);

      const res = await trail(await sessionFor(boss), requirement.id).expect(
        200,
      );
      expect(res.body).toMatchObject({ total: 5, page: 1 });
      // Newest first: the Manager's removal of the recruiter.
      expect(res.body.items[0]).toEqual({
        id: expect.any(String),
        action: 'REMOVED',
        user: { id: rec.id, name: 'Deepa', role: 'RECRUITER' },
        changedBy: { id: manager.id, name: 'Deepa', role: 'MANAGER' },
        createdAt: expect.any(String),
      });
      const paged = await trail(
        managerCookie,
        requirement.id,
        '?page=2&pageSize=2',
      ).expect(200);
      expect(paged.body).toMatchObject({ total: 5, page: 2, pageSize: 2 });
      expect(paged.body.items).toHaveLength(2);
    });

    it('a refused assign or remove writes no row', async () => {
      const mine = await branch();
      const other = await branch();
      const requirement = await createRequirement(mine.manager, mine.client.id);
      const cookie = await sessionFor(mine.manager);
      await assign(cookie, requirement.id, mine.tl.id);
      // Twice (409), someone out of the line (400), a bad id (400), someone not on it (404).
      await assign(cookie, requirement.id, mine.tl.id, 409);
      await assign(cookie, requirement.id, other.rec.id, 400);
      await assign(cookie, requirement.id, 'not-a-uuid', 400);
      await unassign(cookie, requirement.id, mine.rec.id).expect(404);
      await unassign(
        await sessionFor(mine.tl),
        requirement.id,
        mine.tl.id,
      ).expect(200);
      await unassign(
        await sessionFor(mine.tl),
        requirement.id,
        mine.tl.id,
      ).expect(404);
      expect(
        (await rows(requirement.id)).map((r) => [r.userId, r.action]),
      ).toEqual([
        [mine.tl.id, 'ASSIGNED'],
        [mine.tl.id, 'REMOVED'],
      ]);
    });

    it('two removals of the same person at once write one REMOVED row', async () => {
      const { boss, tl, client } = await branch();
      const requirement = await createRequirement(boss, client.id);
      const cookie = await sessionFor(boss);
      await assign(cookie, requirement.id, tl.id);
      const results = await Promise.all([
        unassign(cookie, requirement.id, tl.id).then((r) => r.status),
        unassign(cookie, requirement.id, tl.id).then((r) => r.status),
      ]);
      expect(results.sort()).toEqual([200, 404]);
      expect(
        (await rows(requirement.id)).filter((r) => r.action === 'REMOVED'),
      ).toHaveLength(1);
    });

    it('follows the requirement scope; Owner, Manager and TL read, Recruiter and Accounts 403', async () => {
      const mine = await branch();
      const other = await branch();
      const accounts = await createDeepa('ACCOUNTS', mine.manager.id);
      const requirement = await createRequirement(mine.manager, mine.client.id);
      await assign(await sessionFor(mine.manager), requirement.id, mine.tl.id);
      for (const reader of [mine.boss, mine.manager, mine.tl]) {
        const res = await trail(
          await sessionFor(reader),
          requirement.id,
        ).expect(200);
        expect(res.body.total).toBe(1);
      }
      // A TL not on it and another Manager's chain: 404, like the requirement itself.
      const otherTl = await createDeepa('TL', mine.manager.id);
      await trail(await sessionFor(otherTl), requirement.id).expect(404);
      await trail(await sessionFor(other.manager), requirement.id).expect(404);
      await trail(await sessionFor(mine.rec), requirement.id).expect(403);
      await trail(await sessionFor(accounts), requirement.id).expect(403);
      await trail(await sessionFor(mine.manager), randomUUID()).expect(404);
      await trail(await sessionFor(mine.manager), 'not-a-uuid').expect(400);
      await trail(
        await sessionFor(mine.manager),
        requirement.id,
        '?page=0',
      ).expect(400);
    });

    it('stays readable after the requirement is archived', async () => {
      const { manager, tl, client } = await branch();
      const requirement = await createRequirement(manager, client.id);
      const cookie = await sessionFor(manager);
      await assign(cookie, requirement.id, tl.id);
      await http()
        .post(`/api/v1/requirements/${requirement.id}/archive`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .expect(200);
      const res = await trail(cookie, requirement.id).expect(200);
      expect(res.body.total).toBe(1);
    });
  });

  describe('GET /requirements', () => {
    it('filters by client, status, assignee and search, within the scope', async () => {
      const { boss, manager, tl, client } = await branch();
      const second = await createClient(manager.id, 'Deepa Foods');
      const a = await createRequirement(manager, client.id, 'Telecaller');
      const b = await createRequirement(manager, second.id, 'Field sales');
      await createRequirement(manager, second.id, 'Back office');
      const outside = await branch();
      await createRequirement(outside.manager, outside.client.id);
      const cookie = await sessionFor(manager);
      await http()
        .patch(`/api/v1/requirements/${b.id}`)
        .set('Cookie', await sessionFor(boss))
        .set('X-Requested-With', 'fetch')
        .send({ status: 'ON_HOLD' })
        .expect(200);
      await assign(cookie, a.id, tl.id);

      const ids = async (query: Record<string, string>) => {
        const res = await http()
          .get('/api/v1/requirements')
          .query(query)
          .set('Cookie', cookie)
          .expect(200);
        return (res.body.items as RequirementResponse[]).map((r) => r.id);
      };
      expect((await ids({})).length).toBe(3);
      expect(await ids({ clientId: client.id })).toEqual([a.id]);
      expect(await ids({ status: 'ON_HOLD' })).toEqual([b.id]);
      expect(await ids({ assigneeId: tl.id })).toEqual([a.id]);
      expect(await ids({ q: 'field' })).toEqual([b.id]);
      expect((await ids({ q: 'deepa foods' })).length).toBe(2);
      expect((await ids({ pageSize: '2' })).length).toBe(2);
    });

    it('rejects a bad filter (400)', async () => {
      const { manager } = await branch();
      const managerCookie = await sessionFor(manager);
      await http()
        .get('/api/v1/requirements')
        .query({ status: 'DONE', pageSize: '0' })
        .set('Cookie', managerCookie)
        .expect(400);
    });

    it('Accounts gets 403', async () => {
      const user = await createDeepa('ACCOUNTS');
      const userCookie = await sessionFor(user);
      await http()
        .get('/api/v1/requirements')
        .set('Cookie', userCookie)
        .expect(403);
    });
  });

  describe('PATCH and archive', () => {
    it('edits, refuses null, and archives out of the list', async () => {
      const { boss, manager, tl, client } = await branch();
      const requirement = await createRequirement(manager, client.id);
      const cookie = await sessionFor(manager);
      const res = await http()
        .patch(`/api/v1/requirements/${requirement.id}`)
        .set('Cookie', await sessionFor(boss))
        .set('X-Requested-With', 'fetch')
        .send({ openings: 5, status: 'CLOSED' })
        .expect(200);
      expect(res.body).toMatchObject({ openings: 5, status: 'CLOSED' });
      await http()
        .patch(`/api/v1/requirements/${requirement.id}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ title: null })
        .expect(400);
      await http()
        .patch(`/api/v1/requirements/${requirement.id}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ clientId: client.id })
        .expect(400);
      const tlCookie = await sessionFor(tl);
      await http()
        .patch(`/api/v1/requirements/${requirement.id}`)
        .set('Cookie', tlCookie)
        .set('X-Requested-With', 'fetch')
        .send({ openings: 1 })
        .expect(403);

      const archived = await http()
        .post(`/api/v1/requirements/${requirement.id}/archive`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .expect(200);
      expect(archived.body.archivedAt).toEqual(expect.any(String));
      // Who archived it is the caller, shown to every reader (T-461, D-068).
      expect(archived.body.archivedBy).toEqual({
        id: manager.id,
        name: 'Deepa',
        role: 'MANAGER',
      });
      const bossCookie = await sessionFor(boss);
      const byBoss = await http()
        .get(`/api/v1/requirements/${requirement.id}`)
        .set('Cookie', bossCookie)
        .expect(200);
      expect(byBoss.body.archivedBy).toEqual(archived.body.archivedBy);
      await http()
        .post(`/api/v1/requirements/${requirement.id}/archive`)
        .set('Cookie', bossCookie)
        .set('X-Requested-With', 'fetch')
        .expect(404);
      expect(
        await prisma.requirement.findUniqueOrThrow({
          where: { id: requirement.id },
          select: { archivedById: true },
        }),
      ).toEqual({ archivedById: manager.id });
      const list = await http()
        .get('/api/v1/requirements')
        .query({ clientId: client.id })
        .set('Cookie', bossCookie)
        .expect(200);
      expect(list.body.total).toBe(0);
      await assign(cookie, requirement.id, tl.id, 404);
    });

    it("another Manager's requirement is a 404", async () => {
      const mine = await branch();
      const other = await branch();
      const requirement = await createRequirement(
        other.manager,
        other.client.id,
      );
      const mineManagerCookie = await sessionFor(mine.manager);
      await http()
        .post(`/api/v1/requirements/${requirement.id}/archive`)
        .set('Cookie', mineManagerCookie)
        .set('X-Requested-With', 'fetch')
        .expect(404);
    });
  });

  describe('archive records who (T-461, D-068)', () => {
    it('two archives at once: one wins and is recorded, the other is a 404', async () => {
      const { boss, manager, client } = await branch();
      const requirement = await createRequirement(manager, client.id);
      const results = await Promise.all(
        [boss, manager].map(async (user) =>
          http()
            .post(`/api/v1/requirements/${requirement.id}/archive`)
            .set('Cookie', await sessionFor(user))
            .set('X-Requested-With', 'fetch'),
        ),
      );
      expect(results.map((r) => r.status).sort()).toEqual([200, 404]);
      const winner = results.find((r) => r.status === 200);
      const stored = await prisma.requirement.findUniqueOrThrow({
        where: { id: requirement.id },
        select: { archivedById: true },
      });
      expect(stored.archivedById).toBe(winner?.body.archivedBy.id);
    });
  });

  describe('location, priority, description and fee (T-206)', () => {
    /** Creates a requirement with this body through the API, as this session. */
    async function post(
      cookie: string,
      body: Record<string, unknown>,
      status = 201,
    ) {
      return http()
        .post('/api/v1/requirements')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body)
        .expect(status);
    }

    it('filters by location, ignoring case; q also matches the location', async () => {
      const { manager, client } = await branch();
      const cookie = await sessionFor(manager);
      const base = { clientId: client.id, title: 'Telecaller', openings: 1 };
      const pune = await post(cookie, { ...base, location: 'Pune' });
      const camp = await post(cookie, { ...base, location: 'Camp, PUNE' });
      const nagpur = await post(cookie, { ...base, location: 'Nagpur' });
      await post(cookie, base);

      const ids = async (query: Record<string, string>) => {
        const res = await http()
          .get('/api/v1/requirements')
          .query(query)
          .set('Cookie', cookie)
          .expect(200);
        return (res.body.items as RequirementResponse[]).map((r) => r.id);
      };
      expect((await ids({ location: 'pune' })).sort()).toEqual(
        [pune.body.id, camp.body.id].sort(),
      );
      expect(await ids({ location: 'NAG' })).toEqual([nagpur.body.id]);
      expect(await ids({ location: 'Mumbai' })).toEqual([]);
      expect(await ids({ q: 'nagpur' })).toEqual([nagpur.body.id]);
      // An empty filter is no filter.
      expect((await ids({ location: ' ' })).length).toBe(4);
    });

    it('filters by priority', async () => {
      const { manager, client } = await branch();
      const cookie = await sessionFor(manager);
      const base = { clientId: client.id, title: 'Telecaller', openings: 1 };
      const high = await post(cookie, { ...base, priority: 'HIGH' });
      const low = await post(cookie, { ...base, priority: 'LOW' });
      const medium = await post(cookie, base);

      const ids = async (priority: string) => {
        const res = await http()
          .get('/api/v1/requirements')
          .query({ priority })
          .set('Cookie', cookie)
          .expect(200);
        return (res.body.items as RequirementResponse[]).map((r) => r.id);
      };
      expect(await ids('HIGH')).toEqual([high.body.id]);
      expect(await ids('LOW')).toEqual([low.body.id]);
      expect(await ids('MEDIUM')).toEqual([medium.body.id]);
      await http()
        .get('/api/v1/requirements')
        .query({ priority: 'URGENT' })
        .set('Cookie', cookie)
        .expect(400);
    });

    it('creates with the details, defaults priority, edits and clears them', async () => {
      const { boss, client } = await branch();
      const cookie = await sessionFor(boss);
      const created = await post(cookie, {
        clientId: client.id,
        title: 'Telecaller',
        openings: 2,
        priority: 'HIGH',
        location: '  Pune  ',
        description: '  Night shift, Hindi and Marathi.  ',
        feePaise: 1_500_000,
      });
      expect(created.body).toMatchObject({
        priority: 'HIGH',
        location: 'Pune',
        description: 'Night shift, Hindi and Marathi.',
        feePaise: 1_500_000,
      });

      const plain = await post(cookie, {
        clientId: client.id,
        title: 'Telecaller',
        openings: 1,
      });
      expect(plain.body).toMatchObject({
        priority: 'MEDIUM',
        location: null,
        description: null,
        feePaise: null,
      });

      const edited = await http()
        .patch(`/api/v1/requirements/${created.body.id}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ priority: 'LOW', location: '', description: null, feePaise: 0 })
        .expect(200);
      expect(edited.body).toMatchObject({
        priority: 'LOW',
        location: null,
        description: null,
        feePaise: 0,
      });
      const cleared = await http()
        .patch(`/api/v1/requirements/${created.body.id}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ feePaise: null })
        .expect(200);
      expect(cleared.body.feePaise).toBeNull();
    });

    it('shows feePaise to the Owner and Manager; a TL and a Recruiter response has no feePaise or commercials key (T-1730)', async () => {
      const { boss, manager, tl, rec, client } = await branch();
      const managerCookie = await sessionFor(manager);
      const created = await post(managerCookie, {
        clientId: client.id,
        title: 'Telecaller',
        openings: 1,
        feePaise: 2_000_000,
      });
      const id = (created.body as RequirementResponse).id;
      expect(created.body.feePaise).toBe(2_000_000);
      await assign(managerCookie, id, tl.id);
      const tlCookie = await sessionFor(tl);
      const byTl = await assign(tlCookie, id, rec.id);
      expect(byTl.body).not.toHaveProperty('feePaise');

      for (const user of [boss, manager]) {
        const cookie = await sessionFor(user);
        const one = await http()
          .get(`/api/v1/requirements/${id}`)
          .set('Cookie', cookie)
          .expect(200);
        expect(one.body.feePaise).toBe(2_000_000);
        const list = await http()
          .get('/api/v1/requirements')
          .query({ clientId: client.id })
          .set('Cookie', cookie)
          .expect(200);
        expect(list.body.items[0].feePaise).toBe(2_000_000);
      }

      // A Team Lead reads the requirement but no fee field (Excel FLOW-016). The replacement days are not a fee: a
      // Team Lead reads them to ask for a change (T-1746, D-2360).
      const tlOne = await http()
        .get(`/api/v1/requirements/${id}`)
        .set('Cookie', tlCookie)
        .expect(200);
      for (const key of ['feePaise', 'feePercentBp']) {
        expect(tlOne.body).not.toHaveProperty(key);
      }
      expect(tlOne.body).toHaveProperty('replacementDays');
      const tlList = await http()
        .get('/api/v1/requirements')
        .set('Cookie', tlCookie)
        .expect(200);
      expect(tlList.body.items[0]).not.toHaveProperty('feePaise');

      const recCookie = await sessionFor(rec);
      const one = await http()
        .get(`/api/v1/requirements/${id}`)
        .set('Cookie', recCookie)
        .expect(200);
      expect(one.body).not.toHaveProperty('feePaise');
      // The client's sourcing fee terms follow the fee (T-2321): fee roles read them, others get id, code, name.
      await prisma.client.update({
        where: { id: client.id },
        data: {
          sourcingFeeBasisPoints: 500,
          sourcingFeeCtcBasis: 'TAKE_HOME',
          feeCtcBasis: 'MONTHLY_CTC',
        },
      });
      const feeOne = await http()
        .get(`/api/v1/requirements/${id}`)
        .set('Cookie', managerCookie)
        .expect(200);
      expect(feeOne.body.client).toMatchObject({
        sourcingFeeBasisPoints: 500,
        sourcingFeeCtcBasis: 'TAKE_HOME',
        feeCtcBasis: 'MONTHLY_CTC',
      });
      const recOne = await http()
        .get(`/api/v1/requirements/${id}`)
        .set('Cookie', recCookie)
        .expect(200);
      // A Recruiter also reads what the client requires of a candidate (T-2322), never the sourcing terms.
      expect(Object.keys(recOne.body.client).sort()).toEqual([
        'code',
        'id',
        'name',
        'requiredSubmissionFields',
      ]);
      expect(recOne.body.client.requiredSubmissionFields).toEqual([]);
      await prisma.client.update({
        where: { id: client.id },
        data: { requiredSubmissionFields: ['resume', 'expectedCtc'] },
      });
      const recWith = await http()
        .get(`/api/v1/requirements/${id}`)
        .set('Cookie', recCookie)
        .expect(200);
      expect(recWith.body.client.requiredSubmissionFields).toEqual([
        'resume',
        'expectedCtc',
      ]);
      expect(one.body).toMatchObject({ priority: 'MEDIUM', location: null });
      const list = await http()
        .get('/api/v1/requirements')
        .set('Cookie', recCookie)
        .expect(200);
      expect(list.body.items[0].id).toBe(id);
      expect(list.body.items[0]).not.toHaveProperty('feePaise');

      // Accounts hold the fee role but no requirement permission: no requirement route answers them, so no fee leaves here.
      const accounts = await createDeepa('ACCOUNTS', manager.id);
      const accountsCookie = await sessionFor(accounts);
      for (const path of [
        `/api/v1/requirements/${id}`,
        '/api/v1/requirements',
      ]) {
        const res = await http().get(path).set('Cookie', accountsCookie);
        expect(res.status).toBe(403);
        expect(res.body).not.toHaveProperty('feePaise');
      }
    });

    it('saves every JD field and shows the commercials to fee roles only (T-1643)', async () => {
      const { boss, manager, tl, rec, client } = await branch();
      const managerCookie = await sessionFor(manager);
      const created = await post(managerCookie, {
        clientId: client.id,
        title: 'Sales executive',
        openings: 2,
        experienceMinYears: 1,
        experienceMaxYears: 4,
        salaryMinPaise: 2_000_000,
        salaryMaxPaise: 3_500_000,
        qualification: 'Graduate',
        ageMin: 21,
        ageMax: 35,
        gender: 'FEMALE',
        industry: 'Telecom',
        feePercentBp: 833,
        replacementDays: 90,
      });
      expect(created.status).toBe(201);
      const id = (created.body as RequirementResponse).id;
      expect(created.body).toMatchObject({
        experienceMinYears: 1,
        experienceMaxYears: 4,
        salaryMinPaise: 2_000_000,
        salaryMaxPaise: 3_500_000,
        qualification: 'Graduate',
        ageMin: 21,
        ageMax: 35,
        gender: 'FEMALE',
        industry: 'Telecom',
        feePercentBp: 833,
        replacementDays: 90,
      });
      await assign(managerCookie, id, tl.id);
      await assign(await sessionFor(tl), id, rec.id);

      const recCookie = await sessionFor(rec);
      const one = await http()
        .get(`/api/v1/requirements/${id}`)
        .set('Cookie', recCookie)
        .expect(200);
      expect(one.body).toMatchObject({
        qualification: 'Graduate',
        gender: 'FEMALE',
      });
      expect(one.body).not.toHaveProperty('feePercentBp');
      expect(one.body).not.toHaveProperty('replacementDays');
      await http()
        .patch(`/api/v1/requirements/${id}`)
        .set('Cookie', recCookie)
        .set('X-Requested-With', 'fetch')
        .send({ feePercentBp: 100 })
        .expect((res) => expect([403]).toContain(res.status));

      const bossCookie = await sessionFor(boss);
      const range = await http()
        .patch(`/api/v1/requirements/${id}`)
        .set('Cookie', bossCookie)
        .set('X-Requested-With', 'fetch')
        .send({ ageMin: 40 })
        .expect(400);
      expect(JSON.stringify(range.body)).toContain('minimum age');
      const cleared = await http()
        .patch(`/api/v1/requirements/${id}`)
        .set('Cookie', bossCookie)
        .set('X-Requested-With', 'fetch')
        .send({ industry: null, feePercentBp: null })
        .expect(200);
      expect(cleared.body.industry).toBeNull();
      expect(cleared.body.feePercentBp).toBeNull();
    });

    it("takes the client's replacement days when the request names none (T-2345, D-22345)", async () => {
      const { boss, manager, tl, client } = await branch();
      await prisma.client.update({
        where: { id: client.id },
        data: { replacementDeadlineDays: 30 },
      });
      const managerCookie = await sessionFor(manager);
      const base = { clientId: client.id, title: 'Telecaller', openings: 1 };
      const stored = async (id: string) =>
        (
          await prisma.requirement.findUniqueOrThrow({
            where: { id },
            select: { replacementDays: true },
          })
        ).replacementDays;

      const copied = await post(managerCookie, base);
      expect(copied.body.replacementDays).toBe(30);
      expect(await stored(copied.body.id)).toBe(30);
      // An explicit value wins, an explicit null means no period; the copy is not a fee override.
      const own = await post(managerCookie, { ...base, replacementDays: 90 });
      expect(await stored(own.body.id)).toBe(90);
      const none = await post(managerCookie, {
        ...base,
        replacementDays: null,
      });
      expect(await stored(none.body.id)).toBeNull();
      expect(copied.body.commercialStatus).toBe(none.body.commercialStatus);

      // A Team Lead allowed to create gets the client's days without the fee-role 403; naming days stays 403.
      await prisma.permissionOverride.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          userId: tl.id,
          module: 'requirements',
          action: 'create',
          effect: 'GRANT',
          updatedById: boss.id,
        },
      });
      try {
        const tlCookie = await sessionFor(tl);
        const byTl = await post(tlCookie, base);
        expect(await stored(byTl.body.id)).toBe(30);
        await post(tlCookie, { ...base, replacementDays: 45 }, 403);
      } finally {
        await prisma.permissionOverride.deleteMany({
          where: { userId: tl.id },
        });
      }

      // A client with no replacement terms leaves the job with none.
      const bare = await createClient(manager.id, 'Deepa Stores');
      const unset = await post(managerCookie, { ...base, clientId: bare.id });
      expect(await stored(unset.body.id)).toBeNull();
    });

    it('validates the details (400)', async () => {
      const { boss, client } = await branch();
      const cookie = await sessionFor(boss);
      const base = { clientId: client.id, title: 'Telecaller', openings: 1 };
      const res = await post(
        cookie,
        {
          ...base,
          priority: 'URGENT',
          feePaise: -1,
          location: 'x'.repeat(81),
        },
        400,
      );
      expect(res.body.message).toEqual(
        expect.arrayContaining([
          'Choose low, medium or high.',
          'The fee cannot be negative.',
        ]),
      );
      const fraction = await post(cookie, { ...base, feePaise: 1.5 }, 400);
      expect(fraction.body.message).toEqual(['Enter the fee in whole paise.']);
      const noPriority = await post(cookie, { ...base, priority: null }, 400);
      expect(noPriority.body.message).toEqual(['Choose low, medium or high.']);

      const created = await post(cookie, base);
      await http()
        .patch(`/api/v1/requirements/${created.body.id}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ priority: null })
        .expect(400);
    });
  });
});
