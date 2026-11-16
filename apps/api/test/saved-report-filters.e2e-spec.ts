import { INestApplication } from '@nestjs/common';
import { REPORT_STATUS_FILTER, SAVED_FILTERS_PER_REPORT_MAX } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

type Saved = {
  id: string;
  kind: string;
  name: string;
  q: string | null;
  status: string | null;
  costCentre: string | null;
  tab: string | null;
  period: string | null;
  people: string[];
};

/**
 * Saved report filters (T-1909, D-1909): a person saves, reopens and deletes a named filter set on a report, own scope
 * only. Not a report builder: only the report's own search, status and cost centre are kept.
 */
describe('Saved report filters (e2e, T-1909)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let recruiter: TestUser;

  const status = REPORT_STATUS_FILTER.CLIENT?.values[0];

  const cookies = new Map<string, string>();
  const cookie = (user: TestUser) => cookies.get(user.id) ?? '';
  const get = (user: TestUser, path: string) =>
    request(app.getHttpServer())
      .get(`/api/v1${path}`)
      .set('Cookie', cookie(user));
  const post = (user: TestUser, body: object) =>
    request(app.getHttpServer())
      .post('/api/v1/report-filters')
      .set('X-Requested-With', 'fetch')
      .set('Cookie', cookie(user))
      .send(body);
  const del = (user: TestUser, id: string) =>
    request(app.getHttpServer())
      .delete(`/api/v1/report-filters/${id}`)
      .set('X-Requested-With', 'fetch')
      .set('Cookie', cookie(user));

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    recruiter = await createDeepa('RECRUITER', manager.id);
    for (const user of [boss, manager, otherManager, recruiter]) {
      cookies.set(user.id, await sessionFor(user));
    }
  });

  afterAll(async () => {
    await prisma.savedReportFilter.deleteMany({
      where: { ownerId: { in: userIds } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: userIds }, role: 'RECRUITER' },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('needs a session', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/report-filters')
      .expect(401);
  });

  it('saves a named filter set, lists it back and deletes it', async () => {
    expect(status).toBeDefined();
    const created = await post(manager, {
      kind: 'CLIENT',
      name: '  Active   clients ',
      q: ' Deepa ',
      status,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const saved = created.body as Saved;
    expect(saved).toMatchObject({
      kind: 'CLIENT',
      name: 'Active clients',
      q: 'Deepa',
      status,
      costCentre: null,
    });

    const list = await get(manager, '/report-filters?kind=CLIENT');
    expect(list.status).toBe(200);
    expect((list.body.items as Saved[]).map((s) => s.id)).toContain(saved.id);
    expect(list.body).toMatchObject({ page: 1 });

    await del(manager, saved.id).expect(204);
    const after = await get(manager, '/report-filters?kind=CLIENT');
    expect((after.body.items as Saved[]).map((s) => s.id)).not.toContain(
      saved.id,
    );
    // Archived, not removed.
    const row = await prisma.savedReportFilter.findUnique({
      where: { id: saved.id },
    });
    expect(row?.archivedAt).not.toBeNull();
    await del(manager, saved.id).expect(404);
  });

  it('keeps each person’s sets private, the Owner’s included', async () => {
    const mine = (
      await post(manager, { kind: 'CLIENT', name: 'Private one', q: 'x' })
    ).body as Saved;
    for (const other of [otherManager, boss]) {
      const list = await get(other, '/report-filters');
      expect(list.status).toBe(200);
      expect((list.body.items as Saved[]).map((s) => s.id)).not.toContain(
        mine.id,
      );
      await del(other, mine.id).expect(404);
    }
    const still = await get(manager, '/report-filters');
    expect((still.body.items as Saved[]).map((s) => s.id)).toContain(mine.id);
  });

  it('refuses a name already used for the report, an empty set and a bad filter', async () => {
    await post(manager, { kind: 'CLIENT', name: 'Dup', q: 'x' }).expect(201);
    const dup = await post(manager, {
      kind: 'CLIENT',
      name: 'dup',
      q: 'y',
    });
    expect(dup.status).toBe(409);
    // The same name on another report is fine.
    await post(manager, { kind: 'JOB', name: 'Dup', q: 'x' }).expect(201);
    expect(
      (await post(manager, { kind: 'CLIENT', name: 'Nothing set' })).status,
    ).toBe(400);
    expect(
      (
        await post(manager, {
          kind: 'CLIENT',
          name: 'Bad status',
          status: 'NOT_A_STATUS',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post(manager, {
          kind: 'CLIENT',
          name: 'Cost centre',
          costCentre: 'CC1',
        })
      ).status,
    ).toBe(400);
    expect(
      (await post(manager, { kind: 'NOPE', name: 'x', q: 'y' })).status,
    ).toBe(400);
  });

  it('caps the sets one person keeps per report', async () => {
    const owner = await createDeepa('MANAGER', boss.id);
    cookies.set(owner.id, await sessionFor(owner));
    for (let i = 0; i < SAVED_FILTERS_PER_REPORT_MAX; i++) {
      await post(owner, { kind: 'VENDOR', name: `Set ${i}`, q: 'x' }).expect(
        201,
      );
    }
    const over = await post(owner, {
      kind: 'VENDOR',
      name: 'One more',
      q: 'x',
    });
    expect(over.status).toBe(409);
  });

  it('is closed to a role that cannot open any report', async () => {
    const res = await post(recruiter, { kind: 'CLIENT', name: 'Mine', q: 'x' });
    expect(res.status).toBe(403);
    expect((await get(recruiter, '/report-filters')).status).toBe(403);
  });

  describe('tabs and relative periods (T-1923, D-2031)', () => {
    it('saves a relative period on a standard report and keeps it by name', async () => {
      const res = await post(manager, {
        kind: 'CLIENT',
        name: 'This month clients',
        period: 'THIS_MONTH',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body).toMatchObject({
        kind: 'CLIENT',
        tab: null,
        period: 'THIS_MONTH',
        q: null,
      });
      expect(
        (await post(manager, { kind: 'CLIENT', name: 'Bad', period: 'FOREVER' }))
          .status,
      ).toBe(400);
    });

    it('saves dropouts, workload and compare sets under their own tab, apart from the Recruiter report', async () => {
      const drop = await post(manager, {
        tab: 'DROPOUTS',
        name: 'Last 30 days',
        period: 'LAST_30_DAYS',
      });
      expect(drop.status, JSON.stringify(drop.body)).toBe(201);
      expect(drop.body).toMatchObject({
        kind: 'RECRUITER',
        tab: 'DROPOUTS',
        period: 'LAST_30_DAYS',
      });
      const work = await post(manager, {
        tab: 'WORKLOAD',
        name: 'Deepa team',
        q: 'Deepa',
      });
      expect(work.status, JSON.stringify(work.body)).toBe(201);
      const compare = await post(manager, {
        tab: 'COMPARE',
        name: 'Two of us',
        period: 'LAST_MONTH',
        people: [recruiter.id, manager.id, recruiter.id],
      });
      expect(compare.status, JSON.stringify(compare.body)).toBe(201);
      expect((compare.body as Saved).people).toEqual([recruiter.id, manager.id]);

      const names = async (query: string) =>
        ((await get(manager, `/report-filters${query}`)).body.items as Saved[]).map(
          (s) => s.name,
        );
      expect(await names('?tab=DROPOUTS')).toEqual(['Last 30 days']);
      expect(await names('?tab=WORKLOAD')).toEqual(['Deepa team']);
      expect(await names('?tab=COMPARE')).toEqual(['Two of us']);
      // The Recruiter report's own list holds none of them.
      expect(await names('?kind=RECRUITER')).toEqual([]);
    });

    it('keeps each tab to the fields it has', async () => {
      const bad = async (body: object) =>
        (await post(manager, { name: 'Nope', ...body })).status;
      expect(await bad({ tab: 'WORKLOAD', period: 'THIS_MONTH' })).toBe(400);
      expect(await bad({ tab: 'DROPOUTS', q: 'x' })).toBe(400);
      expect(await bad({ tab: 'COMPARE', period: 'LAST_7_DAYS' })).toBe(400);
      expect(await bad({ tab: 'DROPOUTS', status })).toBe(400);
      expect(await bad({ tab: 'DROPOUTS' })).toBe(400);
      expect(await bad({ q: 'x' })).toBe(400);
      expect(await bad({ kind: 'CLIENT', q: 'x', people: [recruiter.id] })).toBe(
        400,
      );
      expect(
        await bad({
          tab: 'COMPARE',
          people: Array.from({ length: 6 }, () => recruiter.id),
        }),
      ).toBe(400);
      expect(await bad({ tab: 'COMPARE', people: ['not-an-id'] })).toBe(400);
    });

    it('is private, and closed to a role that opens no report', async () => {
      const mine = (
        await post(manager, { tab: 'DROPOUTS', name: 'Mine', period: 'THIS_MONTH' })
      ).body as Saved;
      const other = await get(otherManager, '/report-filters?tab=DROPOUTS');
      expect((other.body.items as Saved[]).map((s) => s.id)).not.toContain(
        mine.id,
      );
      expect(
        (await post(recruiter, { tab: 'DROPOUTS', name: 'x', period: 'THIS_MONTH' }))
          .status,
      ).toBe(403);
    });
  });
});
