import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { MAX_PAGE_SIZE, ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import type {
  PolicyChangePage,
  PolicyPage,
  PolicyPendingPage,
  PolicyResponse,
} from './../src/policies/dto/policy.response.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

describe('Policies (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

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

  async function publish(user: TestUser) {
    const tag = randomUUID();
    const res = await http()
      .post('/api/v1/policies')
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send({ title: `Leave ${tag}`, body: 'Apply a week ahead.' })
      .expect(201);
    return { ...(res.body as PolicyResponse), tag };
  }

  async function revise(user: TestUser, policy: PolicyResponse, body: string) {
    return http()
      .patch(`/api/v1/policies/${policy.id}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send({ title: policy.title, body, version: policy.version });
  }

  async function acknowledge(
    user: TestUser,
    policy: { id: string },
    version: number,
  ) {
    return http()
      .post(`/api/v1/policies/${policy.id}/acknowledge`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send({ version });
  }

  /** The policy tagged `tag` as `user` reads it. */
  async function read(user: TestUser, tag: string) {
    const res = await http()
      .get('/api/v1/policies')
      .query({ q: tag })
      .set('Cookie', await sessionFor(user))
      .expect(200);
    return (res.body as PolicyPage).items[0];
  }

  /** The ids of everyone `user` sees pending on the policy, across pages. */
  async function pendingIds(user: TestUser, policyId: string) {
    const cookie = await sessionFor(user);
    const ids: string[] = [];
    for (let page = 1; ; page += 1) {
      const res = await http()
        .get(`/api/v1/policies/${policyId}/pending`)
        .query({ page, pageSize: MAX_PAGE_SIZE })
        .set('Cookie', cookie)
        .expect(200);
      const body = res.body as PolicyPendingPage;
      ids.push(...body.items.map((person) => person.id));
      if (page * MAX_PAGE_SIZE >= body.total) return ids;
    }
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const mine = { in: userIds };
    await prisma.policyAcknowledgement.deleteMany({
      where: { OR: [{ userId: mine }, { policy: { createdById: mine } }] },
    });
    await prisma.policyChange.deleteMany({
      where: { policy: { createdById: mine } },
    });
    await prisma.policy.deleteMany({ where: { createdById: mine } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: mine, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: mine } });
    await app.close();
  });

  describe('POST /policies', () => {
    it.each<Role>(['BOSS', 'MANAGER'])(
      'a %s publishes version 1 (201), the author from the session, with its first log row',
      async (role) => {
        const user = await createDeepa(role);
        const created = await publish(user);
        expect(created).toMatchObject({
          title: `Leave ${created.tag}`,
          version: 1,
          createdBy: { id: user.id, role },
          archivedAt: null,
          acknowledgedAt: null,
        });
        // The author owes a tick too: the Owner counts themselves, a Manager is outside their own scope.
        expect(created.pendingCount).toBeGreaterThanOrEqual(
          role === 'BOSS' ? 1 : 0,
        );
        const log = await http()
          .get(`/api/v1/policies/${created.id}/changes`)
          .set('Cookie', await sessionFor(user))
          .expect(200);
        expect((log.body as PolicyChangePage).items).toMatchObject([
          { fromVersion: null, toVersion: 1, changedBy: { id: user.id } },
        ]);
      },
    );

    it.each<Role>(['TL', 'RECRUITER', 'ACCOUNTS'])(
      'a %s gets 403',
      async (role) => {
        const user = await createDeepa(role);
        await http()
          .post('/api/v1/policies')
          .set('Cookie', await sessionFor(user))
          .set('X-Requested-With', 'fetch')
          .send({ title: 'Hi', body: 'Hi' })
          .expect(403);
      },
    );

    it('rejects an empty title, extra fields and a missing header', async () => {
      const boss = await createDeepa('BOSS');
      const cookie = await sessionFor(boss);
      const res = await http()
        .post('/api/v1/policies')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ title: ' ', body: 'Hi' })
        .expect(400);
      expect(res.body.message).toContain('Enter a title.');
      await http()
        .post('/api/v1/policies')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ title: 'Hi', body: 'Hi', version: 9 })
        .expect(400);
      await http()
        .post('/api/v1/policies')
        .set('Cookie', cookie)
        .send({ title: 'Hi', body: 'Hi' })
        .expect(403);
    });
  });

  describe('GET /policies', () => {
    it('every role reads a policy; only the Owner and Managers get the pending count', async () => {
      const { boss, manager, accounts, tlA, recA } = await company();
      const { tag } = await publish(boss);
      for (const user of [boss, manager, accounts, tlA, recA]) {
        expect(await read(user, tag)).toMatchObject({
          title: `Leave ${tag}`,
          acknowledgedAt: null,
        });
      }
      expect((await read(recA, tag))?.pendingCount).toBeNull();
      expect((await read(tlA, tag))?.pendingCount).toBeNull();
      expect((await read(accounts, tag))?.pendingCount).toBeNull();
      expect((await read(manager, tag))?.pendingCount).toBe(5);
      expect((await read(boss, tag))?.pendingCount).toBeGreaterThanOrEqual(7);
    });

    it('rejects a page size over the limit (400)', async () => {
      const { recA } = await company();
      await http()
        .get('/api/v1/policies')
        .query({ pageSize: 1000 })
        .set('Cookie', await sessionFor(recA))
        .expect(400);
    });
  });

  describe('POST /policies/:id/acknowledge', () => {
    it('ticks the current version once; a second tick is a harmless 200', async () => {
      const { boss, recA } = await company();
      const policy = await publish(boss);
      const first = await acknowledge(recA, policy, 1).then((res) => {
        expect(res.status).toBe(200);
        return res.body as PolicyResponse;
      });
      expect(first.acknowledgedAt).not.toBeNull();
      const again = await acknowledge(recA, policy, 1);
      expect(again.status).toBe(200);
      expect(again.body.acknowledgedAt).toBe(first.acknowledgedAt);
      expect(
        await prisma.policyAcknowledgement.count({
          where: { policyId: policy.id, userId: recA.id },
        }),
      ).toBe(1);
    });

    it('concurrent ticks keep one row and all answer 200', async () => {
      const { boss, tlA } = await company();
      const policy = await publish(boss);
      const results = await Promise.all(
        [1, 2, 3].map(() => acknowledge(tlA, policy, 1)),
      );
      expect(results.map((res) => res.status)).toEqual([200, 200, 200]);
      expect(
        await prisma.policyAcknowledgement.count({
          where: { policyId: policy.id, userId: tlA.id },
        }),
      ).toBe(1);
    });

    it('a version that is not current is a 409 and records nothing', async () => {
      const { boss, recA } = await company();
      const policy = await publish(boss);
      expect((await acknowledge(recA, policy, 2)).status).toBe(409);
      expect(
        await prisma.policyAcknowledgement.count({
          where: { policyId: policy.id },
        }),
      ).toBe(0);
    });

    it('an unknown or archived policy is a 404', async () => {
      const { boss, recA } = await company();
      const policy = await publish(boss);
      await http()
        .post(`/api/v1/policies/${policy.id}/archive`)
        .set('Cookie', await sessionFor(boss))
        .set('X-Requested-With', 'fetch')
        .expect(200);
      expect((await acknowledge(recA, policy, 1)).status).toBe(404);
      expect((await acknowledge(recA, { id: randomUUID() }, 1)).status).toBe(
        404,
      );
    });
  });

  describe('Revising asks everyone again (acceptance)', () => {
    it('a new version puts everyone back on the pending list, and the Owner sees them', async () => {
      const { boss, manager, accounts, tlA, tlB, recA, recB } = await company();
      const everyone = [manager, accounts, tlA, tlB, recA, recB];
      const policy = await publish(boss);
      for (const user of everyone) {
        expect((await acknowledge(user, policy, 1)).status).toBe(200);
      }
      const done = await pendingIds(boss, policy.id);
      for (const user of everyone) expect(done).not.toContain(user.id);

      const revised = await revise(boss, policy, 'Apply two weeks ahead.');
      expect(revised.status).toBe(200);
      expect(revised.body).toMatchObject({ version: 2, acknowledgedAt: null });

      const owing = await pendingIds(boss, policy.id);
      for (const user of everyone) expect(owing).toContain(user.id);
      expect((await read(recA, policy.tag))?.acknowledgedAt).toBeNull();

      expect((await acknowledge(recA, policy, 2)).status).toBe(200);
      expect(await pendingIds(boss, policy.id)).not.toContain(recA.id);
      expect((await read(recA, policy.tag))?.acknowledgedAt).not.toBeNull();
    });

    it('logs each revision with the new text, newest first', async () => {
      const { boss, manager } = await company();
      const policy = await publish(boss);
      const second = await revise(manager, policy, 'Two weeks.');
      await revise(boss, second.body as PolicyResponse, 'Three weeks.').then(
        (res) => expect(res.status).toBe(200),
      );
      const res = await http()
        .get(`/api/v1/policies/${policy.id}/changes`)
        .set('Cookie', await sessionFor(boss))
        .expect(200);
      expect((res.body as PolicyChangePage).items).toMatchObject([
        {
          fromVersion: 2,
          toVersion: 3,
          body: 'Three weeks.',
          changedBy: { id: boss.id },
        },
        {
          fromVersion: 1,
          toVersion: 2,
          body: 'Two weeks.',
          changedBy: { id: manager.id },
        },
        { fromVersion: null, toVersion: 1 },
      ]);
    });

    it('an edit that changes nothing is a 400; one from an older version is a 409', async () => {
      const { boss } = await company();
      const policy = await publish(boss);
      expect((await revise(boss, policy, 'Apply a week ahead.')).status).toBe(
        400,
      );
      expect((await revise(boss, policy, 'Two weeks.')).status).toBe(200);
      expect((await revise(boss, policy, 'Three weeks.')).status).toBe(409);
      expect((await read(boss, policy.tag))?.version).toBe(2);
    });

    it('two revisions at once give versions 2 and 3 never twice 2', async () => {
      const { boss } = await company();
      const policy = await publish(boss);
      const results = await Promise.all([
        revise(boss, policy, 'Two weeks.'),
        revise(boss, policy, 'Three weeks.'),
      ]);
      expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
      expect(
        await prisma.policyChange.count({ where: { policyId: policy.id } }),
      ).toBe(2);
    });

    it.each<Role>(['TL', 'RECRUITER', 'ACCOUNTS'])(
      'a %s gets 403',
      async (role) => {
        const { boss } = await company();
        const policy = await publish(boss);
        const user = await createDeepa(role);
        expect((await revise(user, policy, 'Two weeks.')).status).toBe(403);
      },
    );
  });

  describe('GET /policies/:id/pending', () => {
    it('a Manager sees only people in their own chain, and the Owner sees them all', async () => {
      const mine = await company();
      const other = await company();
      const policy = await publish(mine.boss);
      expect((await acknowledge(mine.recA, policy, 1)).status).toBe(200);

      const seen = await pendingIds(mine.manager, policy.id);
      expect(seen.sort()).toEqual(
        [mine.accounts, mine.tlA, mine.tlB, mine.recB].map((u) => u.id).sort(),
      );
      const all = await pendingIds(mine.boss, policy.id);
      for (const user of [
        other.manager,
        other.recA,
        mine.manager,
        other.boss,
      ]) {
        expect(all).toContain(user.id);
      }
      expect(seen).not.toContain(other.recA.id);
    });

    it('leaves out archived people', async () => {
      const { boss, manager, recA } = await company();
      const policy = await publish(boss);
      await prisma.user.update({
        where: { id: recA.id },
        data: { archivedAt: new Date() },
      });
      expect(await pendingIds(manager, policy.id)).not.toContain(recA.id);
    });

    it.each<Role>(['TL', 'RECRUITER', 'ACCOUNTS'])(
      'a %s gets 403',
      async (role) => {
        const { boss } = await company();
        const policy = await publish(boss);
        const user = await createDeepa(role);
        await http()
          .get(`/api/v1/policies/${policy.id}/pending`)
          .set('Cookie', await sessionFor(user))
          .expect(403);
      },
    );
  });

  describe('POST /policies/:id/archive', () => {
    it('hides the policy from the list (200); a second archive is a 404; the log stays', async () => {
      const { boss, manager, recA } = await company();
      const policy = await publish(boss);
      const res = await http()
        .post(`/api/v1/policies/${policy.id}/archive`)
        .set('Cookie', await sessionFor(manager))
        .set('X-Requested-With', 'fetch')
        .expect(200);
      expect(res.body.archivedAt).not.toBeNull();
      expect(await read(recA, policy.tag)).toBeUndefined();
      await http()
        .post(`/api/v1/policies/${policy.id}/archive`)
        .set('Cookie', await sessionFor(boss))
        .set('X-Requested-With', 'fetch')
        .expect(404);
      await http()
        .get(`/api/v1/policies/${policy.id}/pending`)
        .set('Cookie', await sessionFor(boss))
        .expect(404);
      await http()
        .get(`/api/v1/policies/${policy.id}/changes`)
        .set('Cookie', await sessionFor(boss))
        .expect(200);
      expect((await revise(boss, policy, 'Two weeks.')).status).toBe(404);
    });

    it('a Recruiter gets 403', async () => {
      const { boss, recA } = await company();
      const policy = await publish(boss);
      await http()
        .post(`/api/v1/policies/${policy.id}/archive`)
        .set('Cookie', await sessionFor(recA))
        .set('X-Requested-With', 'fetch')
        .expect(403);
    });
  });

  describe('GET /policies/:id/changes', () => {
    it('is for the Owner and Managers; a Recruiter gets 403', async () => {
      const { boss, recA } = await company();
      const policy = await publish(boss);
      await http()
        .get(`/api/v1/policies/${policy.id}/changes`)
        .set('Cookie', await sessionFor(recA))
        .expect(403);
    });
  });
});
