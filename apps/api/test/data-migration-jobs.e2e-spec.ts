import { randomInt, randomUUID } from 'node:crypto';
import { ROLES } from '@fa/shared';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

type Row = {
  row: number;
  externalId: string;
  outcome: string;
  reason: string;
};
type Result = {
  runId: string | null;
  total: number;
  created: number;
  failed: number;
  rows: Row[];
};

const phone = () => `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;

// T-1030 (F-137, D-962): a candidate file with a job id and a stage adds the candidate to the imported job.
describe('Data migration: candidates linked to jobs (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);

  const mapping = (m: Record<string, string>) => JSON.stringify(m);
  const post = (
    cookie: string,
    csv: string,
    entity: string,
    map: string,
    extra: Record<string, string> = {},
  ) => {
    let req = request(app.getHttpServer())
      .post('/api/v1/data-migration/import')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .field('entity', entity)
      .field('mapping', map);
    for (const [k, v] of Object.entries(extra)) req = req.field(k, v);
    return req.attach('file', Buffer.from(csv), 'export.csv');
  };

  const CAND_MAP = mapping({
    externalId: 'Id',
    name: 'Name',
    phone: 'Mobile',
    jobExternalId: 'Job',
    stage: 'Stage',
  });

  let cookie: string;
  let openJob: string;

  async function importJobs(rows: string[]) {
    const clientCsv = `Id,Company\nC-${tag},Deepa Client ${tag}`;
    const c = await post(
      cookie,
      clientCsv,
      'CLIENT',
      mapping({ externalId: 'Id', name: 'Company' }),
    );
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    const jobs = await post(
      cookie,
      ['Id,Client,Title,Status', ...rows].join('\n'),
      'REQUIREMENT',
      mapping({
        externalId: 'Id',
        clientExternalId: 'Client',
        title: 'Title',
        status: 'Status',
      }),
    );
    expect(jobs.status, JSON.stringify(jobs.body)).toBe(200);
    return jobs.body as Result;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    cookie = await sessionFor(await createDeepa('BOSS'));
    const jobs = await importJobs([
      `J-${tag}-1,C-${tag},Deepa Open ${tag},`,
      `J-${tag}-2,C-${tag},Deepa Closed ${tag},closed`,
    ]);
    expect(jobs.created).toBe(2);
    // Imported jobs start unapproved; a person approves them before candidates can be put on them (D-962).
    const links = await prisma.migrationRecord.findMany({
      where: { entity: 'REQUIREMENT', externalId: { startsWith: `J-${tag}-` } },
      select: { recordId: true },
    });
    await prisma.requirement.updateMany({
      where: { id: { in: links.map((l) => l.recordId) } },
      data: { approvalStatus: 'APPROVED' },
    });
    openJob = `J-${tag}-1`;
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
    await prisma.requirementChange.deleteMany({
      where: { requirementId: { in: idsOf('REQUIREMENT') } },
    });
    await prisma.requirement.deleteMany({
      where: { id: { in: idsOf('REQUIREMENT') } },
    });
    await prisma.clientChange.deleteMany({
      where: { clientId: { in: idsOf('CLIENT') } },
    });
    await prisma.clientApprovalChange.deleteMany({
      where: { clientId: { in: idsOf('CLIENT') } },
    });
    await prisma.client.deleteMany({ where: { id: { in: idsOf('CLIENT') } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('creates the submission at the stage, with its stage log, and fails unknown jobs and bad stages', async () => {
    const csv = [
      'Id,Name,Mobile,Job,Stage',
      `K-${tag}-1,Deepa A,${phone()},${openJob},CV submitted`,
      `K-${tag}-2,Deepa B,${phone()},${openJob},`,
      `K-${tag}-3,Deepa C,${phone()},J-${tag}-nope,Screening`,
      `K-${tag}-4,Deepa D,${phone()},${openJob},flying`,
      `K-${tag}-5,Deepa E,${phone()},${openJob},Joined`,
      `K-${tag}-6,Deepa F,${phone()},,Screening`,
      `K-${tag}-7,Deepa G,${phone()},J-${tag}-2,`,
      `K-${tag}-8,Deepa H,${phone()},,`,
    ].join('\n');

    const dry = await post(cookie, csv, 'CANDIDATE', CAND_MAP, {
      validateOnly: 'true',
    });
    expect(dry.status, JSON.stringify(dry.body)).toBe(200);
    expect((dry.body as Result).rows.map((r) => r.outcome)).toEqual([
      'CREATED',
      'CREATED',
      'FAILED',
      'FAILED',
      'FAILED',
      'FAILED',
      'FAILED',
      'CREATED',
    ]);
    expect(
      await prisma.migrationRecord.count({
        where: { externalId: { startsWith: `K-${tag}-` } },
      }),
    ).toBe(0);

    const res = (await post(cookie, csv, 'CANDIDATE', CAND_MAP)).body as Result;
    expect(res).toMatchObject({ total: 8, created: 3, failed: 5 });
    expect(res.rows[2].reason).toBe(
      'This job id has not been imported yet. Import the jobs file first.',
    );
    expect(res.rows[3].reason).toContain('This stage is not one of');
    expect(res.rows[4].reason).toContain('Joined needs a joining date');
    expect(res.rows[5].reason).toBe('A stage needs a job id on the same row.');
    expect(res.rows[6].reason).toBe('This requirement is not open.');

    const links = await prisma.migrationRecord.findMany({
      where: { entity: 'CANDIDATE', externalId: { startsWith: `K-${tag}-` } },
      orderBy: { externalId: 'asc' },
    });
    expect(links.map((l) => l.externalId)).toEqual([
      `K-${tag}-1`,
      `K-${tag}-2`,
      `K-${tag}-8`,
    ]);
    const subs = await prisma.submission.findMany({
      where: { candidateId: { in: links.map((l) => l.recordId) } },
      include: { stageChanges: { orderBy: { createdAt: 'asc' } } },
    });
    const of = (externalId: string) =>
      subs.find(
        (s) =>
          s.candidateId ===
          links.find((l) => l.externalId === externalId)?.recordId,
      );
    expect(of(`K-${tag}-1`)?.stage).toBe('CV_SUBMITTED');
    expect(of(`K-${tag}-1`)?.stageChanges.map((c) => c.toStage)).toEqual([
      'INTERESTED',
      'CV_SUBMITTED',
    ]);
    expect(of(`K-${tag}-2`)?.stage).toBe('INTERESTED');
    expect(of(`K-${tag}-8`)).toBeUndefined();
    // A failed row leaves no candidate behind (one transaction per row).
    expect(
      await prisma.migrationRecord.count({
        where: { externalId: `K-${tag}-3` },
      }),
    ).toBe(0);
  });

  it('a re-run of the same file skips every id and adds no second submission', async () => {
    const csv = `Id,Name,Mobile,Job,Stage\nR-${tag}-1,Deepa R,${phone()},${openJob},Selected`;
    const first = (await post(cookie, csv, 'CANDIDATE', CAND_MAP))
      .body as Result;
    expect(first.created).toBe(1);
    const again = await post(cookie, csv, 'CANDIDATE', CAND_MAP);
    expect(again.body).toMatchObject({ created: 0, skipped: 1 });
    const link = await prisma.migrationRecord.findFirstOrThrow({
      where: { externalId: `R-${tag}-1`, entity: 'CANDIDATE' },
    });
    expect(
      await prisma.submission.count({ where: { candidateId: link.recordId } }),
    ).toBe(1);
  });
});
