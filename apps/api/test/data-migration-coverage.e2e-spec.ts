import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { DATA_MIGRATION_EXTERNAL_ID_MAX, ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

type Row = { row: number; externalId: string; outcome: string; reason: string };
type Result = {
  runId: string | null;
  total: number;
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  rows: Row[];
};

const phone = () => `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
const map = (m: Record<string, string>) => JSON.stringify(m);

describe('Data migration: branches (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let otherBoss: TestUser;
  let otherAgencyId: string;
  const tag = randomUUID().slice(0, 8);
  const phones: string[] = [];

  const post = async (
    user: TestUser,
    path: string,
    csv: string | null,
    fields: Record<string, string>,
  ) => {
    let req = request(app.getHttpServer())
      .post(`/api/v1/data-migration${path}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch');
    for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
    if (csv !== null) req = req.attach('file', Buffer.from(csv), 'export.csv');
    return req;
  };
  const undo = async (user: TestUser, id: string, body: object) =>
    request(app.getHttpServer())
      .post(`/api/v1/data-migration/runs/${id}/undo`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send(body);
  const get = async (user: TestUser, path: string) =>
    request(app.getHttpServer())
      .get(`/api/v1/data-migration${path}`)
      .set('Cookie', await sessionFor(user));
  const run = async (
    user: TestUser,
    entity: string,
    csv: string,
    mapping: string,
    extra: Record<string, string> = {},
  ) => {
    const res = await post(user, '/import', csv, { entity, mapping, ...extra });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as Result;
  };

  const CLIENT_MAP = map({
    externalId: 'Id',
    name: 'Company',
    industry: 'Industry',
    city: 'City',
    status: 'Status',
  });
  const JOB_MAP = map({
    externalId: 'Id',
    clientExternalId: 'Client',
    title: 'Title',
    location: 'Location',
    status: 'Status',
  });
  const CAND_MAP = map({
    externalId: 'Id',
    name: 'Name',
    phone: 'Mobile',
    jobExternalId: 'Job',
    stage: 'Stage',
  });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    const own = await prisma.agency.create({
      data: { name: 'Deepa Migration Staffing' },
      select: { id: true },
    });
    agencyId = own.id;
    const other = await prisma.agency.create({
      data: { name: 'Deepa Migration Elsewhere' },
      select: { id: true },
    });
    otherAgencyId = other.id;
    boss = await createDeepa('BOSS', null, { agencyId });
    otherBoss = await createDeepa('BOSS', null, { agencyId: otherAgencyId });
  });

  afterAll(async () => {
    const runs = await prisma.migrationRun.findMany({
      where: { createdById: { in: userIds } },
      select: { id: true },
    });
    const records = await prisma.migrationRecord.findMany({
      where: { runId: { in: runs.map((r) => r.id) } },
      select: { entity: true, recordId: true },
    });
    const idsOf = (entity: string) =>
      records.filter((r) => r.entity === entity).map((r) => r.recordId);
    const subs = await prisma.submission.findMany({
      where: { candidateId: { in: idsOf('CANDIDATE') } },
      select: { id: true },
    });
    await prisma.submissionStageChange.deleteMany({
      where: { submissionId: { in: subs.map((s) => s.id) } },
    });
    await prisma.submission.deleteMany({
      where: { id: { in: subs.map((s) => s.id) } },
    });
    await prisma.migrationRecord.deleteMany({
      where: { runId: { in: runs.map((r) => r.id) } },
    });
    await prisma.migrationRun.deleteMany({
      where: { id: { in: runs.map((r) => r.id) } },
    });
    await prisma.candidateConsentEvent.deleteMany({
      where: { candidateId: { in: idsOf('CANDIDATE') } },
    });
    await prisma.candidate.deleteMany({
      where: { id: { in: idsOf('CANDIDATE') } },
    });
    await prisma.candidate.deleteMany({ where: { phone: { in: phones } } });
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
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId, otherAgencyId]);
    await prisma.agency.deleteMany({
      where: { id: { in: [agencyId, otherAgencyId] } },
    });
    await app.close();
  });

  it('refuses a consent column without its source, an over-long id, and a candidate update file', async () => {
    const csv = `Id,Name,Mobile,Consent\nA-${tag}-1,Deepa,${phone()},yes`;
    const noSource = await post(boss, '/import', csv, {
      entity: 'CANDIDATE',
      mapping: map({
        externalId: 'Id',
        name: 'Name',
        phone: 'Mobile',
        consent: 'Consent',
      }),
    });
    expect(noSource.status).toBe(400);
    expect(noSource.body.message).toContain('consent');

    const tooLong = 'X'.repeat(DATA_MIGRATION_EXTERNAL_ID_MAX + 1);
    const long = await run(
      boss,
      'CLIENT',
      `Id,Company\n${tooLong},Deepa Long ${tag}\nC-${tag}-ok,Deepa Fine ${tag}`,
      map({ externalId: 'Id', name: 'Company' }),
    );
    expect(long).toMatchObject({ total: 2, created: 1, failed: 1 });
    expect(long.rows[0].outcome).toBe('FAILED');
    expect(long.rows[0].reason).toContain('at most 100 characters');

    const update = await post(
      boss,
      '/import',
      `Id,Name,Mobile\nU-1,Deepa,${phone()}`,
      {
        entity: 'CANDIDATE',
        mapping: map({ externalId: 'Id', name: 'Name', phone: 'Mobile' }),
        updateExisting: 'true',
      },
    );
    expect(update.status).toBe(400);
    expect(
      (
        await post(boss, '/import', 'Id\n1', {
          entity: 'CLIENT',
          mapping: '{',
          updateExisting: 'maybe',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post(boss, '/import', 'Id\n1', {
          entity: 'CLIENT',
          mapping: '{}',
          validateOnly: 'perhaps',
        })
      ).status,
    ).toBe(400);
  });

  it('fills blanks of linked clients and jobs, and reports a record that is gone or has nothing to fill', async () => {
    const clients = await run(
      boss,
      'CLIENT',
      [
        `Id,Company,Industry,City,Status`,
        `FC-${tag}-1,Deepa Fill ${tag},,,`,
        `FC-${tag}-2,Deepa Gone ${tag},,,`,
        `FC-${tag}-3,Deepa Full ${tag},Steel,Pune,active`,
      ].join('\n'),
      CLIENT_MAP,
    );
    expect(clients.created).toBe(3);
    const gone = await prisma.migrationRecord.findFirstOrThrow({
      where: { entity: 'CLIENT', externalId: `FC-${tag}-2` },
    });
    await prisma.client.update({
      where: { id: gone.recordId },
      data: { archivedAt: new Date() },
    });
    const update = [
      'Id,Company,Industry,City,Status',
      `FC-${tag}-1,Deepa Fill ${tag},Textiles,Mumbai,`,
      `FC-${tag}-2,Deepa Gone ${tag},Textiles,Mumbai,`,
      `FC-${tag}-3,Deepa Full ${tag},Other,Elsewhere,`,
      `FC-${tag}-new,Deepa Brand ${tag},,,`,
    ].join('\n');
    const dry = await run(boss, 'CLIENT', update, CLIENT_MAP, {
      updateExisting: 'true',
      validateOnly: 'true',
    });
    expect(dry.rows.map((r) => r.outcome)).toEqual([
      'UPDATED',
      'SKIPPED',
      'SKIPPED',
      'CREATED',
    ]);
    const filled = await prisma.client.findUniqueOrThrow({
      where: {
        id: (
          await prisma.migrationRecord.findFirstOrThrow({
            where: { entity: 'CLIENT', externalId: `FC-${tag}-1` },
          })
        ).recordId,
      },
    });
    expect(filled.industry).toBeNull();
    const real = await run(boss, 'CLIENT', update, CLIENT_MAP, {
      updateExisting: 'true',
    });
    expect(real.updated).toBe(1);
    expect(real.rows[1].reason).toBe(
      'This id was imported before, but its record is archived, so nothing was changed.',
    );
    expect(real.rows[2].reason).toContain('nothing');
    const after = await prisma.client.findUniqueOrThrow({
      where: { id: filled.id },
    });
    expect(after).toMatchObject({ industry: 'Textiles', city: 'Mumbai' });
    const full = await prisma.migrationRecord.findFirstOrThrow({
      where: { entity: 'CLIENT', externalId: `FC-${tag}-3` },
    });
    expect(
      await prisma.client.findUniqueOrThrow({ where: { id: full.recordId } }),
    ).toMatchObject({
      industry: 'Steel',
      city: 'Pune',
    });

    const jobs = await run(
      boss,
      'REQUIREMENT',
      [
        `Id,Client,Title,Location,Status`,
        `FJ-${tag}-1,FC-${tag}-1,Deepa Job ${tag},,`,
        `FJ-${tag}-2,FC-${tag}-1,Deepa Gone Job ${tag},,`,
        `FJ-${tag}-3,FC-${tag}-1,Deepa Full Job ${tag},Pune,`,
        `FJ-${tag}-4,FC-${tag}-zzz,Deepa Orphan ${tag},,`,
      ].join('\n'),
      JOB_MAP,
    );
    expect(jobs).toMatchObject({ created: 3, failed: 1 });
    const goneJob = await prisma.migrationRecord.findFirstOrThrow({
      where: { entity: 'REQUIREMENT', externalId: `FJ-${tag}-2` },
    });
    await prisma.requirement.update({
      where: { id: goneJob.recordId },
      data: { archivedAt: new Date() },
    });
    const jobUpdate = [
      'Id,Client,Title,Location,Status',
      `FJ-${tag}-1,FC-${tag}-1,Deepa Job ${tag},Delhi,`,
      `FJ-${tag}-2,FC-${tag}-1,Deepa Gone Job ${tag},Delhi,`,
      `FJ-${tag}-3,FC-${tag}-1,Deepa Full Job ${tag},Elsewhere,`,
      `FJ-${tag}-5,FC-${tag}-zzz,Deepa Orphan Two ${tag},,`,
    ].join('\n');
    const jobDry = await run(boss, 'REQUIREMENT', jobUpdate, JOB_MAP, {
      updateExisting: 'true',
      validateOnly: 'true',
    });
    expect(jobDry.rows.map((r) => r.outcome)).toEqual([
      'UPDATED',
      'SKIPPED',
      'SKIPPED',
      'FAILED',
    ]);
    const jobReal = await run(boss, 'REQUIREMENT', jobUpdate, JOB_MAP, {
      updateExisting: 'true',
    });
    expect(jobReal.updated).toBe(1);
    expect(jobReal.rows[3].reason).toContain('Import the clients file first');
  });

  it('refuses a candidate on a job that is archived, closed or not approved yet, in the preview and the real run', async () => {
    await run(
      boss,
      'CLIENT',
      `Id,Company\nJC-${tag},Deepa Jobs ${tag}`,
      map({ externalId: 'Id', name: 'Company' }),
    );
    await run(
      boss,
      'REQUIREMENT',
      [
        `Id,Client,Title,Location,Status`,
        `JJ-${tag}-1,JC-${tag},Deepa Pending ${tag},,`,
        `JJ-${tag}-2,JC-${tag},Deepa Open ${tag},,`,
        `JJ-${tag}-3,JC-${tag},Deepa Archived ${tag},,`,
        `JJ-${tag}-4,JC-${tag},Deepa Closed ${tag},,closed`,
      ].join('\n'),
      JOB_MAP,
    );
    const link = (id: string) =>
      prisma.migrationRecord.findFirstOrThrow({
        where: { entity: 'REQUIREMENT', externalId: `JJ-${tag}-${id}` },
      });
    await prisma.requirement.updateMany({
      where: {
        id: {
          in: [
            (await link('2')).recordId,
            (await link('3')).recordId,
            (await link('4')).recordId,
          ],
        },
      },
      data: { approvalStatus: 'APPROVED' },
    });
    await prisma.requirement.update({
      where: { id: (await link('3')).recordId },
      data: { archivedAt: new Date() },
    });
    const phoneList = [phone(), phone(), phone(), phone(), phone()];
    phones.push(...phoneList);
    const csv = [
      'Id,Name,Mobile,Job,Stage',
      `JK-${tag}-1,Deepa A,${phoneList[0]},JJ-${tag}-1,Screening`,
      `JK-${tag}-2,Deepa B,${phoneList[1]},JJ-${tag}-2,Screening`,
      `JK-${tag}-3,Deepa C,${phoneList[2]},JJ-${tag}-3,Screening`,
      `JK-${tag}-4,Deepa D,${phoneList[3]},JJ-${tag}-4,Screening`,
      `JK-${tag}-5,Deepa E,${phoneList[4]},JJ-${tag}-2,`,
    ].join('\n');
    for (const validateOnly of ['true', 'false']) {
      const res = await run(boss, 'CANDIDATE', csv, CAND_MAP, { validateOnly });
      expect(
        res.rows.map((r) => r.outcome),
        validateOnly,
      ).toEqual(['FAILED', 'CREATED', 'FAILED', 'FAILED', 'CREATED']);
      expect(res.rows[0].reason).toContain('not approved');
      expect(res.rows[3].reason).toBe('This requirement is not open.');
      if (validateOnly === 'false') {
        expect(
          await prisma.migrationRecord.count({
            where: { externalId: { startsWith: `JK-${tag}-` } },
          }),
        ).toBe(2);
      }
    }
  });

  it('keeps runs inside the agency, undoes once, names what blocks an undo, and prints the report', async () => {
    const result = await run(
      boss,
      'CLIENT',
      `Id,Company\nUN-${tag}-1,Deepa Undo A ${tag}\nUN-${tag}-2,Deepa Undo B ${tag}\nUN-${tag}-2,Deepa Undo B again ${tag}`,
      map({ externalId: 'Id', name: 'Company' }),
    );
    expect(result.created).toBe(2);
    const runId = result.runId as string;
    const report = await get(boss, `/runs/${runId}/report`);
    expect(report.status).toBe(200);
    expect(report.headers['content-type']).toContain('text/csv');
    expect((await get(otherBoss, `/runs/${runId}/report`)).status).toBe(404);
    const other = await undo(otherBoss, runId, { reason: 'Not mine.' });
    expect(other.status).toBe(404);
    expect((await undo(boss, randomUUID(), { reason: 'x' })).status).toBe(404);
    expect((await undo(boss, runId, {})).status).toBe(400);

    const one = await prisma.migrationRecord.findFirstOrThrow({
      where: { runId, externalId: `UN-${tag}-1` },
    });
    await prisma.client
      .delete({ where: { id: one.recordId } })
      .catch(async () => {
        await prisma.client.update({
          where: { id: one.recordId },
          data: { name: `Deepa Changed ${tag}` },
        });
      });
    const blocked = await undo(boss, runId, { reason: 'Wrong file.' });
    expect(blocked.status).toBe(409);
    expect(
      await prisma.migrationRun.findUniqueOrThrow({ where: { id: runId } }),
    ).toMatchObject({ undoneAt: null });

    const clean = await run(
      boss,
      'CLIENT',
      `Id,Company\nUC-${tag},Deepa Clean ${tag}`,
      map({ externalId: 'Id', name: 'Company' }),
    );
    const undone = await undo(boss, clean.runId as string, {
      reason: 'Wrong file.',
    });
    expect(undone.status, JSON.stringify(undone.body)).toBe(200);
    expect(undone.body).toMatchObject({ undoneRows: 1 });
    const again = await undo(boss, clean.runId as string, { reason: 'Again.' });
    expect(again.status).toBe(409);
    const runs = await get(boss, '/runs?entity=CLIENT&pageSize=50');
    expect(runs.status).toBe(200);
    expect(runs.body.items.map((r: { id: string }) => r.id)).toContain(
      clean.runId,
    );
    expect((await get(boss, '/runs?entity=NOPE')).status).toBe(400);
    expect((await get(otherBoss, '/runs')).body.items).toEqual([]);
    expect((await get(boss, '/summary')).status).toBe(200);
  });
});
