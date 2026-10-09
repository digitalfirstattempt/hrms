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

  describe('Polls (T-413)', () => {
    /** Posts a poll whose title carries a unique tag. */
    async function postPoll(
      user: TestUser,
      pollOptions = ['Friday', 'Saturday'],
    ) {
      const tag = randomUUID();
      const res = await http()
        .post('/api/v1/announcements')
        .set('Cookie', await sessionFor(user))
        .set('X-Requested-With', 'fetch')
        .send({ title: `Team lunch ${tag}?`, body: 'Pick a day.', pollOptions })
        .expect(201);
      return { ...(res.body as AnnouncementResponse), tag };
    }

    function vote(cookie: string, announcementId: string, optionId: string) {
      return http()
        .post(`/api/v1/announcements/${announcementId}/vote`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ optionId });
    }

    /** The announcement tagged `tag` as `user` reads it in the list. */
    async function readAs(user: TestUser, tag: string) {
      const res = await http()
        .get('/api/v1/announcements')
        .query({ q: tag })
        .set('Cookie', await sessionFor(user))
        .expect(200);
      expect(res.body.total).toBe(1);
      return res.body.items[0] as AnnouncementResponse;
    }

    it('a TL posts a poll (201): options in order, zero counts for the author', async () => {
      const { tlA } = await company();
      const created = await postPoll(tlA, ['  Friday ', 'Saturday', 'Sunday']);
      expect(created.poll).toMatchObject({
        options: [
          { label: 'Friday', votes: 0 },
          { label: 'Saturday', votes: 0 },
          { label: 'Sunday', votes: 0 },
        ],
        myVoteOptionId: null,
        totalVotes: 0,
      });
    });

    it('an announcement without options has no poll', async () => {
      const { tlA } = await company();
      const created = await post(tlA);
      expect(created.poll).toBeNull();
    });

    it('rejects one option or the same option twice (400)', async () => {
      const { tlA } = await company();
      const cookie = await sessionFor(tlA);
      const send = (pollOptions: unknown) =>
        http()
          .post('/api/v1/announcements')
          .set('Cookie', cookie)
          .set('X-Requested-With', 'fetch')
          .send({ title: 'Lunch?', body: 'Pick one.', pollOptions })
          .expect(400);
      expect((await send(['Friday'])).body.message).toContain(
        'Give the poll at least 2 options.',
      );
      expect((await send(['Friday', 'friday '])).body.message).toContain(
        'Each poll option must be different.',
      );
      expect((await send(['Friday', ' '])).body.message).toContain(
        'Fill in every poll option.',
      );
    });

    it('a recruiter votes once; a second vote is 409; the author sees the counts', async () => {
      const { boss, tlA, recA } = await company();
      const teammate = await createDeepa('RECRUITER', tlA.id);
      const created = await postPoll(tlA);
      const [friday, saturday] = created.poll!.options;
      const cookie = await sessionFor(recA);

      const first = await vote(cookie, created.id, saturday.id).expect(200);
      expect(first.body.poll).toEqual({
        options: [
          { id: friday.id, label: 'Friday', votes: null },
          { id: saturday.id, label: 'Saturday', votes: null },
        ],
        myVoteOptionId: saturday.id,
        totalVotes: null,
      });

      const second = await vote(cookie, created.id, friday.id).expect(409);
      expect(second.body.message).toBe('You have already voted in this poll.');

      const asAuthor = await readAs(tlA, created.tag);
      expect(asAuthor.poll).toMatchObject({
        options: [{ votes: 0 }, { votes: 1 }],
        myVoteOptionId: null,
        totalVotes: 1,
      });
      const asOwner = await readAs(boss, created.tag);
      expect(asOwner.poll?.totalVotes).toBe(1);
      const asTeammate = await readAs(teammate, created.tag);
      expect(asTeammate.poll).toMatchObject({
        options: [{ votes: null }, { votes: null }],
        myVoteOptionId: null,
        totalVotes: null,
      });
      const asVoter = await readAs(recA, created.tag);
      expect(asVoter.poll?.myVoteOptionId).toBe(saturday.id);
    });

    it('two votes at once: one counts, the other is 409', async () => {
      const { tlA, recA } = await company();
      const created = await postPoll(tlA);
      const [friday, saturday] = created.poll!.options;
      const cookie = await sessionFor(recA);
      const results = await Promise.all([
        vote(cookie, created.id, friday.id),
        vote(cookie, created.id, saturday.id),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      const conflict = results.find((r) => r.status === 409)!;
      expect(conflict.body.message).toBe(
        'You have already voted in this poll.',
      );
      expect((await readAs(tlA, created.tag)).poll?.totalVotes).toBe(1);
    });

    it('rejects an option of another poll, a bad id, or a post without a poll (400)', async () => {
      const { tlA, recA } = await company();
      const first = await postPoll(tlA);
      const other = await postPoll(tlA);
      const plain = await post(tlA);
      const cookie = await sessionFor(recA);
      const wrong = await vote(
        cookie,
        first.id,
        other.poll!.options[0].id,
      ).expect(400);
      expect(wrong.body.message).toBe("Choose one of the poll's options.");
      await vote(cookie, first.id, 'not-a-uuid').expect(400);
      const none = await vote(
        cookie,
        plain.id,
        first.poll!.options[0].id,
      ).expect(400);
      expect(none.body.message).toBe('This announcement has no poll.');
    });

    it("a poll outside the reader's audience or archived is a 404", async () => {
      const { tlA, recA, recB } = await company();
      const created = await postPoll(tlA);
      const optionId = created.poll!.options[0].id;
      await vote(await sessionFor(recB), created.id, optionId).expect(404);
      await http()
        .post(`/api/v1/announcements/${created.id}/archive`)
        .set('Cookie', await sessionFor(tlA))
        .set('X-Requested-With', 'fetch')
        .expect(200);
      await vote(await sessionFor(recA), created.id, optionId).expect(404);
    });
  });
});
