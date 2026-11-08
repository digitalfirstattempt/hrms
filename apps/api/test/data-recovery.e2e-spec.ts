import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { indiaDay } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

const dir = mkdtempSync(join(tmpdir(), 'fa-backups-'));
process.env.BACKUP_DIR = dir;

type Backup = {
  id: string;
  status: string;
  fileName: string | null;
  tableCount: number | null;
  rowCount: number | null;
  lastTest: { result: string } | null;
};
type Test = {
  id: string;
  result: string;
  problems: string[];
  tablesChecked: number;
  rowsRestored: number;
};

/** T-868 (D-264 to D-266): Owner-only bulk export, backup file and restore test, each one audited. */
describe('Data export and recovery (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const candidateIds: string[] = [];

  const get = (path: string, cookie: string) =>
    request(app.getHttpServer()).get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (path: string, cookie: string) =>
    request(app.getHttpServer())
      .post(`/api/v1${path}`)
      .set('X-Requested-With', 'fetch')
      .set('Cookie', cookie);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.restoreTest.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.dataBackup.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.dataExportEvent.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it.each(ROLES.filter((r) => r !== 'BOSS'))(
    'a %s gets 403 on every route',
    async (role) => {
      const cookie = await sessionFor(await createDeepa(role));
      await get('/data-recovery/exports/CANDIDATES', cookie).expect(403);
      await get('/data-recovery/exports', cookie).expect(403);
      await get('/data-recovery/backups', cookie).expect(403);
      await get('/data-recovery/restore-tests', cookie).expect(403);
      await post('/data-recovery/backups', cookie).expect(403);
      await post(
        `/data-recovery/backups/${randomUUID()}/restore-tests`,
        cookie,
      ).expect(403);
    },
  );

  it('401 without a session', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/data-recovery/backups')
      .expect(401);
  });

  it('exports every row as a CSV, safe against formulas, records it, and refuses bad input', async () => {
    const owner = await createDeepa('BOSS', null, { platformAdmin: true });
    const cookie = await sessionFor(owner);
    const row = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `=SUM(1) Deepa ${run}`,
        phone: `9${run.replace(/\D/g, '1').padEnd(9, '2').slice(0, 9)}`,
        ownerId: owner.id,
        currentLocation: 'Pune',
      },
      select: { id: true },
    });
    candidateIds.push(row.id);

    const day = indiaDay(new Date());
    const res = await get(
      `/data-recovery/exports/CANDIDATES?from=${day}&to=${day}`,
      cookie,
    ).expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain(
      `candidates-${day}-to-${day}.csv`,
    );
    const text = res.text;
    expect(text.startsWith('﻿Code,Name,')).toBe(true);
    expect(text).toContain(`'=SUM(1) Deepa ${run}`);
    expect(text).not.toContain(`,=SUM(1) Deepa ${run}`);
    const dataLines = text.trimEnd().split('\r\n').length - 1;

    const history = await get(
      '/data-recovery/exports?pageSize=5',
      cookie,
    ).expect(200);
    expect(history.body.items[0]).toMatchObject({
      dataset: 'CANDIDATES',
      from: day,
      to: day,
      byName: 'Deepa',
    });
    expect(history.body.items[0].rowCount).toBe(dataLines);

    await get('/data-recovery/exports/NOPE', cookie).expect(404);
    await get(
      '/data-recovery/exports/CANDIDATES?from=2026-02-30',
      cookie,
    ).expect(400);
    await get(
      '/data-recovery/exports/CANDIDATES?from=2026-05-02&to=2026-05-01',
      cookie,
    ).expect(400);
    const after = await get('/data-recovery/exports?pageSize=5', cookie);
    expect(after.body.total).toBe(history.body.total);
  });

  it('pages the histories on the server', async () => {
    const cookie = await sessionFor(
      await createDeepa('BOSS', null, { platformAdmin: true }),
    );
    const res = await get(
      '/data-recovery/backups?pageSize=1&page=1',
      cookie,
    ).expect(200);
    expect(res.body.items.length).toBeLessThanOrEqual(1);
    expect(res.body.pageSize).toBe(1);
    await get('/data-recovery/restore-tests?pageSize=101', cookie).expect(400);
  });

  // A platform backup copies every table, so its time grows with the rows the parallel files leave in the shared
  // database and it can pass 30 s on a loaded machine (T-968): this and the next case get 180 s.
  const BACKUP_TIMEOUT = 180_000;

  it(
    'takes a backup, restore-tests it clean, and fails the test when the file is corrupted or missing',
    { timeout: BACKUP_TIMEOUT },
    async () => {
      const owner = await createDeepa('BOSS', null, { platformAdmin: true });
      const cookie = await sessionFor(owner);

      const made = await post('/data-recovery/backups', cookie).expect(201);
      const backup = made.body as Backup;
      expect(backup.status).toBe('DONE');
      expect(backup.tableCount).toBeGreaterThan(40);
      expect(backup.rowCount).toBeGreaterThan(0);
      expect(readdirSync(dir)).toContain(backup.fileName);
      expect(readdirSync(dir).filter((f) => f.endsWith('.part'))).toEqual([]);

      const tested = await post(
        `/data-recovery/backups/${backup.id}/restore-tests`,
        cookie,
      ).expect(201);
      const test = tested.body as Test;
      expect(test.problems).toEqual([]);
      expect(test.result).toBe('PASSED');
      expect(test.tablesChecked).toBe(backup.tableCount);
      expect(test.rowsRestored).toBe(backup.rowCount);

      const scratch = await prisma.$queryRaw<
        { n: bigint }[]
      >`SELECT count(*) AS n FROM information_schema.schemata WHERE schema_name LIKE 'restore_test_%'`;
      expect(Number(scratch[0].n)).toBe(0);

      const listed = (
        await get('/data-recovery/backups?pageSize=100', cookie).expect(200)
      ).body.items as Backup[];
      expect(listed.find((b) => b.id === backup.id)?.lastTest?.result).toBe(
        'PASSED',
      );
      const tests = await get('/data-recovery/restore-tests', cookie).expect(
        200,
      );
      expect(tests.body.items[0]).toMatchObject({
        id: test.id,
        backupId: backup.id,
        result: 'PASSED',
      });

      appendFileSync(join(dir, backup.fileName!), 'tampered');
      const bad = (
        await post(
          `/data-recovery/backups/${backup.id}/restore-tests`,
          cookie,
        ).expect(201)
      ).body as Test;
      expect(bad.result).toBe('FAILED');
      expect(bad.problems[0]).toContain('hash differs');

      rmSync(join(dir, backup.fileName!));
      const gone = (
        await post(
          `/data-recovery/backups/${backup.id}/restore-tests`,
          cookie,
        ).expect(201)
      ).body as Test;
      expect(gone.result).toBe('FAILED');
      expect(gone.problems[0]).toContain('missing');
    },
  );

  it(
    'fails a test whose rows do not match the manifest',
    { timeout: BACKUP_TIMEOUT },
    async () => {
      const owner = await createDeepa('BOSS', null, { platformAdmin: true });
      const cookie = await sessionFor(owner);
      const backup = (await post('/data-recovery/backups', cookie).expect(201))
        .body as Backup;
      const row = await prisma.dataBackup.findUniqueOrThrow({
        where: { id: backup.id },
        select: { tables: true },
      });
      const tables = (
        row.tables as { name: string; rows: number; checksum: string }[]
      ).map((t) => (t.name === 'users' ? { ...t, checksum: '1' } : t));
      await prisma.dataBackup.update({
        where: { id: backup.id },
        data: { tables },
      });
      const test = (
        await post(
          `/data-recovery/backups/${backup.id}/restore-tests`,
          cookie,
        ).expect(201)
      ).body as Test;
      expect(test.result).toBe('FAILED');
      expect(test.problems).toEqual([
        'users: the rows came back with different values.',
      ]);
    },
  );

  it('refuses a second backup while one is running, 404 and 400 on a bad id, 409 on an unfinished backup', async () => {
    const owner = await createDeepa('BOSS', null, { platformAdmin: true });
    const cookie = await sessionFor(owner);
    const stuck = await prisma.dataBackup.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        status: 'RUNNING',
        createdById: owner.id,
      },
      select: { id: true },
    });
    await post('/data-recovery/backups', cookie).expect(409);
    await post(
      `/data-recovery/backups/${stuck.id}/restore-tests`,
      cookie,
    ).expect(409);
    await prisma.dataBackup.update({
      where: { id: stuck.id },
      data: { createdAt: new Date(Date.now() - 31 * 60_000) },
    });
    await post(
      `/data-recovery/backups/${randomUUID()}/restore-tests`,
      cookie,
    ).expect(404);
    await post(
      '/data-recovery/backups/not-a-uuid/restore-tests',
      cookie,
    ).expect(400);
  });

  it('shows each action in the Audit Center', async () => {
    const owner = await createDeepa('BOSS', null, { platformAdmin: true });
    const cookie = await sessionFor(owner);
    await post('/data-recovery/backups', cookie).expect(201);
    const events = await get(
      `/audit-events?actorId=${owner.id}`,
      cookie,
    ).expect(200);
    const actions = (events.body.items as { action: string }[]).map(
      (e) => e.action,
    );
    expect(actions).toContain('Backup taken');
  });
});
