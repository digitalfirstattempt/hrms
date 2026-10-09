import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { hashPassword } from './../src/auth/password.js';
import type { FeedbackResponse } from './../src/feedback/dto/feedback.response.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const PASSWORD = 'correct-horse-battery';

type TestUser = { id: string; email: string; role: Role };

describe('Daily feedback (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const userIds: string[] = [];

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

  /** A Manager with two TLs, each with one recruiter. */
  async function branch() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tlA = await createDeepa('TL', manager.id);
    const tlB = await createDeepa('TL', manager.id);
    const recA = await createDeepa('RECRUITER', tlA.id);
    const recB = await createDeepa('RECRUITER', tlB.id);
    return { boss, manager, tlA, tlB, recA, recB };
  }

  async function send(user: TestUser, body: string) {
    const res = await http()
      .post('/api/v1/feedback')
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send({ body })
      .expect(201);
    return res.body as FeedbackResponse;
  }

  async function list(user: TestUser, query: Record<string, string> = {}) {
    const res = await http()
      .get('/api/v1/feedback')
      .query(query)
      .set('Cookie', await sessionFor(user))
      .expect(200);
    return res.body as { items: FeedbackResponse[]; total: number };
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    // Listening once lets a request build its cookie with a nested login call (supertest otherwise
    // opens and closes the server per request). On 127.0.0.1 so no other process answers (T-025).
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.dailyFeedback.deleteMany({
      where: { authorId: { in: userIds } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('POST /feedback', () => {
    it("a Recruiter sends today's feedback once (201, then 409)", async () => {
      const { recA } = await branch();
      const created = await send(recA, '  Called 40 candidates.  ');
      expect(created).toMatchObject({
        body: 'Called 40 candidates.',
        author: { id: recA.id, name: 'Deepa' },
        reply: null,
        reviewedBy: null,
        reviewedAt: null,
      });
      expect(created.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);

      const res = await http()
        .post('/api/v1/feedback')
        .set('Cookie', await sessionFor(recA))
        .set('X-Requested-With', 'fetch')
        .send({ body: 'Again' })
        .expect(409);
      expect(res.body.message).toBe(
        "You have already sent today's feedback. Send the next one tomorrow.",
      );
    });

    it('rejects an empty update or extra fields (400)', async () => {
      const { recA, tlB } = await branch();
      const cookie = await sessionFor(recA);
      const empty = await http()
        .post('/api/v1/feedback')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ body: '   ' })
        .expect(400);
      expect(empty.body.message).toContain('Write your update for today.');
      await http()
        .post('/api/v1/feedback')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ body: 'Hi', authorId: tlB.id })
        .expect(400);
    });

    it.each<Role>(['TL', 'MANAGER', 'BOSS', 'ACCOUNTS'])(
      'a %s gets 403',
      async (role) => {
        const user = await createDeepa(role);
        await http()
          .post('/api/v1/feedback')
          .set('Cookie', await sessionFor(user))
          .set('X-Requested-With', 'fetch')
          .send({ body: 'Hi' })
          .expect(403);
      },
    );
  });

  describe('GET /feedback', () => {
    it("a TL sees their team's feedback only; a Recruiter only their own", async () => {
      const { tlA, recA, recB } = await branch();
      const mine = await send(recA, 'Team A update');
      const other = await send(recB, 'Team B update');

      const tlPage = await list(tlA);
      expect(tlPage.items.map((f) => f.id)).toEqual([mine.id]);
      expect(tlPage.total).toBe(1);

      const recPage = await list(recB);
      expect(recPage.items.map((f) => f.id)).toEqual([other.id]);
    });

    it('filters by review status and searches by text', async () => {
      const { tlA, recA } = await branch();
      const sent = await send(recA, 'Closed two offers today');
      expect((await list(tlA, { status: 'PENDING' })).total).toBe(1);
      expect((await list(tlA, { status: 'REVIEWED' })).total).toBe(0);
      expect((await list(tlA, { q: 'two offers' })).items[0]?.id).toBe(sent.id);
      expect((await list(tlA, { q: 'nothing like this' })).total).toBe(0);
    });

    it('rejects an unknown status (400)', async () => {
      const { tlA } = await branch();
      await http()
        .get('/api/v1/feedback')
        .query({ status: 'DONE' })
        .set('Cookie', await sessionFor(tlA))
        .expect(400);
    });

    it("a Manager sees their chain's feedback only; the Owner sees it all", async () => {
      const { boss, manager, recA, recB } = await branch();
      const other = await branch();
      // A marker in each body keeps the Owner's list to this test's rows.
      const marker = randomUUID();
      const a = await send(recA, `Team A update ${marker}`);
      const b = await send(recB, `Team B update ${marker}`);
      const outside = await send(other.recA, `Other branch update ${marker}`);

      const managerPage = await list(manager);
      expect(managerPage.items.map((f) => f.id).sort()).toEqual(
        [a.id, b.id].sort(),
      );
      expect(managerPage.total).toBe(2);
      expect((await list(other.manager)).items.map((f) => f.id)).toEqual([
        outside.id,
      ]);

      const ownerPage = await list(boss, { q: marker });
      expect(ownerPage.items.map((f) => f.id).sort()).toEqual(
        [a.id, b.id, outside.id].sort(),
      );
    });

    it('an Accounts user gets 403', async () => {
      const user = await createDeepa('ACCOUNTS');
      await http()
        .get('/api/v1/feedback')
        .set('Cookie', await sessionFor(user))
        .expect(403);
    });
  });

  describe('POST /feedback/:id/review', () => {
    it("a TL reviews their team member's feedback with a reply (200), once (409)", async () => {
      const { tlA, recA } = await branch();
      const sent = await send(recA, 'Called 40 candidates.');
      const cookie = await sessionFor(tlA);
      const res = await http()
        .post(`/api/v1/feedback/${sent.id}/review`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ reply: 'Good day, Deepa.' })
        .expect(200);
      expect(res.body).toMatchObject({
        id: sent.id,
        reply: 'Good day, Deepa.',
        reviewedBy: { id: tlA.id },
      });
      expect(res.body.reviewedAt).not.toBeNull();

      // The recruiter sees the reply; the TL's pending list is empty again.
      expect((await list(recA)).items[0]).toMatchObject({
        reply: 'Good day, Deepa.',
      });
      expect((await list(tlA, { status: 'PENDING' })).total).toBe(0);

      await http()
        .post(`/api/v1/feedback/${sent.id}/review`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({})
        .expect(409);
    });

    it("another TL's recruiter is a 404", async () => {
      const { tlA, recB } = await branch();
      const sent = await send(recB, 'Team B update');
      await http()
        .post(`/api/v1/feedback/${sent.id}/review`)
        .set('Cookie', await sessionFor(tlA))
        .set('X-Requested-With', 'fetch')
        .send({})
        .expect(404);
    });

    it('a Manager reviews feedback from a recruiter in their chain (200)', async () => {
      const { manager, tlA, recA } = await branch();
      const sent = await send(recA, 'Called 40 candidates.');
      const res = await http()
        .post(`/api/v1/feedback/${sent.id}/review`)
        .set('Cookie', await sessionFor(manager))
        .set('X-Requested-With', 'fetch')
        .send({ reply: 'Well done, Deepa.' })
        .expect(200);
      expect(res.body).toMatchObject({
        id: sent.id,
        reply: 'Well done, Deepa.',
        reviewedBy: { id: manager.id },
      });

      // Reviewed once for everyone: the TL now gets a 409 too.
      await http()
        .post(`/api/v1/feedback/${sent.id}/review`)
        .set('Cookie', await sessionFor(tlA))
        .set('X-Requested-With', 'fetch')
        .send({})
        .expect(409);
    });

    it('a Manager outside the chain gets 404', async () => {
      const { recA } = await branch();
      const other = await branch();
      const sent = await send(recA, 'Update');
      await http()
        .post(`/api/v1/feedback/${sent.id}/review`)
        .set('Cookie', await sessionFor(other.manager))
        .set('X-Requested-With', 'fetch')
        .send({})
        .expect(404);
    });

    it('the Owner reviews any recruiter\'s feedback (200)', async () => {
      const { recB } = await branch();
      const owner = await createDeepa('BOSS');
      const sent = await send(recB, 'Update');
      const res = await http()
        .post(`/api/v1/feedback/${sent.id}/review`)
        .set('Cookie', await sessionFor(owner))
        .set('X-Requested-With', 'fetch')
        .send({})
        .expect(200);
      expect(res.body).toMatchObject({
        reply: null,
        reviewedBy: { id: owner.id },
      });
    });

    it('rejects a reply that is too long (400)', async () => {
      const { tlA, recA } = await branch();
      const sent = await send(recA, 'Update');
      await http()
        .post(`/api/v1/feedback/${sent.id}/review`)
        .set('Cookie', await sessionFor(tlA))
        .set('X-Requested-With', 'fetch')
        .send({ reply: 'x'.repeat(2001) })
        .expect(400);
    });

    it.each<Role>(['RECRUITER', 'ACCOUNTS'])(
      'a %s gets 403',
      async (role) => {
        const { recA } = await branch();
        const sent = await send(recA, 'Update');
        const user = role === 'RECRUITER' ? recA : await createDeepa(role);
        await http()
          .post(`/api/v1/feedback/${sent.id}/review`)
          .set('Cookie', await sessionFor(user))
          .set('X-Requested-With', 'fetch')
          .send({})
          .expect(403);
      },
    );
  });
});
