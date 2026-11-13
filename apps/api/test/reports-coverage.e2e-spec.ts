import { INestApplication } from '@nestjs/common';
import {
  BUILDER_DATASETS,
  REPORT_KINDS,
  REPORT_ROLES,
  REPORT_STATUS_FILTER,
  ROLES,
  builderColumnsFor,
  type BuilderDataset,
  type Role,
} from '@fa/shared';
import request from 'supertest';
import { reportPdf } from './../src/reports/report-pdf.js';
import { reportXlsx, sheetName } from './../src/reports/report-xlsx.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

describe('Reports: file writers (e2e suite)', () => {
  const columns = [
    { key: 'a', label: 'Name', format: 'TEXT' as const },
    { key: 'b', label: 'Code', format: 'CODE' as const },
    { key: 'c', label: 'Count', format: 'COUNT' as const },
    { key: 'd', label: 'Days', format: 'DAYS' as const },
    { key: 'e', label: 'Percent', format: 'PERCENT' as const },
    { key: 'f', label: 'Margin', format: 'BASIS_POINTS' as const },
    { key: 'g', label: 'Money', format: 'MONEY' as const },
  ];
  const row = (i: number) => [
    `Deepa ${i} <&> "quoted" \u0001`,
    `CODE-${i}`,
    i,
    i * 2,
    12.345,
    1250,
    3_500_000,
  ];

  it('writes a PDF of every format, empty, one page and many pages', () => {
    const empty = reportPdf({
      title: 'Empty',
      detail: 'none',
      columns,
      rows: [],
    });
    expect(empty.subarray(0, 5).toString()).toBe('%PDF-');
    const withNulls = reportPdf({
      title: 'Nulls',
      detail: 'x',
      columns,
      rows: [[null, null, null, null, null, null, null], row(1)],
    });
    expect(withNulls.toString('latin1')).toContain('INR');
    const many = reportPdf({
      title: 'Many',
      detail: 'x',
      columns,
      rows: Array.from({ length: 120 }, (_, i) => row(i)),
    });
    expect(many.toString('latin1')).toContain('Page 1 of');
    expect(many.length).toBeGreaterThan(withNulls.length);
  });

  it('writes a workbook and keeps sheet names within what Excel accepts', () => {
    const book = reportXlsx('Deepa report', columns, [
      row(1),
      [null, 'x', null, null, null, null, null],
    ]);
    expect(book.subarray(0, 2).toString()).toBe('PK');
    expect(book.length).toBeGreaterThan(500);
    expect(sheetName('a/b\\c?d*e[f]g:h')).toBe('a b c d e f g h');
    expect(sheetName('x'.repeat(50))).toHaveLength(31);
    expect(sheetName('')).toBe('Report');
  });
});

describe('Reports: branches (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let loneRecruiter: TestUser;
  let accounts: TestUser;

  const get = async (user: TestUser, path: string) =>
    request(app.getHttpServer())
      .get(`/api/v1${path}`)
      .set('Cookie', await sessionFor(user));

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    const agency = await prisma.agency.create({
      data: { name: 'Deepa Reports Staffing' },
      select: { id: true },
    });
    agencyId = agency.id;
    const mk = (role: Role, to: string | null) =>
      createDeepa(role, to, { agencyId });
    boss = await mk('BOSS', null);
    manager = await mk('MANAGER', boss.id);
    tl = await mk('TL', manager.id);
    recruiter = await mk('RECRUITER', tl.id);
    loneRecruiter = await mk('RECRUITER', null);
    accounts = await mk('ACCOUNTS', manager.id);
  });

  afterAll(async () => {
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

  it('opens every report for the roles that may, with a search, a status and a download, and says no to the rest', async () => {
    for (const kind of REPORT_KINDS) {
      const base = `/reports/${kind}`;
      const search = await get(
        boss,
        `${base}?q=Deepa&from=2026-01-01&to=2026-01-31`,
      );
      expect(search.status, `${kind}: ${JSON.stringify(search.body)}`).toBe(
        200,
      );
      expect(search.body).toMatchObject({ kind, page: 1 });
      const csv = await get(boss, `${base}/export?q=Deepa`);
      expect(csv.status, kind).toBe(200);
      expect(csv.headers['content-type']).toContain('text/csv');
      const filter = REPORT_STATUS_FILTER[kind];
      if (filter) {
        for (const value of filter.values) {
          const res = await get(boss, `${base}?status=${value}&q=Deepa`);
          expect(res.status, `${kind} ${value}`).toBe(200);
        }
        const bad = await get(boss, `${base}?status=NOPE`);
        expect(bad.status, kind).toBe(400);
      }
      for (const role of ROLES) {
        if (REPORT_ROLES[kind].includes(role)) continue;
        const who = {
          BOSS: boss,
          MANAGER: manager,
          TL: tl,
          RECRUITER: recruiter,
          ACCOUNTS: accounts,
        }[role];
        expect((await get(who, base)).status, `${kind} ${role}`).toBe(403);
      }
    }
    const centre = await get(
      boss,
      '/reports/CLIENT_BILLING?costCentre=CC-1&q=Deepa',
    );
    expect(centre.status).toBe(200);
    expect((await get(boss, '/reports/NOPE')).status).toBe(404);
    expect((await get(boss, '/reports/CLIENT?from=2026-02-30')).status).toBe(
      400,
    );
    expect((await get(boss, '/reports/CLIENT?pageSize=0')).status).toBe(400);
    expect(
      (await request(app.getHttpServer()).get('/api/v1/reports/CLIENT')).status,
    ).toBe(401);
  });

  it('compares recruiters, reads workload and dropouts, with a recruiter who has no team lead', async () => {
    const people = await get(boss, '/reports/compare/people?pageSize=50');
    expect(people.status).toBe(200);
    const lone = people.body.items.find(
      (p: { id: string }) => p.id === loneRecruiter.id,
    );
    expect(lone.teamLead).toBeNull();
    const withLead = people.body.items.find(
      (p: { id: string }) => p.id === recruiter.id,
    );
    expect(withLead.teamLead).toBe('Deepa');

    const compare = await get(
      boss,
      `/reports/compare?userIds=${recruiter.id}&userIds=${loneRecruiter.id}&month=2026-05`,
    );
    expect(compare.status, JSON.stringify(compare.body)).toBe(200);
    const one = await get(boss, `/reports/compare?userIds=${recruiter.id}`);
    expect(one.status).toBe(400);
    const missing = await get(
      boss,
      `/reports/compare?userIds=${recruiter.id}&userIds=00000000-0000-4000-8000-000000000000`,
    );
    expect(missing.status).toBe(404);

    const workload = await get(boss, '/reports/workload?pageSize=50');
    expect(workload.status).toBe(200);
    const row = workload.body.items.find(
      (p: { id: string }) => p.id === loneRecruiter.id,
    );
    expect(row).toMatchObject({
      teamLead: null,
      openJobs: 0,
      activeCandidates: 0,
      loadPercent: 0,
    });

    const dropouts = await get(
      boss,
      '/reports/dropouts?from=2026-01-01&to=2026-12-31',
    );
    expect(dropouts.status).toBe(200);
    expect((await get(boss, '/reports/dropouts?from=nope')).status).toBe(400);
    expect((await get(recruiter, '/reports/dropouts')).status).toBe(403);
  });

  it('runs the custom report builder on every dataset with a search, a filter and both downloads', async () => {
    for (const dataset of BUILDER_DATASETS as readonly BuilderDataset[]) {
      const keys = builderColumnsFor('BOSS', dataset)
        .filter((c) => c.preset)
        .map((c) => `columns=${c.key}`)
        .join('&');
      const base = `/report-builder/${dataset}?${keys}`;
      const plain = await get(boss, base);
      expect(plain.status, `${dataset}: ${JSON.stringify(plain.body)}`).toBe(
        200,
      );
      const searched = await get(
        boss,
        `${base}&q=Deepa&from=2026-01-01&to=2026-12-31`,
      );
      expect(searched.status, dataset).toBe(200);
      for (const format of ['XLSX', 'PDF']) {
        const cookie = await sessionFor(boss);
        const file = await request(app.getHttpServer())
          .get(
            `/api/v1/report-builder/${dataset}/export?${keys}&q=Deepa&format=${format}`,
          )
          .set('Cookie', cookie)
          .buffer(true)
          .parse((res, cb) => {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer) => chunks.push(c));
            res.on('end', () => cb(null, Buffer.concat(chunks)));
          });
        expect(file.status, `${dataset} ${format}`).toBe(200);
      }
      expect((await get(boss, `${base}&filter=NOPE`)).status, dataset).toBe(
        400,
      );
      expect(
        (await get(boss, `/report-builder/${dataset}?columns=nope`)).status,
      ).toBe(400);
      expect((await get(boss, `/report-builder/${dataset}`)).status).toBe(400);
      expect((await get(recruiter, base)).status).toBe(403);
    }
    const stage = await get(
      boss,
      '/report-builder/SUBMISSIONS?columns=candidate&filter=JOINED&q=Deepa',
    );
    expect([200, 400]).toContain(stage.status);
    const filtered = await get(
      boss,
      `/report-builder/SUBMISSIONS/export?${builderColumnsFor(
        'BOSS',
        'SUBMISSIONS',
      )
        .filter((c) => c.preset)
        .map((c) => `columns=${c.key}`)
        .join('&')}&filter=JOINED&q=Deepa&format=PDF`,
    );
    expect(filtered.status).toBe(200);
    const noFilter = await get(
      boss,
      `/report-builder/CANDIDATES?columns=${builderColumnsFor('BOSS', 'CANDIDATES')[0].key}&filter=ANY`,
    );
    expect(noFilter.status).toBe(400);
    expect(noFilter.body.message).toBe('This dataset has no filter.');
    expect((await get(boss, '/report-builder/NOPE?columns=a')).status).toBe(
      404,
    );
    expect(
      (
        await get(
          boss,
          '/report-builder/CANDIDATES/export?columns=a&format=DOC',
        )
      ).status,
    ).toBe(400);
  });

  it('refuses a builder column the role may not read, and offers the Manager fewer columns', async () => {
    const hidden = (
      ['CANDIDATES', 'SUBMISSIONS', 'JOININGS', 'INVOICES'] as const
    ).flatMap((dataset) =>
      builderColumnsFor('BOSS', dataset)
        .filter(
          (c) =>
            !builderColumnsFor('MANAGER', dataset).some((m) => m.key === c.key),
        )
        .map((c) => ({ dataset, key: c.key })),
    );
    for (const { dataset, key } of hidden.slice(0, 3)) {
      const res = await get(
        manager,
        `/report-builder/${dataset}?columns=${key}`,
      );
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        'You cannot use one of the columns you chose.',
      );
    }
  });
});
