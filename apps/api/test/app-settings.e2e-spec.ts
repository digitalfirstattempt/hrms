import { INestApplication } from '@nestjs/common';
import { ROLES, type Role, type SettingDefinition } from '@fa/shared';
import request from 'supertest';
import { APP_SETTING_DEFINITIONS } from './../src/app-settings/app-settings.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

// T-740 (D-072): admin-configurable settings. The registry has no keys of its own yet, so the app
// is booted with a registry of the spec's own keys (the `test.` ones, deleted after).
const DEFINITIONS: Record<string, SettingDefinition> = {
  'test.flag': {
    type: 'boolean',
    default: false,
    label: 'Flag',
    description: 'A flag.',
  },
  'test.days': {
    type: 'integer',
    default: 7,
    min: 1,
    max: 30,
    label: 'Days',
    description: 'Days.',
  },
  'test.mode': {
    type: 'choice',
    default: 'own',
    options: [
      { value: 'own', label: 'Own' },
      { value: 'team', label: 'Team' },
    ],
    label: 'Mode',
    description: 'A mode.',
  },
};

describe('App settings (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string) =>
    http().get('/api/v1/settings/app').set('Cookie', cookie);
  const put = (cookie: string, key: string, body: object) =>
    http()
      .put(`/api/v1/settings/app/${key}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const changes = (key: string) =>
    prisma.appSettingChange.findMany({
      where: { settingKey: key },
      orderBy: { createdAt: 'asc' },
    });

  let cookies: Record<Role, string>;
  let boss: TestUser;

  const cleanSettings = async () => {
    await prisma.appSettingChange.deleteMany({
      where: { settingKey: { startsWith: 'test.' } },
    });
    await prisma.appSetting.deleteMany({
      where: { key: { startsWith: 'test.' } },
    });
  };

  beforeAll(async () => {
    ({ app, prisma } = await bootApp({
      overrides: [{ provide: APP_SETTING_DEFINITIONS, useValue: DEFINITIONS }],
    }));
    await cleanSettings();
    boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    cookies = {
      BOSS: await sessionFor(boss),
      MANAGER: await sessionFor(manager),
      TL: await sessionFor(tl),
      RECRUITER: await sessionFor(recruiter),
      ACCOUNTS: await sessionFor(accounts),
    };
  });

  afterAll(async () => {
    await cleanSettings();
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('is refused to every role but the Owner, on read and on write (403), and writes nothing', async () => {
    for (const role of ROLES.filter((r) => r !== 'BOSS')) {
      await get(cookies[role]).expect(403);
      await put(cookies[role], 'test.flag', { value: true }).expect(403);
    }
    expect(await prisma.appSetting.count({ where: { key: 'test.flag' } })).toBe(
      0,
    );
    expect(await changes('test.flag')).toHaveLength(0);
  });

  it('needs a session (401)', async () => {
    await http().get('/api/v1/settings/app').expect(401);
  });

  it('lists every registered key at its default for the Owner (200)', async () => {
    const res = await get(cookies.BOSS).expect(200);
    expect(res.body).toEqual([
      { key: 'test.flag', value: false, updatedAt: null, updatedBy: null },
      { key: 'test.days', value: 7, updatedAt: null, updatedBy: null },
      { key: 'test.mode', value: 'own', updatedAt: null, updatedBy: null },
    ]);
  });

  it('an Owner write stores the value, names the Owner and logs exactly one change row (200)', async () => {
    const res = await put(cookies.BOSS, 'test.days', { value: 14 });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      key: 'test.days',
      value: 14,
      updatedBy: { id: boss.id, name: boss.name },
    });
    const rows = await changes('test.days');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      settingKey: 'test.days',
      fromValue: 7,
      toValue: 14,
      changedById: boss.id,
    });
    const listed = (await get(cookies.BOSS).expect(200)).body as {
      key: string;
      value: unknown;
    }[];
    expect(listed.find((s) => s.key === 'test.days')?.value).toBe(14);
  });

  it('a second change logs the stored value as from; the same value again logs nothing', async () => {
    await put(cookies.BOSS, 'test.days', { value: 21 }).expect(200);
    await put(cookies.BOSS, 'test.days', { value: 21 }).expect(200);
    const rows = await changes('test.days');
    expect(rows.map((r) => [r.fromValue, r.toValue])).toEqual([
      [7, 14],
      [14, 21],
    ]);
  });

  it('is a 404 for an unknown key, a prototype name included, and writes nothing', async () => {
    await put(cookies.BOSS, 'nope.nothing', { value: true }).expect(404);
    await put(cookies.BOSS, 'constructor', { value: true }).expect(404);
    expect(
      await prisma.appSetting.count({ where: { key: 'nope.nothing' } }),
    ).toBe(0);
    expect(
      await prisma.appSettingChange.count({
        where: { settingKey: 'nope.nothing' },
      }),
    ).toBe(0);
  });

  it('is a 400 for a value that does not fit the key, and writes nothing', async () => {
    const cases: [string, unknown, string][] = [
      ['test.flag', 'yes', 'Choose on or off.'],
      ['test.days', 0, 'Enter a whole number from 1 to 30.'],
      ['test.days', 2.5, 'Enter a whole number from 1 to 30.'],
      ['test.mode', 'everyone', 'Choose one of: Own, Team.'],
      ['test.flag', { on: true }, 'Choose on or off.'],
    ];
    for (const [key, value, message] of cases) {
      const res = await put(cookies.BOSS, key, { value }).expect(400);
      expect(res.body.message).toContain(message);
    }
    for (const body of [{}, { value: null }, { value: true, extra: 1 }]) {
      await put(cookies.BOSS, 'test.flag', body).expect(400);
    }
    expect(await prisma.appSetting.count({ where: { key: 'test.flag' } })).toBe(
      0,
    );
    expect(await changes('test.flag')).toHaveLength(0);
  });

  it('keeps a clean from/to chain when two writes arrive at once (200 and 200)', async () => {
    const results = await Promise.all([
      put(cookies.BOSS, 'test.mode', { value: 'team' }),
      put(cookies.BOSS, 'test.mode', { value: 'own' }),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    const rows = await changes('test.mode');
    expect(await prisma.appSetting.count({ where: { key: 'test.mode' } })).toBe(
      1,
    );
    // Each change starts where the one before ended, whichever write won the lock first.
    let at: unknown = 'own';
    for (const row of rows) {
      expect(row.fromValue).toBe(at);
      at = row.toValue;
    }
    const stored = await prisma.appSetting.findUniqueOrThrow({
      where: { key: 'test.mode' },
    });
    expect(stored.value).toBe(at);
  });
});
