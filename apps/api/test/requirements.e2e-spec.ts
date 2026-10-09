import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { hashPassword } from './../src/auth/password.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import type { RequirementResponse } from './../src/requirements/dto/requirement.response.js';

const PASSWORD = 'correct-horse-battery';

type TestUser = { id: string; email: string; role: Role };

describe('Requirements (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const userIds: string[] = [];
  const clientIds: string[] = [];

  async function createDeepa(
    role: Role,
    reportsToId: string | null = null,
  ): Promise<TestUser> {
    const user = await prisma.user.create({
      data: {
        name: 'Deepa',
        email: `deepa+${randomUUID()}@example.test`,
        passwordHash: await hashPassword(PASSWORD),
        role,
        reportsToId,
      },
      select: { id: true, email: true, role: true },
    });
    userIds.push(user.id);
    return user;
  }

  async function createClient(managerId: string, name = 'Deepa Traders') {
    const client = await prisma.client.create({
      data: { name, managerId, createdById: managerId },
      select: { id: true },
    });
    clientIds.push(client.id);
    return client;
  }

  /** Signs in as this user and returns the `fa_session=...` cookie. */
  async function sessionFor(user: TestUser) {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email: user.email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header.find((c) => c.startsWith('fa_session='))!.split(';')[0];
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
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    // Listen on 127.0.0.1 ourselves (T-025). Otherwise supertest listens on `::` port 0 per
    // request and calls 127.0.0.1; macOS can hand out a port another process holds on
    // 127.0.0.1, and that process answers instead (a stray 400).
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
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

  describe('GET /requirements', () => {
    it('filters by client, status, assignee and search, within the scope', async () => {
      const { manager, tl, client } = await branch();
      const second = await createClient(manager.id, 'Deepa Foods');
      const a = await createRequirement(manager, client.id, 'Telecaller');
      const b = await createRequirement(manager, second.id, 'Field sales');
      await createRequirement(manager, second.id, 'Back office');
      const outside = await branch();
      await createRequirement(outside.manager, outside.client.id);
      const cookie = await sessionFor(manager);
      await http()
        .patch(`/api/v1/requirements/${b.id}`)
        .set('Cookie', cookie)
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
        .set('Cookie', cookie)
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
      const bossCookie = await sessionFor(boss);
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

    it('shows feePaise to the Owner, Manager and TL; a Recruiter response has no feePaise key', async () => {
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
      expect(byTl.body.feePaise).toBe(2_000_000);

      for (const user of [boss, manager, tl]) {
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

      const recCookie = await sessionFor(rec);
      const one = await http()
        .get(`/api/v1/requirements/${id}`)
        .set('Cookie', recCookie)
        .expect(200);
      expect(one.body).not.toHaveProperty('feePaise');
      expect(one.body).toMatchObject({ priority: 'MEDIUM', location: null });
      const list = await http()
        .get('/api/v1/requirements')
        .set('Cookie', recCookie)
        .expect(200);
      expect(list.body.items[0].id).toBe(id);
      expect(list.body.items[0]).not.toHaveProperty('feePaise');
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
