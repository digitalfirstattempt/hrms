import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import type { AnnouncementResponse } from './../src/announcements/dto/announcement.response.js';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { hashPassword } from './../src/auth/password.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const PASSWORD = 'correct-horse-battery';

type TestUser = { id: string; email: string; role: Role };

describe('Announcements (e2e)', () => {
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

  /** An Owner, a Manager with Accounts and two TLs, each TL with one recruiter. */
  async function company() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const tlA = await createDeepa('TL', manager.id);
    const tlB = await createDeepa('TL', manager.id);
    const recA = await createDeepa('RECRUITER', tlA.id);
    const recB = await createDeepa('RECRUITER', tlB.id);
    return { boss, manager, accounts, tlA, tlB, recA, recB };
  }

  /** Posts an announcement whose title carries a unique tag, so searches find only it. */
  async function post(user: TestUser) {
    const tag = randomUUID();
    const res = await http()
      .post('/api/v1/announcements')
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send({ title: `Update ${tag}`, body: 'Team meeting at 10.' })
      .expect(201);
    return { ...(res.body as AnnouncementResponse), tag };
  }

  /** Whether `user` sees the announcement tagged `tag`. */
  async function sees(user: TestUser, tag: string) {
    const res = await http()
      .get('/api/v1/announcements')
      .query({ q: tag })
      .set('Cookie', await sessionFor(user))
      .expect(200);
    return res.body.total === 1;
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
    await prisma.announcement.deleteMany({
      where: { createdById: { in: userIds } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('POST /announcements', () => {
    it('a TL posts (201) with the author from the session', async () => {
      const { tlA } = await company();
      const created = await post(tlA);
      expect(created).toMatchObject({
        title: `Update ${created.tag}`,
        body: 'Team meeting at 10.',
        createdBy: { id: tlA.id, name: 'Deepa', role: 'TL' },
        archivedAt: null,
      });
    });

    it('rejects an empty title or extra fields (400)', async () => {
      const { tlA, boss } = await company();
      const cookie = await sessionFor(tlA);
      const res = await http()
        .post('/api/v1/announcements')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ title: ' ', body: 'Hi' })
        .expect(400);
      expect(res.body.message).toContain('Enter a title.');
      await http()
        .post('/api/v1/announcements')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ title: 'Hi', body: 'Hi', createdById: boss.id })
        .expect(400);
    });

    it.each<Role>(['RECRUITER', 'ACCOUNTS'])('a %s gets 403', async (role) => {
      const user = await createDeepa(role);
      await http()
        .post('/api/v1/announcements')
        .set('Cookie', await sessionFor(user))
        .set('X-Requested-With', 'fetch')
        .send({ title: 'Hi', body: 'Hi' })
        .expect(403);
    });
  });

  describe('GET /announcements', () => {
    it("a TL's post reaches their own recruiters only", async () => {
      const { tlA, tlB, recA, recB } = await company();
      const { tag } = await post(tlA);
      expect(await sees(tlA, tag)).toBe(true);
      expect(await sees(recA, tag)).toBe(true);
      expect(await sees(recB, tag)).toBe(false);
      expect(await sees(tlB, tag)).toBe(false);
    });

    it("a Manager's post reaches the two levels below them", async () => {
      const { manager, accounts, tlA, recB } = await company();
      const { tag } = await post(manager);
      for (const user of [accounts, tlA, recB]) {
        expect(await sees(user, tag)).toBe(true);
      }
      const outsider = await company();
      expect(await sees(outsider.recA, tag)).toBe(false);
      expect(await sees(outsider.manager, tag)).toBe(false);
    });

    it("the Owner's post reaches everyone, and the Owner reads every post", async () => {
      const first = await company();
      const other = await company();
      const fromBoss = await post(first.boss);
      expect(await sees(other.recA, fromBoss.tag)).toBe(true);
      expect(await sees(other.accounts, fromBoss.tag)).toBe(true);
      const fromTl = await post(other.tlA);
      expect(await sees(first.boss, fromTl.tag)).toBe(true);
    });

    it('rejects a page size over the limit (400)', async () => {
      const { recA } = await company();
      await http()
        .get('/api/v1/announcements')
        .query({ pageSize: 1000 })
        .set('Cookie', await sessionFor(recA))
        .expect(400);
    });
  });

  describe('POST /announcements/:id/archive', () => {
    it('the author archives their post (200) and it leaves every list', async () => {
      const { tlA, recA } = await company();
      const created = await post(tlA);
      const res = await http()
        .post(`/api/v1/announcements/${created.id}/archive`)
        .set('Cookie', await sessionFor(tlA))
        .set('X-Requested-With', 'fetch')
        .expect(200);
      expect(res.body.archivedAt).not.toBeNull();
      expect(await sees(recA, created.tag)).toBe(false);
    });

    it("someone else's post is a 404, except for the Owner", async () => {
      const { boss, manager, tlA, tlB } = await company();
      const created = await post(tlA);
      for (const user of [tlB, manager]) {
        await http()
          .post(`/api/v1/announcements/${created.id}/archive`)
          .set('Cookie', await sessionFor(user))
          .set('X-Requested-With', 'fetch')
          .expect(404);
      }
      await http()
        .post(`/api/v1/announcements/${created.id}/archive`)
        .set('Cookie', await sessionFor(boss))
        .set('X-Requested-With', 'fetch')
        .expect(200);
    });

    it('a Recruiter gets 403', async () => {
      const { tlA, recA } = await company();
      const created = await post(tlA);
      await http()
        .post(`/api/v1/announcements/${created.id}/archive`)
        .set('Cookie', await sessionFor(recA))
        .set('X-Requested-With', 'fetch')
        .expect(403);
    });
  });
});
