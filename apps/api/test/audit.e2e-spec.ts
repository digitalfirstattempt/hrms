import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { AUDIT_SOURCES } from './../src/audit/audit.sources.js';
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
        agencyId: owner.agencyId,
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
    expect(role.subject).toBe('Deepa');
    // Sign-ins stay out of the default view and show with area=ACCESS.
    expect(res.body.items.map((i: { area: string }) => i.area)).not.toContain(
      'ACCESS',
    );
    const access = await get(
      `/audit-events?actorId=${owner.id}&area=ACCESS`,
      cookie,
    );
    expect(access.body.items.length).toBeGreaterThan(0);
    expect(access.body.items[0]).toMatchObject({
      action: 'Sign-in: Success',
      area: 'ACCESS',
    });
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

  it('reads a day by India time: 18:30 UTC is the next day midnight in India', async () => {
    const { owner, cookie } = await seeded();
    const at = (iso: string) =>
      prisma.appSettingChange.create({
        data: {
          settingKey: `audit.edge.${iso}`,
          fromValue: 1,
          toValue: 2,
          agencyId: owner.agencyId,
          changedById: owner.id,
          createdAt: new Date(iso),
        },
      });
    await at('2026-10-09T18:29:59.000Z'); // 9 Oct 23:59:59 IST
    await at('2026-10-09T18:30:00.000Z'); // 10 Oct 00:00:00 IST
    await at('2026-10-10T18:29:59.000Z'); // 10 Oct 23:59:59 IST
    await at('2026-10-10T18:30:00.000Z'); // 11 Oct 00:00:00 IST
    const day = await get(
      `/audit-events?actorId=${owner.id}&area=SETTINGS&from=2026-10-10&to=2026-10-10`,
      cookie,
    );
    expect(
      day.body.items.map((i: { detail: string }) => i.detail).sort(),
    ).toEqual([
      'audit.edge.2026-10-09T18:30:00.000Z',
      'audit.edge.2026-10-10T18:29:59.000Z',
    ]);
  });

  it('shows no typed email for a sign-in by an unknown person', async () => {
    const { cookie } = await seeded();
    const typed = `secret-${Date.now()}@example.test`;
    await prisma.loginRecord.create({
      data: {
        userId: null,
        email: typed,
        result: 'WRONG_PASSWORD',
        ip: '203.0.113.9',
        userAgent: 'x',
      },
    });
    const res = await get('/audit-events?area=ACCESS&q=203.0.113.9', cookie);
    expect(res.body.items[0].detail).toBe('Unknown email, from 203.0.113.9');
    expect(JSON.stringify(res.body)).not.toContain(typed);
    await prisma.loginRecord.deleteMany({ where: { email: typed } });
  });

  it('reads every log table: each one that ends in changes, events, voids or reversals is a source', async () => {
    const rows = await prisma.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND (
        table_name LIKE '%\_changes' OR table_name LIKE '%\_events'
        OR table_name LIKE '%\_voids' OR table_name LIKE '%\_reversals'
        OR table_name = 'login_records')`;
    // Log tables that are not audit rows. Add a table here only with the reason.
    const NOT_AUDIT: string[] = [
      // One row per kind holding the current ON/OFF switch (T-1633), not a log: no id, no history.
      'platform_notification_events',
    ];
    const sources = new Set(AUDIT_SOURCES.map((s) => s.table));
    const missing = rows
      .map((r) => r.table_name)
      .filter((t) => !sources.has(t) && !NOT_AUDIT.includes(t));
    expect(missing).toEqual([]);
  });

  it('pages on the server and bounds the page and the window (400)', async () => {
    const { owner, cookie } = await seeded();
    const by = `actorId=${owner.id}`;
    const first = await get(`/audit-events?${by}&pageSize=1&page=1`, cookie);
    const second = await get(`/audit-events?${by}&pageSize=1&page=2`, cookie);
    expect(first.body.items).toHaveLength(1);
    expect(first.body.total).toBe(2);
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
