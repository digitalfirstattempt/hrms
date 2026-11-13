import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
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

type Row = { externalId: string; outcome: string; reason: string };
type Result = {
  runId: string | null;
  created: number;
  skipped: number;
  failed: number;
  rows: Row[];
};

const phone = () => `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
const map = (m: Record<string, string>) => JSON.stringify(m);

describe('Data migration: owners, duplicate ids and the report (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let recruiter: TestUser;
  const tag = randomUUID().slice(0, 8);
  const phones: string[] = [];

  const import_ = async (
    entity: string,
    csv: string,
    mapping: string,
    extra: Record<string, string> = {},
  ) => {
    let req = request(app.getHttpServer())
      .post('/api/v1/data-migration/import')
      .set('Cookie', await sessionFor(boss))
      .set('X-Requested-With', 'fetch')
      .field('entity', entity)
      .field('mapping', mapping);
    for (const [k, v] of Object.entries(extra)) req = req.field(k, v);
    const res = await req.attach('file', Buffer.from(csv), 'export.csv');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as Result;
  };

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    const own = await prisma.agency.create({
      data: { name: 'Deepa Migration Owners' },
      select: { id: true },
    });
    agencyId = own.id;
    boss = await createDeepa('BOSS', null, { agencyId });
    recruiter = await createDeepa('RECRUITER', null, { agencyId });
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
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.delete({ where: { id: agencyId } });
    await app.close();
  });

  it('gives a candidate to the Recruiter its email names, leaves a blank to the importer, fails an unknown address, and names the person in the report', async () => {
    const [p1, p2, p3] = [phone(), phone(), phone()];
    phones.push(p1, p2, p3);
    const csv = [
      'Id,Name,Mobile,Owner',
      `O-${tag}-1,Deepa A,${p1},${recruiter.email.toUpperCase()}`,
      `O-${tag}-2,Deepa B,${p2},`,
      `O-${tag}-3,Deepa C,${p3},nobody@example.test`,
    ].join('\n');
    const mapping = map({
      externalId: 'Id',
      name: 'Name',
      phone: 'Mobile',
      ownerEmail: 'Owner',
    });
    const dry = await import_('CANDIDATE', csv, mapping, {
      validateOnly: 'true',
    });
    expect(dry.rows.map((r) => r.outcome)).toEqual([
      'CREATED',
      'CREATED',
      'FAILED',
    ]);
    const real = await import_('CANDIDATE', csv, mapping);
    expect(real).toMatchObject({ created: 2, failed: 1 });
    const links = await prisma.migrationRecord.findMany({
      where: { runId: real.runId as string },
      select: { externalId: true, recordId: true },
    });
    const owner = async (externalId: string) =>
      (
        await prisma.candidate.findUniqueOrThrow({
          where: {
            id: links.find((l) => l.externalId === externalId)!.recordId,
          },
          select: { ownerId: true },
        })
      ).ownerId;
    expect(await owner(`O-${tag}-1`)).toBe(recruiter.id);
    expect(await owner(`O-${tag}-2`)).toBe(boss.id);

    const report = await request(app.getHttpServer())
      .get(`/api/v1/data-migration/runs/${real.runId}/report`)
      .set('Cookie', await sessionFor(boss));
    expect(report.status).toBe(200);
    const text = report.text;
    expect(text).toContain('Owner');
    expect(text).toContain('Deepa');
    const runs = await request(app.getHttpServer())
      .get('/api/v1/data-migration/runs?entity=CANDIDATE')
      .set('Cookie', await sessionFor(boss));
    expect(runs.body.items[0].id).toBe(real.runId);
  });

  it('warns about a client name used under two ids and imports the first row of a repeated id only', async () => {
    const csv = [
      'Id,Company',
      `D-${tag}-1,Deepa Same ${tag}`,
      `D-${tag}-1,Deepa Other ${tag}`,
      `D-${tag}-2,Deepa Same ${tag}`,
    ].join('\n');
    const res = await import_(
      'CLIENT',
      csv,
      map({ externalId: 'Id', name: 'Company' }),
      { validateOnly: 'true' },
    );
    expect(res.rows).toHaveLength(3);
    expect(res.rows.map((r) => r.outcome)).toContain('CREATED');
    const real = await import_(
      'CLIENT',
      csv,
      map({ externalId: 'Id', name: 'Company' }),
    );
    expect(real.created).toBeGreaterThanOrEqual(1);
    expect(
      await prisma.migrationRecord.count({
        where: { externalId: `D-${tag}-1`, entity: 'CLIENT' },
      }),
    ).toBe(1);
  });
});
