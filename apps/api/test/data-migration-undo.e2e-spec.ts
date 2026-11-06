import { randomInt, randomUUID } from 'node:crypto';
import { ROLES } from '@fa/shared';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

type Result = {
  runId: string | null;
  created: number;
  skipped: number;
  failed: number;
  rows: { outcome: string; reason: string }[];
};
type Run = {
  id: string;
  undoneAt: string | null;
  undoneBy: string | null;
  undoneReason: string | null;
  undoneRows: number | null;
};

const phone = () => `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;

// T-1031 (F-137, D-500, D-501): the Owner undoes one data migration run.
describe('Data migration undo (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let cookie: string;
  let ownerId: string;
  const tag = randomUUID().slice(0, 8);
  const phones: string[] = [];

  const CLIENT_MAP = JSON.stringify({ externalId: 'Id', name: 'Company' });
  const JOB_MAP = JSON.stringify({
    externalId: 'Id',
    clientExternalId: 'Client',
    title: 'Title',
  });
  const CAND_MAP = JSON.stringify({
    externalId: 'Id',
    name: 'Name',
    phone: 'Mobile',
    email: 'Email',
  });

  const importFile = async (
    entity: string,
    mapping: string,
    csv: string,
  ): Promise<Result> => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/data-migration/import')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .field('entity', entity)
      .field('mapping', mapping)
      .attach('file', Buffer.from(csv), 'export.csv');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as Result;
  };
  const clientsFile = (prefix: string, names: string[]) =>
    [
      'Id,Company',
      ...names.map((n, i) => `${prefix}-${i + 1},Deepa ${n} ${tag}`),
    ].join('\n');
  const undo = (
    runId: string,
    body: unknown = { reason: 'Wrong file.' },
    c = cookie,
  ) =>
    request(app.getHttpServer())
      .post(`/api/v1/data-migration/runs/${runId}/undo`)
      .set('Cookie', c)
      .set('X-Requested-With', 'fetch')
      .send(body as object);
  const recordIds = async (runId: string) =>
    (
      await prisma.migrationRecord.findMany({
        where: { runId },
        select: { recordId: true },
        orderBy: { externalId: 'asc' },
      })
    ).map((r) => r.recordId);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    const boss = await createDeepa('BOSS');
    ownerId = boss.id;
    cookie = await sessionFor(boss);
  });

  afterAll(async () => {
    const runs = await prisma.migrationRun.findMany({
      where: { createdById: { in: userIds } },
      select: { id: true },
    });
    const runIds = runs.map((r) => r.id);
    const records = await prisma.migrationRecord.findMany({
      where: { runId: { in: runIds } },
      select: { entity: true, recordId: true },
    });
    const idsOf = (entity: string) =>
      records.filter((r) => r.entity === entity).map((r) => r.recordId);
    await prisma.submission.deleteMany({
      where: {
        OR: [
          { candidateId: { in: idsOf('CANDIDATE') } },
          { requirementId: { in: idsOf('REQUIREMENT') } },
        ],
      },
    });
    await prisma.migrationRecord.deleteMany({
      where: { runId: { in: runIds } },
    });
    await prisma.migrationRun.deleteMany({ where: { id: { in: runIds } } });
    await prisma.requirementChange.deleteMany({
      where: { requirementId: { in: idsOf('REQUIREMENT') } },
    });
    await prisma.requirement.deleteMany({
      where: { id: { in: idsOf('REQUIREMENT') } },
    });
    await prisma.clientChange.deleteMany({
      where: { clientId: { in: idsOf('CLIENT') } },
    });
    await prisma.client.deleteMany({ where: { id: { in: idsOf('CLIENT') } } });
    await prisma.client.deleteMany({ where: { name: `Deepa Manual ${tag}` } });
    await prisma.candidateConsentEvent.deleteMany({
      where: { candidateId: { in: idsOf('CANDIDATE') } },
    });
    await prisma.candidate.deleteMany({
      where: { id: { in: idsOf('CANDIDATE') } },
    });
    await prisma.candidate.deleteMany({ where: { phone: { in: phones } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it.each(ROLES.filter((r) => r !== 'BOSS'))('a %s gets 403', async (role) => {
    const other = await sessionFor(await createDeepa(role));
    await undo(randomUUID(), { reason: 'x' }, other).expect(403);
  });

  it('is 404 for an unknown run and 400 without a reason', async () => {
    await undo(randomUUID()).expect(404);
    const run = await importFile(
      'CLIENT',
      CLIENT_MAP,
      clientsFile(`V-${tag}`, ['Valid']),
    );
    await undo(run.runId as string, {}).expect(400);
    await undo(run.runId as string, { reason: '   ' }).expect(400);
    await undo(run.runId as string, { reason: 'x'.repeat(501) }).expect(400);
    await undo(run.runId as string, { reason: 'ok', extra: 1 }).expect(400);
    expect(
      await prisma.migrationRun.count({
        where: { id: run.runId as string, undoneAt: null },
      }),
    ).toBe(1);
  });

  it('archives exactly the run’s records, frees their ids, audits it, and a re-import creates them again', async () => {
    const mine = await importFile(
      'CLIENT',
      CLIENT_MAP,
      clientsFile(`A-${tag}`, ['One', 'Two']),
    );
    // Another run and a hand-made client stay as they are.
    const other = await importFile(
      'CLIENT',
      CLIENT_MAP,
      clientsFile(`B-${tag}`, ['Other']),
    );
    const manual = await prisma.client.create({
      data: {
        name: `Deepa Manual ${tag}`,
        managerId: ownerId,
        createdById: ownerId,
      },
      select: { id: true },
    });
    const ids = await recordIds(mine.runId as string);
    expect(ids).toHaveLength(2);

    const res = await undo(mine.runId as string, {
      reason: '  Wrong export.  ',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as Run;
    expect(body).toMatchObject({
      id: mine.runId,
      undoneBy: 'Deepa',
      undoneReason: 'Wrong export.',
      undoneRows: 2,
    });
    expect(body.undoneAt).not.toBeNull();

    const archived = await prisma.client.findMany({
      where: { name: { contains: tag }, archivedAt: { not: null } },
      select: { id: true, archivedById: true },
    });
    expect(archived.map((c) => c.id).sort()).toEqual([...ids].sort());
    expect(archived.every((c) => c.archivedById === ownerId)).toBe(true);
    const standing = await prisma.client.findMany({
      where: {
        id: { in: [manual.id, ...(await recordIds(other.runId as string))] },
        archivedAt: null,
      },
    });
    expect(standing).toHaveLength(2);
    expect(
      await prisma.migrationRecord.count({
        where: { runId: mine.runId as string, releasedAt: { not: null } },
      }),
    ).toBe(2);
    expect(
      await prisma.migrationRecord.count({
        where: { runId: other.runId as string, releasedAt: null },
      }),
    ).toBe(1);

    const audit = await request(app.getHttpServer())
      .get(`/api/v1/audit-events?actorId=${ownerId}&area=SETTINGS&q=undone`)
      .set('Cookie', cookie);
    expect(audit.status).toBe(200);
    expect(audit.body.items).toHaveLength(1);
    expect(audit.body.items[0]).toMatchObject({
      action: 'Data migration: client import undone',
      subject: 'export.csv',
      detail: '2 records archived: Wrong export.',
      actor: { id: ownerId },
    });

    // The run list shows it; the report still downloads.
    const list = await request(app.getHttpServer())
      .get('/api/v1/data-migration/runs?pageSize=100')
      .set('Cookie', cookie);
    const listed = (list.body.items as Run[]).find((r) => r.id === mine.runId);
    expect(listed).toMatchObject({ undoneBy: 'Deepa', undoneRows: 2 });
    await request(app.getHttpServer())
      .get(`/api/v1/data-migration/runs/${mine.runId}/report`)
      .set('Cookie', cookie)
      .expect(200);

    // The same file again creates both clients again, as new records.
    const again = await importFile(
      'CLIENT',
      CLIENT_MAP,
      clientsFile(`A-${tag}`, ['One', 'Two']),
    );
    expect(again).toMatchObject({ created: 2, skipped: 0, failed: 0 });
    const fresh = await recordIds(again.runId as string);
    expect(fresh.some((id) => ids.includes(id))).toBe(false);
    // Linked ids: the two new links stand, the released ones stay as history.
    const summary = await request(app.getHttpServer())
      .get('/api/v1/data-migration/summary')
      .set('Cookie', cookie);
    expect(summary.status).toBe(200);
  });

  it('refuses a second undo', async () => {
    const run = await importFile(
      'CLIENT',
      CLIENT_MAP,
      clientsFile(`D-${tag}`, ['Twice']),
    );
    await undo(run.runId as string).expect(200);
    const second = await undo(run.runId as string);
    expect(second.status).toBe(409);
    expect(second.body.message).toBe('This import was already undone.');
  });

  it('is 409 naming the first record changed after the import, and writes nothing', async () => {
    const run = await importFile(
      'CLIENT',
      CLIENT_MAP,
      clientsFile(`E-${tag}`, ['Edited', 'Untouched']),
    );
    const [first, second] = await recordIds(run.runId as string);
    await prisma.client.update({
      where: { id: first },
      data: { industry: 'BPO' },
    });
    const res = await undo(run.runId as string);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(
      `The client "Deepa Edited ${tag}" (old id E-${tag}-1) was changed after the import, so it cannot be undone.`,
    );
    expect(
      await prisma.client.count({
        where: { id: { in: [first, second] }, archivedAt: null },
      }),
    ).toBe(2);
    expect(
      await prisma.migrationRecord.count({
        where: { runId: run.runId as string, releasedAt: null },
      }),
    ).toBe(2);
    expect(
      await prisma.migrationRun.count({
        where: { id: run.runId as string, undoneAt: null },
      }),
    ).toBe(1);
  });

  it('is 409 for a record archived by hand since the import', async () => {
    const run = await importFile(
      'CLIENT',
      CLIENT_MAP,
      clientsFile(`F-${tag}`, ['Archived']),
    );
    const [id] = await recordIds(run.runId as string);
    await request(app.getHttpServer())
      .post(`/api/v1/clients/${id}/archive`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .expect(200);
    const res = await undo(run.runId as string);
    expect(res.status).toBe(409);
    expect(res.body.message).toContain('was archived after the import');
  });

  it('keeps clients while their jobs stand, then undoes jobs, then clients; jobs in use are refused', async () => {
    const clients = await importFile(
      'CLIENT',
      CLIENT_MAP,
      clientsFile(`G-${tag}`, ['Parent']),
    );
    const jobs = await importFile(
      'REQUIREMENT',
      JOB_MAP,
      ['Id,Client,Title', `GJ-${tag}-1,G-${tag}-1,Cook`].join('\n'),
    );
    const blocked = await undo(clients.runId as string);
    expect(blocked.status).toBe(409);
    expect(blocked.body.message).toBe(
      `The client "Deepa Parent ${tag}" (old id G-${tag}-1) has the job "Cook", which is not archived, so it cannot be undone.`,
    );

    // A candidate submitted to the job makes the job's undo refuse.
    const [jobId] = await recordIds(jobs.runId as string);
    const p = phone();
    phones.push(p);
    const cand = await prisma.candidate.create({
      data: { name: 'Deepa Applicant', phone: p, ownerId },
      select: { id: true },
    });
    const sub = await prisma.submission.create({
      data: { candidateId: cand.id, requirementId: jobId, ownerId },
      select: { id: true },
    });
    const used = await undo(jobs.runId as string);
    expect(used.status).toBe(409);
    expect(used.body.message).toContain('has candidates submitted to it');
    await prisma.submission.delete({ where: { id: sub.id } });

    await undo(jobs.runId as string).expect(200);
    expect(
      await prisma.requirement.count({
        where: { id: jobId, archivedAt: { not: null } },
      }),
    ).toBe(1);
    await undo(clients.runId as string).expect(200);
  });

  it('erases an undone candidate import so its phone and email can be imported again', async () => {
    const p1 = phone();
    const p2 = phone();
    phones.push(p1, p2);
    const file = [
      'Id,Name,Mobile,Email',
      `K-${tag}-1,Deepa One,${p1},undo-${tag}@example.test`,
      `K-${tag}-2,Deepa Two,${p2},`,
    ].join('\n');
    const run = await importFile('CANDIDATE', CAND_MAP, file);
    expect(run).toMatchObject({ created: 2 });
    const ids = await recordIds(run.runId as string);

    // The same file is skipped while the run stands.
    expect(await importFile('CANDIDATE', CAND_MAP, file)).toMatchObject({
      created: 0,
      skipped: 2,
    });

    await undo(run.runId as string).expect(200);
    const rows = await prisma.candidate.findMany({
      where: { id: { in: ids } },
      select: { archivedAt: true, erasedAt: true, phone: true, email: true },
    });
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.archivedAt).not.toBeNull();
      expect(r.erasedAt).not.toBeNull();
      expect(r.phone).toMatch(/^erased-/);
      expect(r.email).toBeNull();
    }

    const again = await importFile('CANDIDATE', CAND_MAP, file);
    expect(again).toMatchObject({ created: 2, skipped: 0, failed: 0 });
    expect(
      await prisma.candidate.count({
        where: { phone: { in: [p1, p2] }, archivedAt: null },
      }),
    ).toBe(2);
  });

  it('is 409 when a candidate was edited, and for a run with nothing linked', async () => {
    const p = phone();
    phones.push(p);
    const run = await importFile(
      'CANDIDATE',
      CAND_MAP,
      ['Id,Name,Mobile,Email', `L-${tag}-1,Deepa Edit,${p},`].join('\n'),
    );
    const [id] = await recordIds(run.runId as string);
    await prisma.candidate.update({
      where: { id },
      data: { currentLocation: 'Pune' },
    });
    const res = await undo(run.runId as string);
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(
      /^The candidate CAND-\d{4} \(old id L-.+\) was changed after the import/,
    );

    // A run that created nothing has nothing to undo.
    const empty = await importFile('CLIENT', CLIENT_MAP, 'Id,Company\n,No id');
    const none = await undo(empty.runId as string);
    expect(none.status).toBe(409);
    expect(none.body.message).toContain('nothing to undo');
  });
});
