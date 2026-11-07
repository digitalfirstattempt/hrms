import { randomInt, randomUUID } from 'node:crypto';
import {
  appendFileSync,
  createReadStream,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGunzip, gzipSync } from 'node:zlib';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { fileSha256 } from './../src/data-recovery/backup-file.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

const dir = mkdtempSync(join(tmpdir(), 'fa-agency-backups-'));
process.env.BACKUP_DIR = dir;

type Backup = {
  id: string;
  status: string;
  fileName: string | null;
  rowCount: number | null;
  lastTest: { result: string } | null;
};

async function fileText(path: string): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of createReadStream(path).pipe(createGunzip()))
    chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

/** T-1621 (D-821): an agency Owner takes and restore-tests a backup holding only their agency's rows. */
describe('Agency-scoped backups (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const agencyIds: string[] = [];
  const candidateIds: string[] = [];
  const noteIds: string[] = [];
  const clientIds: string[] = [];
  const run = randomUUID().slice(0, 8);

  const get = (path: string, cookie: string) =>
    request(app.getHttpServer()).get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (path: string, cookie: string) =>
    request(app.getHttpServer())
      .post(`/api/v1${path}`)
      .set('X-Requested-With', 'fetch')
      .set('Cookie', cookie);

  async function agency(label: string) {
    const made = await prisma.agency.create({
      data: { name: `${label} ${run}` },
      select: { id: true },
    });
    agencyIds.push(made.id);
    const boss = await createDeepa('BOSS', null, { agencyId: made.id });
    const manager = await createDeepa('MANAGER', boss.id, {
      agencyId: made.id,
    });
    const client = await prisma.client.create({
      data: {
        name: `${label} Textiles ${run}`,
        managerId: manager.id,
        createdById: boss.id,
        agencyId: made.id,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    const candidate = await prisma.candidate.create({
      data: {
        name: `${label} Deepa ${run}`,
        phone: String(6_000_000_000 + randomInt(0, 999_999_999)),
        ownerId: boss.id,
        agencyId: made.id,
        currentLocation: 'Pune',
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    return {
      id: made.id,
      boss,
      manager,
      clientId: client.id,
      candidateId: candidate.id,
    };
  }

  let a: Awaited<ReturnType<typeof agency>>;
  let b: Awaited<ReturnType<typeof agency>>;
  let cookieA: string;
  let cookieB: string;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    a = await agency('Alpha');
    b = await agency('Beta');
    cookieA = await sessionFor(a.boss);
    cookieB = await sessionFor(b.boss);
  });

  afterAll(async () => {
    await prisma.restoreTest.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.dataBackup.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.candidateNote.deleteMany({ where: { id: { in: noteIds } } });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it.each(ROLES.filter((r) => r !== 'BOSS'))(
    'a %s gets 403 on every agency backup route',
    async (role) => {
      const user: TestUser = await createDeepa(role, a.boss.id, {
        agencyId: a.id,
      });
      const cookie = await sessionFor(user);
      await get('/data-recovery/agency-backups', cookie).expect(403);
      await get('/data-recovery/agency-restore-tests', cookie).expect(403);
      await post('/data-recovery/agency-backups', cookie).expect(403);
      await post(
        `/data-recovery/agency-backups/${randomUUID()}/restore-tests`,
        cookie,
      ).expect(403);
    },
  );

  it('401 without a session', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/data-recovery/agency-backups')
      .expect(401);
  });

  it("an agency Owner's backup holds only that agency's rows and passes its restore test", async () => {
    const taken = await post('/data-recovery/agency-backups', cookieA).expect(
      201,
    );
    const backup = taken.body as Backup;
    expect(backup.status).toBe('DONE');
    expect(backup.rowCount).toBeGreaterThan(0);

    const text = await fileText(join(dir, backup.fileName ?? ''));
    expect(text).toContain(`Alpha Deepa ${run}`);
    expect(text).toContain(a.boss.id);
    expect(text).toContain(a.clientId);
    expect(text).not.toContain(`Beta Deepa ${run}`);
    expect(text).not.toContain(b.boss.id);
    expect(text).not.toContain(b.manager.id);
    expect(text).not.toContain(b.clientId);
    expect(text).not.toContain(b.id);
    // Only A's agency row, not the other tenants'.
    const agencyRows = text
      .split('\n')
      .filter((l) => l.startsWith('agencies\t'));
    expect(agencyRows).toHaveLength(1);
    // The backups' own bookkeeping is never inside.
    expect(text).not.toMatch(/^data_backups\t/m);

    const tested = await post(
      `/data-recovery/agency-backups/${backup.id}/restore-tests`,
      cookieA,
    ).expect(201);
    expect(tested.body).toMatchObject({ result: 'PASSED', problems: [] });
    expect(tested.body.rowsRestored).toBe(backup.rowCount);

    const list = await get('/data-recovery/agency-backups', cookieA).expect(
      200,
    );
    expect(list.body.items[0]).toMatchObject({
      id: backup.id,
      lastTest: { result: 'PASSED' },
    });
    const tests = await get(
      '/data-recovery/agency-restore-tests',
      cookieA,
    ).expect(200);
    expect(tests.body.items[0]).toMatchObject({
      backupId: backup.id,
      result: 'PASSED',
    });
  });

  it("another agency's Owner does not see or test it, and the platform lists do not hold it", async () => {
    const taken = await post('/data-recovery/agency-backups', cookieA).expect(
      201,
    );
    const id = (taken.body as Backup).id;
    const other = await get('/data-recovery/agency-backups', cookieB).expect(
      200,
    );
    expect((other.body.items as Backup[]).some((i) => i.id === id)).toBe(false);
    await post(
      `/data-recovery/agency-backups/${id}/restore-tests`,
      cookieB,
    ).expect(404);
    // Not through the platform routes either: those are the operator's, and an agency Owner gets 403.
    await get('/data-recovery/backups', cookieA).expect(403);
    await post(`/data-recovery/backups/${id}/restore-tests`, cookieA).expect(
      403,
    );
    const operator = await createDeepa('BOSS', null, { platformAdmin: true });
    const platform = await get(
      '/data-recovery/backups?pageSize=20',
      await sessionFor(operator),
    ).expect(200);
    expect((platform.body.items as Backup[]).some((i) => i.id === id)).toBe(
      false,
    );
    await post(
      `/data-recovery/backups/${id}/restore-tests`,
      await sessionFor(operator),
    ).expect(404);
  });

  it('a changed file fails its restore test, and a missing backup is 404 or 409', async () => {
    const taken = await post('/data-recovery/agency-backups', cookieB).expect(
      201,
    );
    const backup = taken.body as Backup;
    appendFileSync(join(dir, backup.fileName ?? ''), 'x');
    const tested = await post(
      `/data-recovery/agency-backups/${backup.id}/restore-tests`,
      cookieB,
    ).expect(201);
    expect(tested.body.result).toBe('FAILED');
    expect(tested.body.problems.length).toBeGreaterThan(0);

    await post(
      `/data-recovery/agency-backups/${randomUUID()}/restore-tests`,
      cookieB,
    ).expect(404);
    await post(
      '/data-recovery/agency-backups/not-a-uuid/restore-tests',
      cookieB,
    ).expect(400);
  });

  async function note(candidateId: string, authorId: string) {
    const made = await prisma.candidateNote.create({
      data: { candidateId, authorId, body: `Note ${randomUUID()}` },
      select: { id: true },
    });
    noteIds.push(made.id);
    return made.id;
  }

  it("a row that reaches an agency only through foreign keys is in that agency's file, and one that also points at another agency is not", async () => {
    const mine = await note(a.candidateId, a.boss.id);
    const mixed = await note(a.candidateId, b.boss.id);
    const theirs = await note(b.candidateId, b.boss.id);
    const taken = await post('/data-recovery/agency-backups', cookieA).expect(
      201,
    );
    const backup = taken.body as Backup;
    const text = await fileText(join(dir, backup.fileName ?? ''));
    expect(text).toContain(mine);
    expect(text).not.toContain(mixed);
    expect(text).not.toContain(theirs);
    const tested = await post(
      `/data-recovery/agency-backups/${backup.id}/restore-tests`,
      cookieA,
    ).expect(201);
    expect(tested.body).toMatchObject({ result: 'PASSED', problems: [] });
  });

  it("a restore test fails when a file carries another agency's rows, directly or through foreign keys", async () => {
    const taken = await post('/data-recovery/agency-backups', cookieA).expect(
      201,
    );
    const backup = taken.body as Backup;
    const theirs = await note(b.candidateId, b.boss.id);
    const mixed = await note(a.candidateId, b.boss.id);
    const rows = await prisma.$queryRaw<{ t: string; j: string }[]>`
      SELECT 'candidate_notes' AS t, to_jsonb(n)::text AS j FROM candidate_notes n WHERE n.id IN (${theirs}, ${mixed})
      UNION ALL
      SELECT 'candidates', to_jsonb(c)::text FROM candidates c WHERE c.id = ${b.candidateId}`;
    const text = await fileText(join(dir, backup.fileName ?? ''));
    const forged = rows.map((r) => `${r.t}\t${r.j}\n`).join('');
    const path = join(dir, `forged-${run}.ndjson.gz`);
    writeFileSync(path, gzipSync(Buffer.from(text + forged, 'utf8')));
    await prisma.dataBackup.update({
      where: { id: backup.id },
      data: {
        fileName: `forged-${run}.ndjson.gz`,
        sha256: await fileSha256(path),
      },
    });
    const tested = await post(
      `/data-recovery/agency-backups/${backup.id}/restore-tests`,
      cookieA,
    ).expect(201);
    expect(tested.body.result).toBe('FAILED');
    const problems = tested.body.problems as string[];
    expect(
      problems.some(
        (p) =>
          p.startsWith('candidate_notes:') &&
          p.includes('belong to another agency'),
      ),
    ).toBe(true);
    expect(
      problems.some(
        (p) =>
          p.startsWith('candidates:') && p.includes('belong to another agency'),
      ),
    ).toBe(true);
  });

  it('pages the agency lists on the server', async () => {
    const res = await get(
      '/data-recovery/agency-backups?pageSize=1&page=1',
      cookieA,
    ).expect(200);
    expect(res.body.items.length).toBeLessThanOrEqual(1);
    expect(res.body.pageSize).toBe(1);
  });
});
