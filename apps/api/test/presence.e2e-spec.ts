import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  forgetCheckIns,
  sessionFor,
  userIds,
} from './helpers.js';

describe('Live team presence (e2e, T-798, F-054)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({});

  /**
   * A person with a name no other file's people share, so the board can be filtered to them: the
   * Owner's board lists every person in the database, sorted by name (all "Deepa"), so one read
   * of `pageSize=100` can miss a person once many files have people in the database (T-799).
   */
  const deepa = (role: Role, reportsToId?: string) =>
    createDeepa(role, reportsToId, { name: `Deepa ${randomUUID()}` });

  /** Owner → Manager → TL → Recruiter, plus a second TL and recruiter under the same Manager. */
  async function org() {
    const boss = await deepa('BOSS');
    const manager = await deepa('MANAGER', boss.id);
    const tl = await deepa('TL', manager.id);
    const recruiter = await deepa('RECRUITER', tl.id);
    const otherTl = await deepa('TL', manager.id);
    const otherRecruiter = await deepa('RECRUITER', otherTl.id);
    return { boss, manager, tl, recruiter, otherTl, otherRecruiter };
  }

  /** `person`'s presence as `caller` reads it, by the person's unique email on the directory. */
  async function directoryPresence(caller: TestUser, person: TestUser) {
    const res = await get(
      await sessionFor(caller),
      `/employees?q=${encodeURIComponent(person.email)}`,
    ).expect(200);
    expect(res.body.items).toHaveLength(1);
    return res.body.items[0].presence as string | null;
  }

  /** The board row of `person` as `caller` reads it, found by the person's unique name. */
  async function boardRow(caller: TestUser, person: TestUser) {
    const res = await get(
      await sessionFor(caller),
      `/attendance/presence?q=${encodeURIComponent(person.name)}&pageSize=100`,
    ).expect(200);
    return (
      res.body.items as { person: { id: string }; status: string }[]
    ).find((i) => i.person.id === person.id);
  }

  const ageActivity = (user: TestUser, minutes: number) =>
    prisma.userPresence.update({
      where: { userId: user.id },
      data: { lastActiveAt: new Date(Date.now() - minutes * 60_000) },
    });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    // Breaks and presence rows go with their day and person (ON DELETE CASCADE).
    await prisma.attendanceDay.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.attendanceRuleOverride.deleteMany({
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

  it('shows online, idle after the threshold, on break, then offline after check-out (acceptance)', async () => {
    const { tl, recruiter } = await org();
    const mine = await sessionFor(recruiter);
    // Signing in checked them in (T-818); clear it to see the person before the day starts.
    await forgetCheckIns(prisma, recruiter);
    expect((await boardRow(tl, recruiter))?.status).toBe('OFFLINE');

    await post(mine, '/attendance/check-in').expect(200);
    expect((await boardRow(tl, recruiter))?.status).toBe('ONLINE');
    expect(await directoryPresence(tl, recruiter)).toBe('ONLINE');

    // Stops sending requests: 11 minutes of quiet against the default 10-minute threshold.
    await ageActivity(recruiter, 11);
    expect((await boardRow(tl, recruiter))?.status).toBe('IDLE');
    expect(await directoryPresence(tl, recruiter)).toBe('IDLE');

    // A break wins over idle, and the response says since when.
    const started = await post(mine, '/attendance/break/start').expect(200);
    expect(started.body.breakStartedAt).toEqual(expect.any(String));
    expect((await boardRow(tl, recruiter))?.status).toBe('ON_BREAK');
    expect(await directoryPresence(tl, recruiter)).toBe('ON_BREAK');
    const today = await get(mine, '/attendance/today').expect(200);
    expect(today.body.breakStartedAt).toBe(started.body.breakStartedAt);

    const ended = await post(mine, '/attendance/break/end').expect(200);
    expect(ended.body.breakStartedAt).toBeNull();
    expect((await boardRow(tl, recruiter))?.status).not.toBe('ON_BREAK');

    await post(mine, '/attendance/check-out').expect(200);
    expect((await boardRow(tl, recruiter))?.status).toBe('OFFLINE');
  });

  it('check-out ends a break that is still open', async () => {
    const { recruiter } = await org();
    const mine = await sessionFor(recruiter);
    await post(mine, '/attendance/break/start').expect(200);
    await post(mine, '/attendance/check-out').expect(200);
    const rows = await prisma.attendanceBreak.findMany({
      where: { attendanceDay: { userId: recruiter.id } },
      select: { endedAt: true },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.endedAt).not.toBeNull();
  });

  describe('breaks', () => {
    it('are 409 before a check-in, twice in a row, and when none is open', async () => {
      const { recruiter } = await org();
      const mine = await sessionFor(recruiter);
      await forgetCheckIns(prisma, recruiter);
      expect(
        (await post(mine, '/attendance/break/start').expect(409)).body.message,
      ).toBe('Check in before you start a break.');
      expect(
        (await post(mine, '/attendance/break/end').expect(409)).body.message,
      ).toBe('You are not on a break.');
      await post(mine, '/attendance/check-in').expect(200);
      await post(mine, '/attendance/break/start').expect(200);
      expect(
        (await post(mine, '/attendance/break/start').expect(409)).body.message,
      ).toBe('You are already on a break.');
      await post(mine, '/attendance/break/end').expect(200);
      expect(
        (await post(mine, '/attendance/break/end').expect(409)).body.message,
      ).toBe('You are not on a break.');
      // A person may take more than one break in a day.
      await post(mine, '/attendance/break/start').expect(200);
    });

    it('need the X-Requested-With header', async () => {
      const { recruiter } = await org();
      await http()
        .post('/api/v1/attendance/break/start')
        .set('Cookie', await sessionFor(recruiter))
        .expect(403);
    });
  });

  describe('scope', () => {
    it('a TL sees only their team, a Manager their chain, the Owner everyone (acceptance)', async () => {
      const { boss, manager, tl, recruiter, otherTl, otherRecruiter } =
        await org();
      // Signing in checks them in (T-818).
      for (const person of [recruiter, otherRecruiter])
        await sessionFor(person);
      expect(await boardRow(tl, recruiter)).toBeDefined();
      expect(await boardRow(tl, otherRecruiter)).toBeUndefined();
      expect(await boardRow(otherTl, otherRecruiter)).toBeDefined();
      expect(await boardRow(manager, recruiter)).toBeDefined();
      expect(await boardRow(manager, otherRecruiter)).toBeDefined();
      expect(await boardRow(boss, otherRecruiter)).toBeDefined();
      // Archived people are not on the board.
      await prisma.user.update({
        where: { id: otherRecruiter.id },
        data: { archivedAt: new Date() },
      });
      expect(await boardRow(boss, otherRecruiter)).toBeUndefined();
    });

    it('the directory shows presence to leads for their scope and null elsewhere', async () => {
      const { manager, tl, recruiter, otherRecruiter } = await org();
      // Signing in checked them in; a request makes them active (sign-in alone is not, D-132).
      await get(await sessionFor(recruiter), '/attendance/today').expect(200);
      expect(await directoryPresence(tl, recruiter)).toBe('ONLINE');
      expect(await directoryPresence(manager, recruiter)).toBe('ONLINE');
      // Outside the TL's team, and a recruiter asking about a colleague or themselves.
      expect(await directoryPresence(tl, otherRecruiter)).toBeNull();
      expect(await directoryPresence(otherRecruiter, recruiter)).toBeNull();
      expect(await directoryPresence(recruiter, recruiter)).toBeNull();
    });

    it('is 403 for a Recruiter and for Accounts', async () => {
      const { boss, recruiter } = await org();
      const accounts = await createDeepa('ACCOUNTS', boss.id);
      for (const user of [recruiter, accounts]) {
        await get(await sessionFor(user), '/attendance/presence').expect(403);
      }
    });
  });

  describe('activity', () => {
    it('records a signed-in request, but not the polls (the bell, the board)', async () => {
      const { boss, tl, recruiter } = await org();
      const count = (user: TestUser) =>
        prisma.userPresence.count({ where: { userId: user.id } });
      const bell = await sessionFor(recruiter);
      await get(bell, '/notifications/unread-count').expect(200);
      expect(await count(recruiter)).toBe(0);
      await get(await sessionFor(tl), '/attendance/presence').expect(200);
      expect(await count(tl)).toBe(0);
      await get(bell, '/attendance/today').expect(200);
      expect(await count(recruiter)).toBe(1);
      expect(await count(boss)).toBe(0);
    });

    it('a person checked in with no recorded activity reads Idle until a request counts', async () => {
      const { tl, recruiter } = await org();
      await prisma.attendanceDay.create({
        data: {
          userId: recruiter.id,
          day: toDbDate(indiaDay(new Date())),
          checkInAt: new Date(),
        },
      });
      const board = await boardRow(tl, recruiter);
      expect(board?.status).toBe('IDLE');
    });
  });

  it('the idle threshold is an Owner setting with a default of 5 minutes (T-2041)', async () => {
    const { boss, manager } = await org();
    const list = await get(await sessionFor(boss), '/settings/app').expect(200);
    const setting = (list.body as { key: string; value: number }[]).find(
      (s) => s.key === 'presence.idleMinutes',
    );
    expect(setting).toMatchObject({ value: 5 });
    await get(await sessionFor(manager), '/settings/app').expect(403);
    const board = await get(await sessionFor(boss), '/attendance/presence');
    expect(board.body.idleMinutes).toBe(5);
  });

  it('a department rule gives its people their own idle threshold, on the board and in their today view (T-2331)', async () => {
    const { boss, manager } = await org();
    const department = `Idle ${randomUUID()}`;
    const quick = await createDeepa('RECRUITER', manager.id, {
      name: `Deepa ${randomUUID()}`,
      department,
    });
    const plain = await createDeepa('RECRUITER', manager.id, {
      name: `Deepa ${randomUUID()}`,
    });
    await prisma.attendanceRuleOverride.create({
      data: {
        agencyId: boss.agencyId,
        scopeKind: 'DEPARTMENT',
        scopeValue: department.toLowerCase(),
        scopeLabel: department,
        idleMinutes: 2,
        reason: 'e2e idle',
        createdById: boss.id,
      },
    });
    for (const person of [quick, plain]) {
      await sessionFor(person);
      await forgetCheckIns(prisma, person);
      await post(await sessionFor(person), '/attendance/check-in').expect(200);
      // Quiet for 3 minutes: Online under the agency's 5, Idle under the department's 2.
      await ageActivity(person, 3);
    }
    expect((await boardRow(manager, quick))?.status).toBe('IDLE');
    expect((await boardRow(manager, plain))?.status).toBe('ONLINE');
    const row = await get(
      await sessionFor(manager),
      `/attendance/presence?q=${encodeURIComponent(quick.name)}`,
    ).expect(200);
    expect(row.body.items[0].idleMinutes).toBe(2);
    expect(row.body.idleMinutes).toBe(5);
    const today = await get(await sessionFor(quick), '/attendance/today');
    expect(today.body.idleMinutes).toBe(2);
    const own = await get(await sessionFor(plain), '/attendance/today');
    expect(own.body.idleMinutes).toBe(5);
  });
});
