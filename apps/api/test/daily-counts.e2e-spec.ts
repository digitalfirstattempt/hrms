import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import type { DailyCountMonthResponse } from './../src/daily-counts/dto/daily-counts.response.js';
import type { LeaderboardPage } from './../src/performance/dto/performance.response.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

/**
 * Calls and activity (T-796, F-081, D-130): a person types in their own four counts for a day; a Recruiter's logged
 * day shows in their month total, a TL sees the team on the leaderboard and in each person's month, and a day cannot be
 * edited after its month is locked (the Owner corrects it, with a reason).
 */
describe('Daily counts (e2e, T-796)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const today = indiaDay(new Date());
  const month = today.slice(0, 7);
  const counts = { calls: 40, lineups: 6, interviews: 3, selections: 1 };
  // Far enough back that its grace period is over whatever day the suite runs.
  const lockedDay = '2020-03-10';

  let owner: TestUser;
  let manager: TestUser;
  let tl: TestUser;
  let otherTl: TestUser;
  let ann: TestUser;
  let bob: TestUser;
  let lone: TestUser;
  let outsider: TestUser;
  let accounts: TestUser;

  const person = (role: Role, label: string, reportsToId: string | null) =>
    createDeepa(role, reportsToId, { name: `Deepa ${run} ${label}` });

  async function call(
    method: 'get' | 'put',
    user: TestUser | null,
    path: string,
    payload: object = {},
  ) {
    const req = request(app.getHttpServer())[method](`/api/v1${path}`);
    if (user) req.set('Cookie', await sessionFor(user));
    return method === 'get'
      ? req.query(payload)
      : req.set('X-Requested-With', 'fetch').send(payload);
  }

  const save = (user: TestUser, day: string, extra: object = counts) =>
    call('put', user, '/daily-counts/me', { day, ...extra });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    owner = await person('BOSS', 'owner', null);
    manager = await person('MANAGER', 'manager', owner.id);
    tl = await person('TL', 'tl', manager.id);
    otherTl = await person('TL', 'other tl', manager.id);
    ann = await person('RECRUITER', 'ann', tl.id);
    bob = await person('RECRUITER', 'bob', otherTl.id);
    lone = await person('MANAGER', 'lone manager', owner.id);
    outsider = await person('RECRUITER', 'outsider', lone.id);
    accounts = await person('ACCOUNTS', 'accounts', manager.id);
  });

  afterAll(async () => {
    const mine = { dailyCount: { userId: { in: userIds } } };
    await prisma.dailyCountChange.deleteMany({ where: mine });
    await prisma.dailyCount.deleteMany({ where: { userId: { in: userIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('a person logs their own day', () => {
    it('needs a session and the right role', async () => {
      await call('get', null, '/daily-counts/me').then((r) =>
        expect(r.status).toBe(401),
      );
      for (const user of [owner, accounts]) {
        expect((await call('get', user, '/daily-counts/me')).status).toBe(403);
        expect((await save(user, today)).status).toBe(403);
      }
    });

    it('needs X-Requested-With on a write', async () => {
      const res = await request(app.getHttpServer())
        .put('/api/v1/daily-counts/me')
        .set('Cookie', await sessionFor(ann))
        .send({ day: today, ...counts });
      expect(res.status).toBe(403);
    });

    it('adds a logged day to the month total, and saving again replaces it', async () => {
      const first = await save(ann, today);
      expect(first.status).toBe(200);
      expect(first.body).toEqual({ day: today, ...counts });
      const yesterday = addDays(today, -1);
      const sameMonth = yesterday.slice(0, 7) === month;
      if (sameMonth) {
        await save(ann, yesterday, {
          calls: 10,
          lineups: 1,
          interviews: 0,
          selections: 0,
        });
      }
      await save(ann, today, { ...counts, calls: 50 });
      const res = await call('get', ann, '/daily-counts/me', { month });
      expect(res.status).toBe(200);
      const body = res.body as DailyCountMonthResponse;
      expect(body.locked).toBe(false);
      expect(body.days.find((d) => d.day === today)).toMatchObject({
        calls: 50,
      });
      expect(body.totals.calls).toBe(50 + (sameMonth ? 10 : 0));
      expect(body.totals.lineups).toBe(6 + (sameMonth ? 1 : 0));
      const rows = await prisma.dailyCount.count({
        where: { userId: ann.id, day: toDbDate(today) },
      });
      expect(rows).toBe(1);
    });

    it('audits a change with the old and new counts, and a no-op save writes nothing', async () => {
      const row = await prisma.dailyCount.findFirstOrThrow({
        where: { userId: ann.id, day: toDbDate(today) },
        select: { id: true },
      });
      const before = await prisma.dailyCountChange.findMany({
        where: { dailyCountId: row.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(before).toHaveLength(2);
      expect(before[0]).toMatchObject({ fromValue: null, toValue: counts });
      expect(before[1]).toMatchObject({
        fromValue: counts,
        toValue: { ...counts, calls: 50 },
        changedById: ann.id,
        reason: null,
      });
      await save(ann, today, { ...counts, calls: 50 });
      const after = await prisma.dailyCountChange.count({
        where: { dailyCountId: row.id },
      });
      expect(after).toBe(2);
    });

    it('refuses bad input with 400', async () => {
      const cases = [
        { day: addDays(today, 1), ...counts },
        { day: '2026-02-31', ...counts },
        { day: 'today', ...counts },
        { day: today, ...counts, calls: -1 },
        { day: today, ...counts, calls: 1001 },
        { day: today, ...counts, lineups: 1.5 },
        { day: today, calls: 1, lineups: 1, interviews: 1 },
        { day: today, ...counts, userId: bob.id },
      ];
      for (const body of cases) {
        const res = await call('put', ann, '/daily-counts/me', body);
        expect(res.status, JSON.stringify(body)).toBe(400);
      }
    });

    it('lets a Manager and a TL log their own day too', async () => {
      for (const user of [manager, tl]) {
        expect((await save(user, today)).status).toBe(200);
      }
    });
  });

  describe('the month lock', () => {
    it('refuses an edit of a month past its grace days with 409 and leaves no row', async () => {
      const res = await save(ann, lockedDay);
      expect(res.status).toBe(409);
      expect(
        await prisma.dailyCount.count({
          where: { userId: ann.id, day: toDbDate(lockedDay) },
        }),
      ).toBe(0);
      const month = (
        await call('get', ann, '/daily-counts/me', { month: '2020-03' })
      ).body as DailyCountMonthResponse;
      expect(month).toMatchObject({
        locked: true,
        editableUntil: '2020-04-03',
      });
    });

    it('lets only the Owner correct a locked day, with a reason, and audits it', async () => {
      const body = { userId: ann.id, day: lockedDay, ...counts };
      for (const user of [manager, tl, ann, accounts]) {
        expect((await call('put', user, '/daily-counts', body)).status).toBe(
          403,
        );
      }
      expect((await call('put', owner, '/daily-counts', body)).status).toBe(
        400,
      );
      const ok = await call('put', owner, '/daily-counts', {
        ...body,
        reason: 'Forgot to log',
      });
      expect(ok.status).toBe(200);
      const row = await prisma.dailyCount.findFirstOrThrow({
        where: { userId: ann.id, day: toDbDate(lockedDay) },
        select: { id: true, enteredById: true },
      });
      expect(row.enteredById).toBe(owner.id);
      const log = await prisma.dailyCountChange.findFirstOrThrow({
        where: { dailyCountId: row.id },
      });
      expect(log).toMatchObject({
        reason: 'Forgot to log',
        changedById: owner.id,
      });
      // The person still cannot edit it.
      expect((await save(ann, lockedDay)).status).toBe(409);
      // The Owner can only correct people who keep counts.
      expect(
        (
          await call('put', owner, '/daily-counts', {
            ...body,
            userId: accounts.id,
            reason: 'x',
          })
        ).status,
      ).toBe(404);
    });
  });

  describe('who sees whose month', () => {
    it('lets a TL, their Manager and the Owner read a person in scope, nobody else', async () => {
      const path = `/daily-counts/people/${ann.id}`;
      for (const user of [tl, manager, owner]) {
        const res = await call('get', user, path, { month });
        expect(res.status).toBe(200);
        expect(res.body.person).toEqual({
          id: ann.id,
          name: ann.name,
          role: 'RECRUITER',
        });
        expect(res.body.totals.calls).toBeGreaterThanOrEqual(50);
      }
      for (const user of [otherTl, lone]) {
        expect((await call('get', user, path)).status).toBe(404);
      }
      for (const user of [ann, outsider, accounts]) {
        expect((await call('get', user, path)).status).toBe(403);
      }
      expect(
        (await call('get', owner, `/daily-counts/people/${accounts.id}`))
          .status,
      ).toBe(404);
    });

    it('puts the month totals on the leaderboard by scope', async () => {
      await save(bob, today, {
        calls: 7,
        lineups: 0,
        interviews: 0,
        selections: 0,
      });
      const rows = async (user: TestUser) => {
        // Only this file's people (named with the run's tag): the Owner ranks everyone in a database shared with
        // other files, so a fixed page can miss them (T-799).
        const res = await call('get', user, '/performance/leaderboard', {
          month,
          q: run,
          pageSize: 100,
        });
        expect(res.status).toBe(200);
        return (res.body as LeaderboardPage).items;
      };
      const tlRows = await rows(tl);
      expect(tlRows.map((r) => r.userId)).toEqual([ann.id]);
      expect(tlRows[0].activity.calls).toBeGreaterThanOrEqual(50);
      expect(tlRows[0].activity.lineups).toBeGreaterThanOrEqual(6);
      const managerRows = await rows(manager);
      expect(managerRows.map((r) => r.userId).sort()).toEqual(
        [ann.id, bob.id].sort(),
      );
      expect(managerRows.find((r) => r.userId === bob.id)?.activity).toEqual({
        calls: 7,
        lineups: 0,
        interviews: 0,
        selections: 0,
      });
      // A recruiter with nothing logged reads zeros.
      const ownerRows = await rows(owner);
      expect(ownerRows.find((r) => r.userId === outsider.id)?.activity).toEqual(
        { calls: 0, lineups: 0, interviews: 0, selections: 0 },
      );
    });
  });
});
