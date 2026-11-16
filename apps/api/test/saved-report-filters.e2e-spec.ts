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
});
