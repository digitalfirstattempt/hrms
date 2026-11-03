import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

const DAY = 24 * 60 * 60 * 1000;

/** T-873 (D-189 to D-191): the Audit Center reads the existing change and access logs, Owner only. */
describe('Audit Center (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const get = (path: string, cookie: string) =>
    request(app.getHttpServer()).get(`/api/v1${path}`).set('Cookie', cookie);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.userChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    await prisma.appSettingChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    await prisma.loginRecord.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  /** An Owner who is the actor of three rows: a role change now, a setting change now and a role change 40 days ago. */
  async function seeded() {
    const owner = await createDeepa('BOSS');
    const person = await createDeepa('RECRUITER');
    await prisma.userChange.create({
      data: {
        userId: person.id,
        kind: 'ROLE',
        fromRole: 'RECRUITER',
        toRole: 'TL',
        changedById: owner.id,
      },
    });
    await prisma.appSettingChange.create({
      data: {
        settingKey: 'audit.test.key',
        fromValue: 1,
        toValue: 2,
        changedById: owner.id,
        createdAt: new Date(Date.now() - 1000),
      },
    });
    await prisma.userChange.create({
      data: {
        userId: person.id,
        kind: 'ARCHIVE',
        changedById: owner.id,
        createdAt: new Date(Date.now() - 40 * DAY),
      },
    });
    return { owner, person, cookie: await sessionFor(owner) };
  }

  it("lists the owner's rows newest first from several logs, with the actor (200)", async () => {
    const { owner, cookie } = await seeded();
    const res = await get(`/audit-events?actorId=${owner.id}`, cookie);
    expect(res.status).toBe(200);
    const actions = res.body.items.map((i: { action: string }) => i.action);
    // The sign-in of `sessionFor` is the owner's too (ACCESS).
    expect(actions).toEqual(
      expect.arrayContaining(['Role changed', 'Setting changed']),
    );
    expect(actions).not.toContain('Person archived');
    expect(res.body.total).toBe(res.body.items.length);
    const times = res.body.items.map((i: { at: string }) => i.at);
    expect([...times].sort().reverse()).toEqual(times);
    const role = res.body.items.find(
      (i: { action: string }) => i.action === 'Role changed',
    );
    expect(role).toMatchObject({
      area: 'PEOPLE',
      detail: 'Recruiter → Tl',
      actor: { id: owner.id, name: 'Deepa', role: 'BOSS' },
    });
    expect(res.body.items.map((i: { area: string }) => i.area)).toContain(
      'ACCESS',
    );
  });

  it('filters by area, by search text and by date window', async () => {
    const { owner, cookie } = await seeded();
    const by = `actorId=${owner.id}`;

    const settings = await get(`/audit-events?${by}&area=SETTINGS`, cookie);
    expect(
      settings.body.items.map((i: { action: string }) => i.action),
    ).toEqual(['Setting changed']);
    expect(settings.body.items[0].detail).toBe('audit.test.key');

    const search = await get(`/audit-events?${by}&q=ROLE%20CHANGED`, cookie);
    expect(search.body.total).toBe(1);
    const literal = await get(`/audit-events?${by}&q=%25`, cookie);
    expect(literal.body.total).toBe(0);

    const from = new Date(Date.now() - 45 * DAY).toISOString().slice(0, 10);
    const to = new Date(Date.now() - 35 * DAY).toISOString().slice(0, 10);
    const old = await get(`/audit-events?${by}&from=${from}&to=${to}`, cookie);
    expect(old.body.items.map((i: { action: string }) => i.action)).toEqual([
      'Person archived',
    ]);
    expect(old.body).toMatchObject({ from, to });
  });

  it('pages on the server and bounds the page and the window (400)', async () => {
    const { owner, cookie } = await seeded();
    const by = `actorId=${owner.id}`;
    const first = await get(`/audit-events?${by}&pageSize=1&page=1`, cookie);
    const second = await get(`/audit-events?${by}&pageSize=1&page=2`, cookie);
    expect(first.body.items).toHaveLength(1);
    expect(first.body.total).toBeGreaterThanOrEqual(3);
    expect(second.body.items[0].id).not.toBe(first.body.items[0].id);

    for (const bad of [
      'pageSize=101',
      'page=0',
      'from=2026-01-01&to=2026-12-31',
      'from=2026-02-31',
      'from=2026-10-05&to=2026-10-04',
      'area=NOPE',
      'actorId=not-a-uuid',
    ]) {
      expect((await get(`/audit-events?${bad}`, cookie)).status).toBe(400);
    }
  });

  it('still names an archived person who did something', async () => {
    const { owner } = await seeded();
    await prisma.user.update({
      where: { id: owner.id },
      data: { archivedAt: new Date() },
    });
    const reader = await createDeepa('BOSS');
    const other = await get(
      `/audit-events?actorId=${owner.id}&area=SETTINGS`,
      await sessionFor(reader),
    );
    expect(other.body.items[0].actor).toMatchObject({ id: owner.id });
  });

  it('is Owner only: every other role gets 403, no session 401', async () => {
    for (const role of ROLES.filter((r): r is Role => r !== 'BOSS')) {
      const user = await createDeepa(role);
      const res = await get('/audit-events', await sessionFor(user));
      expect(res.status).toBe(403);
    }
    const anon = await request(app.getHttpServer()).get('/api/v1/audit-events');
    expect(anon.status).toBe(401);
  });

  it('has no way to change or delete a row', async () => {
    const { owner, cookie } = await seeded();
    const listed = await get(`/audit-events?actorId=${owner.id}`, cookie);
    const id: string = listed.body.items[0].id;
    const send = (method: 'post' | 'put' | 'patch' | 'delete', path: string) =>
      request(app.getHttpServer())
        [method](`/api/v1${path}`)
        .set('X-Requested-With', 'fetch')
        .set('Cookie', cookie)
        .send({});
    for (const method of ['post', 'put', 'patch', 'delete'] as const) {
      expect((await send(method, '/audit-events')).status).toBe(404);
      expect(
        (await send(method, `/audit-events/${encodeURIComponent(id)}`)).status,
      ).toBe(404);
    }
    const again = await get(`/audit-events?actorId=${owner.id}`, cookie);
    expect(again.body.total).toBe(listed.body.total);
  });
});
