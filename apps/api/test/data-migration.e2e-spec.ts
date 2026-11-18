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
  person: string;
  cells: string[];
};
type Result = {
  validateOnly: boolean;
  entity: string;
  runId: string | null;
  total: number;
  created: number;
  skipped: number;
  failed: number;
  rows: Row[];
};

const phone = () => `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;

// T-870 (F-137, D-342 to D-344): the Owner's migration of an old CRM or ATS export, with idempotent re-runs and a reconciliation report.
describe('Data migration (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const phones: string[] = [];

  const mapping = (m: Record<string, string>) => JSON.stringify(m);

  function post(
    path: string,
    cookie: string,
    csv: string | null,
    fields: Record<string, string>,
  ) {
    let req = request(app.getHttpServer())
      .post(`/api/v1/data-migration${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch');
    for (const [key, value] of Object.entries(fields))
      req = req.field(key, value);
    if (csv !== null) req = req.attach('file', Buffer.from(csv), 'export.csv');
    return req;
  }
  const get = (path: string, cookie: string) =>
    request(app.getHttpServer())
      .get(`/api/v1/data-migration${path}`)
      .set('Cookie', cookie);

  const CLIENT_MAP = mapping({
    externalId: 'Id',
    name: 'Company',
    status: 'Status',
    gstin: 'GST',
  });
  const JOB_MAP = mapping({
    externalId: 'Id',
    clientExternalId: 'Client',
    title: 'Title',
    openings: 'Openings',
  });
  const CAND_MAP = mapping({
    externalId: 'Id',
    name: 'Name',
    phone: 'Mobile',
    email: 'Email',
    consent: 'Consent',
  });

  async function owner() {
    const boss = await createDeepa('BOSS');
    return sessionFor(boss);
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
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

  it.each(ROLES.filter((r) => r !== 'BOSS'))(
    'a %s gets 403 on every route',
    async (role) => {
      const cookie = await sessionFor(await createDeepa(role));
      await post('/preview', cookie, 'Id\n1', { entity: 'CLIENT' }).expect(403);
      await post('/import', cookie, 'Id,Company\n1,x', {
        entity: 'CLIENT',
        mapping: mapping({ externalId: 'Id', name: 'Company' }),
      }).expect(403);
      await get('/summary', cookie).expect(403);
      await get('/runs', cookie).expect(403);
      await get(`/runs/${randomUUID()}/report`, cookie).expect(403);
    },
  );

  it('previews headers, sample rows and a suggested mapping', async () => {
    const cookie = await owner();
    const res = await post(
      '/preview',
      cookie,
      'Id,Company Name,GST No,Status\nA1,Deepa Ltd,,Active\nA2,x,,',
      { entity: 'CLIENT' },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      entity: 'CLIENT',
      format: 'CSV',
      rowCount: 2,
      suggestedMapping: {
        externalId: 'Id',
        name: 'Company Name',
        gstin: 'GST No',
        status: 'Status',
      },
    });
  });

  it('refuses a missing file, a bad entity, a bad mapping and a missing id column', async () => {
    const cookie = await owner();
    await post('/import', cookie, null, {
      entity: 'CLIENT',
      mapping: CLIENT_MAP,
    }).expect(400);
    await post('/preview', cookie, 'Id\n1', { entity: 'VENDOR' }).expect(400);
    await post('/import', cookie, 'Id,Company\n1,x', {
      entity: 'CLIENT',
      mapping: '{not json',
    }).expect(400);
    const noId = await post('/import', cookie, 'Id,Company\n1,x', {
      entity: 'CLIENT',
      mapping: mapping({ name: 'Company' }),
    });
    expect(noId.status).toBe(400);
    expect(noId.body.message).toContain('id in the old system');
    await post('/import', cookie, 'Id,Company\n1,x', {
      entity: 'CANDIDATE',
      mapping: mapping({
        externalId: 'Id',
        name: 'Company',
        phone: 'Id',
        consent: 'x',
      }),
    }).expect(400);
  });

  it('imports clients then jobs then candidates; a dry run writes nothing; a re-run skips every id', async () => {
    const cookie = await owner();
    const ownRuns = () =>
      prisma.migrationRun.count({ where: { createdById: { in: userIds } } });
    const before = await ownRuns();
    const clients = [
      'Id,Company,Status,GST',
      `C-${tag}-1,Deepa Textiles ${tag},On hold,`,
      `C-${tag}-2,Deepa Mills ${tag},,`,
      `C-${tag}-3,,,`,
      `C-${tag}-4,Deepa Works ${tag},sleeping,`,
      `,Deepa No Id ${tag},,`,
      `C-${tag}-1,Deepa Twin ${tag},,`,
    ].join('\n');

    const dry = await post('/import', cookie, clients, {
      entity: 'CLIENT',
      mapping: CLIENT_MAP,
      validateOnly: 'true',
    });
    expect(dry.status, JSON.stringify(dry.body)).toBe(200);
    const dryBody = dry.body as Result;
    expect(dryBody).toMatchObject({
      validateOnly: true,
      runId: null,
      total: 6,
      created: 2,
      skipped: 0,
      failed: 4,
    });
    expect(await ownRuns()).toBe(before);
    expect(
      await prisma.client.count({ where: { name: { contains: tag } } }),
    ).toBe(0);

    const real = (
      await post('/import', cookie, clients, {
        entity: 'CLIENT',
        mapping: CLIENT_MAP,
      })
    ).body as Result;
    expect(real).toMatchObject({ created: 2, skipped: 0, failed: 4, total: 6 });
    expect(real.created + real.skipped + real.failed).toBe(real.total);
    expect(real.rows.map((r) => r.outcome)).toEqual([
      'CREATED',
      'CREATED',
      'FAILED',
      'FAILED',
      'FAILED',
      'FAILED',
    ]);
    expect(real.rows[2].reason).toBe('Enter the client name.');
    expect(real.rows[3].reason).toBe('Choose active, on hold or closed.');
    expect(real.rows[4].reason).toBe('This row has no id from the old system.');
    expect(real.rows[5].reason).toBe(
      'This id is already on row 2 of this file.',
    );
    expect(real.rows[2].cells).toEqual([`C-${tag}-3`, '', '', '']);
    const hold = await prisma.client.findFirst({
      where: { name: `Deepa Textiles ${tag}` },
      select: { status: true, manager: { select: { role: true } } },
    });
    expect(hold).toMatchObject({
      status: 'ON_HOLD',
      manager: { role: 'BOSS' },
    });

    // The same file again: the two ids are skipped, the rest fail the same way, nothing doubles.
    const again = (
      await post('/import', cookie, clients, {
        entity: 'CLIENT',
        mapping: CLIENT_MAP,
      })
    ).body as Result;
    expect(again).toMatchObject({ created: 0, skipped: 2, failed: 4 });
    expect(
      await prisma.client.count({ where: { name: { contains: tag } } }),
    ).toBe(2);

    // Jobs name a client by its old id.
    const jobs = [
      'Id,Client,Title,Openings',
      `J-${tag}-1,C-${tag}-1,Support executive,3`,
      `J-${tag}-2,C-${tag}-9,Orphan job,1`,
      `J-${tag}-3,C-${tag}-2,Sales lead,`,
      `J-${tag}-4,C-${tag}-2,Bad openings,many`,
    ].join('\n');
    const jobRun = (
      await post('/import', cookie, jobs, {
        entity: 'REQUIREMENT',
        mapping: JOB_MAP,
      })
    ).body as Result;
    expect(jobRun).toMatchObject({ created: 2, skipped: 0, failed: 2 });
    expect(jobRun.rows[1].reason).toContain('Import the clients file first');
    expect(jobRun.rows[3].reason).toBe('Enter the openings as a whole number.');
    const support = await prisma.requirement.findFirst({
      where: {
        title: 'Support executive',
        client: { name: { contains: tag } },
      },
      select: { openings: true },
    });
    expect(support?.openings).toBe(3);
    const sales = await prisma.requirement.findFirst({
      where: { title: 'Sales lead', client: { name: { contains: tag } } },
      select: { openings: true },
    });
    expect(sales?.openings).toBe(1);

    // Candidates reuse the candidate rules, including duplicate phones.
    const p1 = phone();
    const p2 = phone();
    phones.push(p1, p2);
    const cands = [
      'Id,Name,Mobile,Email,Consent',
      `K-${tag}-1,Deepa One,${p1},one-${tag}@example.test,yes`,
      `K-${tag}-2,Deepa Two,${p2},,no`,
      `K-${tag}-3,Deepa Same Phone,${p1},,`,
      `K-${tag}-4,Deepa Bad,123,,`,
    ].join('\n');
    const candRun = (
      await post('/import', cookie, cands, {
        entity: 'CANDIDATE',
        mapping: CAND_MAP,
        consentSource: 'WRITTEN',
      })
    ).body as Result;
    expect(candRun).toMatchObject({ created: 2, skipped: 0, failed: 2 });
    expect(candRun.rows[2].reason).toBe(
      'This phone number is already on row 2 of this file.',
    );
    const one = await prisma.candidate.findFirst({
      where: { phone: p1 },
      select: { id: true, owner: { select: { role: true } } },
    });
    expect(one?.owner.role).toBe('BOSS');
    expect(
      await prisma.candidateConsentEvent.count({
        where: { candidateId: one?.id },
      }),
    ).toBe(1);
    // A different id for the same person is refused by the candidate rules, not duplicated.
    const dupe = (
      await post(
        '/import',
        cookie,
        `Id,Name,Mobile\nK-${tag}-9,Deepa Again,${p2}`,
        {
          entity: 'CANDIDATE',
          mapping: mapping({ externalId: 'Id', name: 'Name', phone: 'Mobile' }),
        },
      )
    ).body as Result;
    expect(dupe).toMatchObject({ created: 0, failed: 1 });
    expect(dupe.rows[0].reason).toBe(
      'A candidate with this phone number already exists.',
    );

    // Reconciliation: runs, summary, report.
    const runs = await get('/runs?entity=CLIENT&pageSize=100', cookie);
    expect(runs.status).toBe(200);
    expect(
      runs.body.items.some((r: { id: string }) => r.id === real.runId),
    ).toBe(true);
    const summary = await get('/summary', cookie);
    const clientLine = summary.body.items.find(
      (i: { entity: string }) => i.entity === 'CLIENT',
    );
    expect(clientLine.linked).toBeGreaterThanOrEqual(2);
    expect(clientLine.runs).toBeGreaterThanOrEqual(2);
    const report = await get(`/runs/${real.runId}/report`, cookie);
    expect(report.status).toBe(200);
    expect(report.headers['content-type']).toContain('text/csv');
    expect(report.headers['content-disposition']).toContain('attachment');
    const text = report.text;
    expect(text).toContain(
      'Row,Id in the old system,Result,Why,Id,Company,Status,GST',
    );
    expect(text).toContain('Created');
    expect(text).toContain('Enter the client name.');
    const failedRun = await prisma.migrationRun.findUnique({
      where: { id: real.runId as string },
      select: {
        sourceRows: true,
        createdRows: true,
        skippedRows: true,
        failedRows: true,
      },
    });
    expect(failedRun?.createdRows).toBe(2);
    await get(`/runs/${randomUUID()}/report`, cookie).expect(404);
    await get('/runs/not-a-uuid/report', cookie).expect(400);
    // Nothing was deleted.
    expect(
      await prisma.migrationRecord.count({
        where: { externalId: { contains: tag } },
      }),
    ).toBe(6);
  });

  it('maps the candidate source column: a label or a key is stored, blank leaves it unset, anything else fails the row (T-2084)', async () => {
    const cookie = await owner();
    const [a, b, c, d] = [phone(), phone(), phone(), phone()];
    phones.push(a, b, c, d);
    const csv = [
      'Id,Name,Mobile,Lead Source',
      `SRC-${tag}-1,Deepa Portal,${a},Job portal`,
      `SRC-${tag}-2,Deepa Walk,${b},WALK_IN`,
      `SRC-${tag}-3,Deepa Blank,${c},`,
      `SRC-${tag}-4,Deepa Board,${d},Billboard`,
    ].join('\n');
    const preview = await post('/preview', cookie, csv, {
      entity: 'CANDIDATE',
    }).expect(200);
    expect(preview.body.suggestedMapping).toMatchObject({
      source: 'Lead Source',
    });
    const res = (
      await post('/import', cookie, csv, {
        entity: 'CANDIDATE',
        mapping: mapping({
          externalId: 'Id',
          name: 'Name',
          phone: 'Mobile',
          source: 'Lead Source',
        }),
      })
    ).body as Result;
    expect([res.created, res.failed]).toEqual([3, 1]);
    expect(res.rows[3].reason).toBe(
      'Source must be job portal, referral, vendor, walk-in, website or other.',
    );
    const sources = await prisma.candidate.findMany({
      where: { phone: { in: [a, b, c, d] } },
      select: { phone: true, source: true },
    });
    const byPhone = new Map(sources.map((r) => [r.phone, r.source]));
    expect(byPhone.get(a)).toBe('PORTAL');
    expect(byPhone.get(b)).toBe('WALK_IN');
    expect(byPhone.get(c)).toBeNull();
    expect(byPhone.has(d)).toBe(false);
  });

  it('writes a formula-looking cell of a failed row as text in the report', async () => {
    const cookie = await owner();
    const res = (
      await post(
        '/import',
        cookie,
        `Id,Company,Status,GST\nF-${tag},=HYPERLINK("x"),sleeping,`,
        { entity: 'CLIENT', mapping: CLIENT_MAP },
      )
    ).body as Result;
    expect(res).toMatchObject({ created: 0, failed: 1 });
    const report = await get(`/runs/${res.runId}/report`, cookie);
    expect(report.text).toContain(`"'=HYPERLINK(""x"")"`);
  });

  it('warns, without blocking, when two rows share a client name under different ids', async () => {
    const cookie = await owner();
    const res = (
      await post(
        '/import',
        cookie,
        `Id,Company,Status,GST\nW-${tag}-1,Deepa Twin Co ${tag},,\nW-${tag}-2,deepa twin co ${tag},,`,
        { entity: 'CLIENT', mapping: CLIENT_MAP, validateOnly: 'true' },
      )
    ).body as Result & { warnings: string[] };
    expect(res.created).toBe(2);
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]).toContain('Rows 2 and 3');
  });

  it('refuses a file with too many rows', async () => {
    const cookie = await owner();
    const csv = [
      'Id,Company',
      ...Array.from({ length: 501 }, (_, i) => `R${i},x`),
    ].join('\n');
    const res = await post('/import', cookie, csv, {
      entity: 'CLIENT',
      mapping: mapping({ externalId: 'Id', name: 'Company' }),
    });
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('Import at most 500 clients at a time.');
  });

  // T-1029 (D-396): a mapped owner email names who the record starts with.
  describe('owner column', () => {
    const OWNER_CLIENT_MAP = mapping({
      externalId: 'Id',
      name: 'Company',
      ownerEmail: 'Manager',
    });
    const OWNER_CAND_MAP = mapping({
      externalId: 'Id',
      name: 'Name',
      phone: 'Mobile',
      ownerEmail: 'Owner',
    });

    it('gives a client to the Manager its email names, in the first change row, and shows the person in the dry run', async () => {
      const cookie = await owner();
      const boss = await createDeepa('BOSS');
      const manager = await createDeepa('MANAGER', boss.id);
      const csv = `Id,Company,Manager\nO-${tag}-1,Deepa Owned ${tag},${manager.email.toUpperCase()}\nO-${tag}-2,Deepa Plain ${tag},`;
      const dry = (
        await post('/import', cookie, csv, {
          entity: 'CLIENT',
          mapping: OWNER_CLIENT_MAP,
          validateOnly: 'true',
        })
      ).body as Result;
      expect(dry.rows.map((r) => [r.outcome, r.person])).toEqual([
        ['CREATED', 'Deepa'],
        ['CREATED', ''],
      ]);
      expect(
        await prisma.migrationRecord.count({
          where: { externalId: `O-${tag}-1` },
        }),
      ).toBe(0);

      const res = (
        await post('/import', cookie, csv, {
          entity: 'CLIENT',
          mapping: OWNER_CLIENT_MAP,
        })
      ).body as Result;
      expect(res.created).toBe(2);
      const links = await prisma.migrationRecord.findMany({
        where: { externalId: { startsWith: `O-${tag}-` } },
        orderBy: { externalId: 'asc' },
      });
      const clients = await prisma.client.findMany({
        where: { id: { in: links.map((l) => l.recordId) } },
        include: { changes: true },
      });
      const byId = new Map(clients.map((c) => [c.id, c]));
      const first = byId.get(links[0].recordId);
      const second = byId.get(links[1].recordId);
      expect(first?.managerId).toBe(manager.id);
      expect(first?.changes[0].toManagerId).toBe(manager.id);
      expect(second?.managerId).not.toBe(manager.id);
    });

    it('fails a client row whose email is a Recruiter, an unknown address or an archived Manager', async () => {
      const cookie = await owner();
      const boss = await createDeepa('BOSS');
      const recruiter = await createDeepa('RECRUITER', boss.id);
      const gone = await createDeepa('MANAGER', boss.id, {
        archivedAt: new Date(),
      });
      const csv = [
        'Id,Company,Manager',
        `F-${tag}-1,Deepa A ${tag},${recruiter.email}`,
        `F-${tag}-2,Deepa B ${tag},nobody-${tag}@example.test`,
        `F-${tag}-3,Deepa C ${tag},${gone.email}`,
      ].join('\n');
      const res = (
        await post('/import', cookie, csv, {
          entity: 'CLIENT',
          mapping: OWNER_CLIENT_MAP,
        })
      ).body as Result;
      expect(res.failed).toBe(3);
      expect(res.created).toBe(0);
      expect(res.rows[0].reason).toContain('No active Manager or Owner');
      expect(res.rows[0].person).toBe('');
      expect(
        await prisma.migrationRecord.count({
          where: { externalId: { startsWith: `F-${tag}-` } },
        }),
      ).toBe(0);
    });

    it('gives a candidate to the Recruiter its email names and hides the email of a failed row in the stored run', async () => {
      const cookie = await owner();
      const boss = await createDeepa('BOSS');
      const recruiter = await createDeepa('RECRUITER', boss.id);
      const a = phone();
      const b = phone();
      phones.push(a, b);
      const csv = [
        'Id,Name,Mobile,Owner',
        `OC-${tag}-1,Deepa One,${a},${recruiter.email}`,
        `OC-${tag}-2,Deepa Two,${b},stranger-${tag}@example.test`,
      ].join('\n');
      const res = (
        await post('/import', cookie, csv, {
          entity: 'CANDIDATE',
          mapping: OWNER_CAND_MAP,
        })
      ).body as Result;
      expect([res.created, res.failed]).toEqual([1, 1]);
      expect(res.rows[0].person).toBe('Deepa');
      expect(res.rows[1].reason).toContain('No active Manager, Team Lead');
      const link = await prisma.migrationRecord.findFirstOrThrow({
        where: { entity: 'CANDIDATE', externalId: `OC-${tag}-1` },
      });
      const candidate = await prisma.candidate.findUniqueOrThrow({
        where: { id: link.recordId },
      });
      expect(candidate.ownerId).toBe(recruiter.id);
      const run = await prisma.migrationRun.findUniqueOrThrow({
        where: { id: res.runId as string },
      });
      expect(JSON.stringify(run.outcomes)).not.toContain('stranger-');
    });

    it('shows the same person in the dry run and the real run, names the person in the report, and gives a blank-email client to the importer', async () => {
      const importer = await createDeepa('BOSS');
      const cookie = await sessionFor(importer);
      const manager = await createDeepa('MANAGER', importer.id);
      const csv = `Id,Company,Manager\nP-${tag}-1,Deepa P1 ${tag},${manager.email}\nP-${tag}-2,Deepa P2 ${tag},`;
      const fields = { entity: 'CLIENT', mapping: OWNER_CLIENT_MAP };
      const dry = (
        await post('/import', cookie, csv, { ...fields, validateOnly: 'true' })
      ).body as Result;
      const real = (await post('/import', cookie, csv, fields)).body as Result;
      expect(real.rows.map((r) => r.person)).toEqual(
        dry.rows.map((r) => r.person),
      );
      const link = await prisma.migrationRecord.findFirstOrThrow({
        where: { entity: 'CLIENT', externalId: `P-${tag}-2` },
      });
      const plain = await prisma.client.findUniqueOrThrow({
        where: { id: link.recordId },
      });
      expect(plain.managerId).toBe(importer.id);
      const report = await get(`/runs/${real.runId}/report`, cookie);
      expect(report.text).toContain('Why,Manager,Id,Company,Manager');
      expect(report.text).toContain('Created,,');
      expect(report.text).toContain('Created,,Deepa');
    });

    it('names who a run’s records went to in the run history, once per person, and nobody for a run with no owner column or purged details', async () => {
      const importer = await createDeepa('BOSS');
      const cookie = await sessionFor(importer);
      const zed = await createDeepa('MANAGER', importer.id, {
        name: `Zed ${tag}`,
      });
      const amy = await createDeepa('MANAGER', importer.id, {
        name: `Amy ${tag}`,
      });
      const csv = [
        'Id,Company,Manager',
        `N-${tag}-1,Deepa N1 ${tag},${zed.email}`,
        `N-${tag}-2,Deepa N2 ${tag},${amy.email}`,
        `N-${tag}-3,Deepa N3 ${tag},${zed.email.toUpperCase()}`,
        `N-${tag}-4,Deepa N4 ${tag},`,
      ].join('\n');
      const named = (
        await post('/import', cookie, csv, {
          entity: 'CLIENT',
          mapping: OWNER_CLIENT_MAP,
        })
      ).body as Result;
      const plain = (
        await post(
          '/import',
          cookie,
          `Id,Company\nN-${tag}-5,Deepa N5 ${tag}`,
          {
            entity: 'CLIENT',
            mapping: mapping({ externalId: 'Id', name: 'Company' }),
          },
        )
      ).body as Result;
      const purged = (
        await post(
          '/import',
          cookie,
          `Id,Company,Manager\nN-${tag}-6,Deepa N6 ${tag},${amy.email}`,
          {
            entity: 'CLIENT',
            mapping: OWNER_CLIENT_MAP,
          },
        )
      ).body as Result;
      await prisma.migrationRun.update({
        where: { id: purged.runId as string },
        data: { outcomes: [], outcomesPurgedAt: new Date() },
      });
      const list = await get('/runs?entity=CLIENT&pageSize=100', cookie);
      expect(list.status).toBe(200);
      const people = (id: string | null) =>
        (list.body.items as { id: string; people: string[] }[]).find(
          (item) => item.id === id,
        )?.people;
      expect(people(named.runId)).toEqual([`Amy ${tag}`, `Zed ${tag}`]);
      expect(people(plain.runId)).toEqual([]);
      expect(people(purged.runId)).toEqual([]);
    });

    it('stores a failed client row with its email cell hidden', async () => {
      const cookie = await owner();
      const csv = `Id,Company,Manager\nH-${tag}-1,Deepa H ${tag},hidden-${tag}@example.test`;
      const res = (
        await post('/import', cookie, csv, {
          entity: 'CLIENT',
          mapping: OWNER_CLIENT_MAP,
        })
      ).body as Result;
      expect(res.failed).toBe(1);
      const run = await prisma.migrationRun.findUniqueOrThrow({
        where: { id: res.runId as string },
      });
      const stored = JSON.stringify(run.outcomes);
      expect(stored).toContain('(hidden)');
      expect(stored).not.toContain('hidden-');
    });

    it('refuses an Accounts or archived person as a candidate owner, takes a padded mixed-case email, and a re-run after a failed row creates once then skips', async () => {
      const cookie = await owner();
      const boss = await createDeepa('BOSS');
      const accounts = await createDeepa('ACCOUNTS', boss.id);
      const gone = await createDeepa('RECRUITER', boss.id, {
        archivedAt: new Date(),
      });
      const recruiter = await createDeepa('RECRUITER', boss.id);
      const [a, b, c] = [phone(), phone(), phone()];
      phones.push(a, b, c);
      const bad = [
        'Id,Name,Mobile,Owner',
        `OR-${tag}-1,Deepa A,${a},${accounts.email}`,
        `OR-${tag}-2,Deepa B,${b},${gone.email}`,
        `OR-${tag}-3,Deepa C,${c}, ${recruiter.email.toUpperCase()} `,
      ].join('\n');
      const first = (
        await post('/import', cookie, bad, {
          entity: 'CANDIDATE',
          mapping: OWNER_CAND_MAP,
        })
      ).body as Result;
      expect(first.rows.map((r) => r.outcome)).toEqual([
        'FAILED',
        'FAILED',
        'CREATED',
      ]);
      const link = await prisma.migrationRecord.findFirstOrThrow({
        where: { entity: 'CANDIDATE', externalId: `OR-${tag}-3` },
      });
      const owned = await prisma.candidate.findUniqueOrThrow({
        where: { id: link.recordId },
      });
      expect(owned.ownerId).toBe(recruiter.id);

      const fixed = [
        'Id,Name,Mobile,Owner',
        `OR-${tag}-1,Deepa A,${a},${recruiter.email}`,
      ].join('\n');
      const fields = { entity: 'CANDIDATE', mapping: OWNER_CAND_MAP };
      const second = (await post('/import', cookie, fixed, fields))
        .body as Result;
      expect(second.rows[0].outcome).toBe('CREATED');
      const third = (await post('/import', cookie, fixed, fields))
        .body as Result;
      expect(third.rows[0].outcome).toBe('SKIPPED');
    });

    it('rejects an owner column in a jobs file', async () => {
      const cookie = await owner();
      const res = await post(
        '/import',
        cookie,
        'Id,Client,Title,Owner\n1,2,x,y',
        {
          entity: 'REQUIREMENT',
          mapping: mapping({
            externalId: 'Id',
            clientExternalId: 'Client',
            title: 'Title',
            ownerEmail: 'Owner',
          }),
        },
      );
      expect(res.status).toBe(400);
    });
  });

  // T-1032 (D-931): update mode fills blanks of linked records only.
  describe('update mode (fill blanks)', () => {
    const MAP = mapping({
      externalId: 'Id',
      name: 'Company',
      industry: 'Industry',
      city: 'City',
      state: 'State',
    });

    it('fills only blank client fields, reports each changed record, keeps a person’s values, and the default still skips', async () => {
      const cookie = await owner();
      const first = await post(
        '/import',
        cookie,
        `Id,Company,Industry,City,State\nU-${tag}-1,Deepa Looms ${tag},Textiles,,\nU-${tag}-2,Deepa Dyes ${tag},,,`,
        { entity: 'CLIENT', mapping: MAP },
      );
      expect((first.body as Result).created).toBe(2);
      const link = await prisma.migrationRecord.findFirstOrThrow({
        where: { entity: 'CLIENT', externalId: `U-${tag}-2` },
        select: { recordId: true },
      });
      await prisma.client.update({
        where: { id: link.recordId },
        data: { city: 'Pune' },
      });

      const file = `Id,Company,Industry,City,State\nU-${tag}-1,Renamed ${tag},Other,Surat,Gujarat\nU-${tag}-2,Deepa Dyes ${tag},Dyes,Mumbai,\nU-${tag}-9,Deepa New ${tag},,,`;
      // Default: skipped, nothing changes.
      const plain = await post('/import', cookie, file, {
        entity: 'CLIENT',
        mapping: MAP,
      });
      const plainBody = plain.body as Result;
      expect(plainBody).toMatchObject({ created: 1, updated: 0, skipped: 2 });

      const file2 = file.replace(`U-${tag}-9`, `U-${tag}-8`);
      const dry = await post('/import', cookie, file2, {
        entity: 'CLIENT',
        mapping: MAP,
        validateOnly: 'true',
        updateExisting: 'true',
      });
      expect(dry.body).toMatchObject({ updated: 2, created: 1 });
      const stillBlank = await prisma.client.findUniqueOrThrow({
        where: { id: link.recordId },
        select: { industry: true },
      });
      expect(stillBlank.industry ?? '').toBe('');

      const res = await post('/import', cookie, file2, {
        entity: 'CLIENT',
        mapping: MAP,
        updateExisting: 'true',
      });
      const body = res.body as Result;
      expect(body).toMatchObject({ created: 1, updated: 2, skipped: 0 });
      const byId = (id: string) =>
        body.rows.find((r) => r.externalId === `U-${tag}-${id}`);
      expect(byId('1')).toMatchObject({
        outcome: 'UPDATED',
        reason: 'Filled: city, state.',
      });
      expect(byId('2')).toMatchObject({
        outcome: 'UPDATED',
        reason: 'Filled: industry.',
      });
      const one = await prisma.migrationRecord.findFirstOrThrow({
        where: { entity: 'CLIENT', externalId: `U-${tag}-1` },
        select: { recordId: true },
      });
      expect(
        await prisma.client.findUniqueOrThrow({
          where: { id: one.recordId },
          select: { name: true, industry: true, city: true, state: true },
        }),
      ).toEqual({
        name: `Deepa Looms ${tag}`,
        industry: 'Textiles',
        city: 'Surat',
        state: 'Gujarat',
      });
      expect(
        await prisma.client.findUniqueOrThrow({
          where: { id: link.recordId },
          select: { industry: true, city: true },
        }),
      ).toEqual({ industry: 'Dyes', city: 'Pune' });

      // A second update re-run has nothing blank left: skipped, not updated.
      const again = await post('/import', cookie, file2, {
        entity: 'CLIENT',
        mapping: MAP,
        updateExisting: 'true',
      });
      expect(again.body).toMatchObject({ updated: 0, skipped: 3 });
      const run = (await get('/runs', cookie)).body as {
        items: { id: string; updated: number; incomplete: boolean }[];
      };
      expect(run.items.find((r) => r.id === body.runId)).toMatchObject({
        updated: 2,
        incomplete: false,
      });
      const report = await get(`/runs/${body.runId}/report`, cookie);
      expect(report.text).toContain('Updated');
    });

    it('fills a job’s blank location and refuses update mode for candidates', async () => {
      const cookie = await owner();
      await post('/import', cookie, `Id,Company\nUJ-${tag},Deepa Jobs ${tag}`, {
        entity: 'CLIENT',
        mapping: mapping({ externalId: 'Id', name: 'Company' }),
      });
      const map = mapping({
        externalId: 'Id',
        clientExternalId: 'Client',
        title: 'Title',
        location: 'Location',
      });
      await post(
        '/import',
        cookie,
        `Id,Client,Title,Location\nJ-${tag},UJ-${tag},Welder,`,
        { entity: 'REQUIREMENT', mapping: map },
      );
      const res = await post(
        '/import',
        cookie,
        `Id,Client,Title,Location\nJ-${tag},UJ-${tag},Changed,Pune`,
        { entity: 'REQUIREMENT', mapping: map, updateExisting: 'true' },
      );
      expect((res.body as Result).rows[0]).toMatchObject({
        outcome: 'UPDATED',
        reason: 'Filled: location.',
      });
      const link = await prisma.migrationRecord.findFirstOrThrow({
        where: { entity: 'REQUIREMENT', externalId: `J-${tag}` },
        select: { recordId: true },
      });
      expect(
        await prisma.requirement.findUniqueOrThrow({
          where: { id: link.recordId },
          select: { title: true, location: true },
        }),
      ).toEqual({ title: 'Welder', location: 'Pune' });

      const cand = await post('/import', cookie, 'Id,Name,Mobile\n1,A,9', {
        entity: 'CANDIDATE',
        mapping: mapping({ externalId: 'Id', name: 'Name', phone: 'Mobile' }),
        updateExisting: 'true',
      });
      expect(cand.status).toBe(400);
    });
  });
});
