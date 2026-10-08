import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { hashPassword } from './../src/auth/password.js';
import type { OrgNode } from './../src/employees/dto/employee.response.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const PASSWORD = 'correct-horse-battery';

type TestUser = { id: string; email: string; role: Role };

describe('Employees (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const userIds: string[] = [];

  async function createDeepa(
    role: Role,
    reportsToId: string | null = null,
    designation: string | null = null,
  ): Promise<TestUser> {
    const user = await prisma.user.create({
      data: {
        name: 'Deepa',
        email: `deepa+${randomUUID()}@example.test`,
        passwordHash: await hashPassword(PASSWORD),
        role,
        reportsToId,
        designation,
      },
      select: { id: true, email: true, role: true },
    });
    userIds.push(user.id);
    return user;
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

  /** A body for `POST /employees`. */
  function newEmployee(role: Role, reportsToId: string | null) {
    return {
      name: 'Deepa',
      email: `Deepa+${randomUUID()}@Example.test`,
      password: PASSWORD,
      role,
      reportsToId,
      employeeType: 'FULL_TIME',
      paymentFrequency: 'MONTHLY',
    };
  }

  /** A Manager with two TLs, each with one recruiter, under a fresh Owner. */
  async function branch() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tlA = await createDeepa('TL', manager.id);
    const tlB = await createDeepa('TL', manager.id);
    const recA = await createDeepa('RECRUITER', tlA.id);
    const recB = await createDeepa('RECRUITER', tlB.id);
    return { boss, manager, tlA, tlB, recA, recB };
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    // Lowest rung first: reportsToId restricts deletes.
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('POST /employees', () => {
    it('a Manager creates a Recruiter under their TL (201)', async () => {
      const { manager, tlA } = await branch();
      const cookie = await sessionFor(manager);
      const body = newEmployee('RECRUITER', tlA.id);
      const res = await http()
        .post('/api/v1/employees')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ ...body, joiningDate: '2026-10-09', designation: 'Recruiter' })
        .expect(201);
      userIds.push(res.body.id);
      expect(res.body).toMatchObject({
        name: 'Deepa',
        email: body.email.toLowerCase(),
        role: 'RECRUITER',
        reportsTo: { id: tlA.id, role: 'TL' },
        joiningDate: '2026-10-09',
        designation: 'Recruiter',
        archivedAt: null,
      });
      expect(res.body).not.toHaveProperty('passwordHash');

      // The new person can sign in with the password they were given.
      await sessionFor({ ...res.body, email: body.email.toLowerCase() });
    });

    it.each<Role>(['RECRUITER', 'TL', 'ACCOUNTS'])(
      'a %s gets 403',
      async (role) => {
        const user = await createDeepa(role);
        const cookie = await sessionFor(user);
        await http()
          .post('/api/v1/employees')
          .set('Cookie', cookie)
          .set('X-Requested-With', 'fetch')
          .send(newEmployee('RECRUITER', null))
          .expect(403);
      },
    );

    it('a Manager cannot create another Manager (403)', async () => {
      const { boss, manager } = await branch();
      const cookie = await sessionFor(manager);
      const res = await http()
        .post('/api/v1/employees')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(newEmployee('MANAGER', boss.id))
        .expect(403);
      expect(res.body.message).toBe(
        'Managers can only add or edit team leads and recruiters.',
      );
    });

    it('an invalid reporting line is a 400 with a sentence', async () => {
      const { boss, manager } = await branch();
      const cookie = await sessionFor(boss);
      const res = await http()
        .post('/api/v1/employees')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(newEmployee('RECRUITER', manager.id))
        .expect(400);
      expect(res.body.message).toBe('A Recruiter must report to a Team Lead.');

      const archivedTl = await createDeepa('TL', manager.id);
      await prisma.user.update({
        where: { id: archivedTl.id },
        data: { archivedAt: new Date() },
      });
      const archived = await http()
        .post('/api/v1/employees')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(newEmployee('RECRUITER', archivedTl.id))
        .expect(400);
      expect(archived.body.message).toBe(
        'That reporting manager has been archived. Choose someone active.',
      );
    });

    it('a Manager cannot place someone under a TL outside their chain (400)', async () => {
      const mine = await branch();
      const other = await branch();
      const cookie = await sessionFor(mine.manager);
      await http()
        .post('/api/v1/employees')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(newEmployee('RECRUITER', other.tlA.id))
        .expect(400);
    });

    it('validates the body (400)', async () => {
      const { boss } = await branch();
      const cookie = await sessionFor(boss);
      const res = await http()
        .post('/api/v1/employees')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({
          ...newEmployee('MANAGER', boss.id),
          email: 'nope',
          password: 'x',
        })
        .expect(400);
      expect(res.body.message).toEqual(
        expect.arrayContaining([
          'Enter a valid email address.',
          'Use at least 8 characters for the password.',
        ]),
      );
    });

    it('a used email is a 409', async () => {
      const { boss, manager } = await branch();
      const body = newEmployee('TL', manager.id);
      const cookie = await sessionFor(boss);
      const first = await http()
        .post('/api/v1/employees')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body)
        .expect(201);
      userIds.push(first.body.id);
      await http()
        .post('/api/v1/employees')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body)
        .expect(409);
    });
  });

  describe('PATCH /employees/:id', () => {
    it('a Manager moves a recruiter between two of their TLs (200)', async () => {
      const { manager, tlB, recA } = await branch();
      const cookie = await sessionFor(manager);
      const res = await http()
        .patch(`/api/v1/employees/${recA.id}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ reportsToId: tlB.id })
        .expect(200);
      expect(res.body.reportsTo).toEqual({
        id: tlB.id,
        name: 'Deepa',
        role: 'TL',
      });
    });

    it('a Manager editing someone outside their chain gets 404', async () => {
      const mine = await branch();
      const other = await branch();
      const cookie = await sessionFor(mine.manager);
      for (const target of [other.recA, other.tlA, other.manager, mine.boss]) {
        await http()
          .patch(`/api/v1/employees/${target.id}`)
          .set('Cookie', cookie)
          .set('X-Requested-With', 'fetch')
          .send({ designation: 'Deepa' })
          .expect(404);
      }
    });

    it('a Manager cannot move themselves (404) or promote above TL (403)', async () => {
      const { boss, manager, recA } = await branch();
      const cookie = await sessionFor(manager);
      await http()
        .patch(`/api/v1/employees/${manager.id}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ reportsToId: boss.id })
        .expect(404);
      await http()
        .patch(`/api/v1/employees/${recA.id}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ role: 'MANAGER', reportsToId: boss.id })
        .expect(403);
    });

    it('a Recruiter gets 403', async () => {
      const { recA, recB } = await branch();
      const cookie = await sessionFor(recA);
      await http()
        .patch(`/api/v1/employees/${recB.id}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ designation: 'Deepa' })
        .expect(403);
    });

    it('rejects null for a required field (400)', async () => {
      const { boss, recA } = await branch();
      const cookie = await sessionFor(boss);
      await http()
        .patch(`/api/v1/employees/${recA.id}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ name: null })
        .expect(400);
    });
  });

  describe('POST /employees/:id/archive', () => {
    it('archives someone without reports; they can no longer sign in', async () => {
      const { manager, tlA, recA } = await branch();
      const cookie = await sessionFor(manager);
      await http()
        .post(`/api/v1/employees/${tlA.id}/archive`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .expect(400);
      const res = await http()
        .post(`/api/v1/employees/${recA.id}/archive`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .expect(200);
      expect(res.body.archivedAt).not.toBeNull();
      await http()
        .post('/api/v1/auth/login')
        .set('X-Requested-With', 'fetch')
        .send({ email: recA.email, password: PASSWORD })
        .expect(401);
    });
  });

  describe('reads', () => {
    it('lists a page with search, total and page size', async () => {
      const tag = `deepa-${randomUUID()}`;
      const { recA } = await branch();
      for (let i = 0; i < 3; i++) await createDeepa('ACCOUNTS', null, tag);
      const cookie = await sessionFor(recA);

      const first = await http()
        .get('/api/v1/employees')
        .query({ q: tag.toUpperCase(), pageSize: 2 })
        .set('Cookie', cookie)
        .expect(200);
      expect(first.body).toMatchObject({ total: 3, page: 1, pageSize: 2 });
      expect(first.body.items).toHaveLength(2);

      const second = await http()
        .get('/api/v1/employees')
        .query({ q: tag, pageSize: 2, page: 2 })
        .set('Cookie', cookie)
        .expect(200);
      expect(second.body.items).toHaveLength(1);

      await http()
        .get('/api/v1/employees')
        .query({ pageSize: 1000 })
        .set('Cookie', cookie)
        .expect(400);
    });

    it('the org tree nests the branch under its Owner', async () => {
      const { boss, manager, tlA, tlB, recA, recB } = await branch();
      const cookie = await sessionFor(recA);
      const res = await http()
        .get('/api/v1/employees/org-tree')
        .set('Cookie', cookie)
        .expect(200);
      const root = (res.body as OrgNode[]).find((n) => n.id === boss.id);
      const ids = (nodes: OrgNode[]): unknown =>
        nodes.map((n) => ({ [n.id]: ids(n.reports) }));
      expect(ids([root!])).toEqual([
        {
          [boss.id]: [
            {
              [manager.id]: expect.arrayContaining([
                { [tlA.id]: [{ [recA.id]: [] }] },
                { [tlB.id]: [{ [recB.id]: [] }] },
              ]),
            },
          ],
        },
      ]);
    });

    it('GET /employees/:id returns one person; unknown is 404', async () => {
      const { recA, tlA } = await branch();
      const cookie = await sessionFor(recA);
      const res = await http()
        .get(`/api/v1/employees/${tlA.id}`)
        .set('Cookie', cookie)
        .expect(200);
      expect(res.body).toMatchObject({ id: tlA.id, role: 'TL' });
      await http()
        .get(`/api/v1/employees/${randomUUID()}`)
        .set('Cookie', cookie)
        .expect(404);
    });
  });
});
