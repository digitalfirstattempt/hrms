import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { INestApplication } from '@nestjs/common';
import { BUILDER_DATASETS, BUILDER_EXPORT_MAX_ROWS, ROLES } from '@fa/shared';
import type { BuilderDataset, Role } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import type { BuilderResponse } from './../src/reports/dto/builder.response.js';
import { invoiceNumbering } from './invoice-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

/** Reads every entry of a zip through its central directory: name to inflated text. */
function unzip(zip: Buffer): Record<string, string> {
  const endAt = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = zip.readUInt16LE(endAt + 10);
  let at = zip.readUInt32LE(endAt + 16);
  const out: Record<string, string> = {};
  for (let i = 0; i < count; i++) {
    const csize = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    const start = local + 30 + zip.readUInt16LE(local + 26);
    out[name] = inflateRawSync(zip.subarray(start, start + csize)).toString(
      'utf8',
    );
    at += 46 + nameLength;
  }
  return out;
}

/** Binary body of a download. */
const binary = (res: request.Response) => res.body as Buffer;

/**
 * Custom report builder (T-797, F-073). Every person, client, job and candidate carries this run's
 * id in its name and every request searches for it (`q`), so the numbers are exact in the shared
 * database. Acceptance: a Manager's export holds only their own clients; a column the role may not
 * see is not offered and is rejected if sent; the file's row count equals the preview total.
 */
describe('Report builder (e2e, T-797)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const candidateIds: string[] = [];
  const requirementIds: string[] = [];
  const clientIds: string[] = [];

  const now = new Date();
  const today = indiaDay(now);
  const longAgo = new Date(now.getTime() - 60 * 86_400_000);
  const longAgoDay = indiaDay(longAgo);
  const MINE_FEE = 5_000_000;
  const THEIRS_FEE = 7_000_000;

  const person = (
    role: Role,
    label: string,
    reportsToId: string | null = null,
  ) => createDeepa(role, reportsToId, { name: `Deepa ${run} ${label}` });

  type Params = Record<string, string | number | string[]>;

  async function get(user: TestUser, path: string, extra: Params = {}) {
    return request(app.getHttpServer())
      .get(`/api/v1/report-builder${path}`)
      .query({ q: run, ...extra })
      .set('Cookie', await sessionFor(user))
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const bytes = Buffer.concat(chunks);
          const type = String(res.headers['content-type'] ?? '');
          callback(
            null,
            type.includes('json') ? JSON.parse(bytes.toString('utf8')) : bytes,
          );
        });
      });
  }

  async function preview(
    user: TestUser,
    dataset: BuilderDataset,
    columns: string[],
    extra: Params = {},
  ): Promise<BuilderResponse> {
    const res = await get(user, `/${dataset}`, { columns, ...extra });
    expect(res.status).toBe(200);
    return res.body as BuilderResponse;
  }

  const download = (
    user: TestUser,
    dataset: BuilderDataset,
    format: 'XLSX' | 'PDF',
    columns: string[],
    extra: Params = {},
  ) => get(user, `/${dataset}/export`, { columns, format, ...extra });

  /** Number of data rows in an Excel download: every `<row>` but the header. */
  const xlsxRows = (res: request.Response) =>
    (unzip(binary(res))['xl/worksheets/sheet1.xml'].match(/<row /g) ?? [])
      .length - 1;

  const phone = () =>
    `9${Math.floor(Math.random() * 1e9)
      .toString()
      .padStart(9, '0')}`;

  type Fixture = Awaited<ReturnType<typeof fixture>>;
  let fx: Fixture;

  async function candidate(owner: TestUser, label: string) {
    const row = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} ${label}`,
        phone: phone(),
        ownerId: owner.id,
        currentLocation: 'Pune',
      },
      select: { id: true },
    });
    candidateIds.push(row.id);
    return row.id;
  }

  async function submission(
    owner: TestUser,
    requirementId: string,
    label: string,
    options: {
      stage?: 'INTERESTED' | 'SELECTED' | 'JOINED';
      createdAt?: Date;
      joiningDate?: string;
    } = {},
  ) {
    const candidateId = await candidate(owner, label);
    const row = await prisma.submission.create({
      data: {
        candidateId,
        requirementId,
        ownerId: owner.id,
        stage: options.stage ?? 'INTERESTED',
        createdAt: options.createdAt ?? now,
        ...(options.joiningDate && {
          joining: {
            create: {
              joiningDate: toDbDate(options.joiningDate),
              createdById: owner.id,
            },
          },
        }),
      },
      select: { id: true },
    });
    return row.id;
  }

  async function invoice(
    client: { id: string; name: string },
    createdById: string,
    options: { total: number; settled?: number; date?: string; due?: string },
  ) {
    const date = options.date ?? today;
    const half = Math.round((options.total * 18) / 118 / 2);
    await prisma.invoice.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        ...invoiceNumbering(date),
        clientId: client.id,
        clientName: client.name,
        clientGstin: '27BBBBB1111B1Z5',
        companyGstin: '27AAPFU0939F1ZV',
        interState: false,
        invoiceDate: toDbDate(date),
        dueDate: toDbDate(options.due ?? addDays(today, 30)),
        subtotalPaise: options.total - 2 * half,
        gstRatePercent: 18,
        cgstPaise: half,
        sgstPaise: half,
        igstPaise: 0,
        totalPaise: options.total,
        settledPaise: options.settled ?? 0,
        createdById,
      },
    });
  }

  /**
   * Owner, a Manager with client Mine, another Manager with client Theirs, a TL, a Recruiter who owns
   * every record, and Accounts. Mine: a Joined candidate (joining today), an Interested one and one
   * put forward 60 days ago. Theirs: one Joined candidate. Plus a candidate with no submission, who
   * only the Owner can see. Invoices: two for Mine (one part paid, one overdue), one for Theirs.
   */
  async function fixture() {
    const boss = await person('BOSS', 'boss');
    const manager = await person('MANAGER', 'manager', boss.id);
    const otherManager = await person('MANAGER', 'other manager', boss.id);
    const accounts = await person('ACCOUNTS', 'accounts', manager.id);
    const tl = await person('TL', 'tl', manager.id);
    const recruiter = await person('RECRUITER', 'recruiter', tl.id);

    const clientOf = async (label: string, managerId: string) => {
      const row = await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa ${run} ${label}`,
          managerId,
          createdById: boss.id,
        },
        select: { id: true, name: true },
      });
      clientIds.push(row.id);
      return row;
    };
    const mine = await clientOf('Mine', manager.id);
    const theirs = await clientOf('Theirs', otherManager.id);

    const job = async (clientId: string, title: string, feePaise: number) => {
      const row = await prisma.requirement.create({
        data: {
          clientId,
          title: `Deepa ${run} ${title}`,
          openings: 2,
          feePaise,
          createdById: manager.id,
        },
        select: { id: true },
      });
      requirementIds.push(row.id);
      return row.id;
    };
    const mineJob = await job(mine.id, 'Telecaller', MINE_FEE);
    const theirsJob = await job(theirs.id, 'Weaver', THEIRS_FEE);

    await submission(recruiter, mineJob, 'mine joined', {
      stage: 'JOINED',
      joiningDate: today,
    });
    await submission(recruiter, mineJob, 'mine interested');
    await submission(recruiter, mineJob, 'mine old', {
      stage: 'SELECTED',
      createdAt: longAgo,
    });
    await submission(recruiter, theirsJob, 'theirs joined', {
      stage: 'JOINED',
      joiningDate: today,
    });
    await candidate(recruiter, 'loose');

    await invoice(mine, accounts.id, {
      total: 1_180_000,
      settled: 500_000,
    });
    await invoice(mine, accounts.id, {
      total: 590_050,
      date: addDays(today, -10),
      due: addDays(today, -3),
    });
    await invoice(theirs, accounts.id, { total: 236_000 });

    return { boss, manager, otherManager, accounts, tl, recruiter };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    fx = await fixture();
  });

  afterAll(async () => {
    const own = { submission: { candidateId: { in: candidateIds } } };
    await prisma.joining.deleteMany({ where: own });
    await prisma.submissionStageChange.deleteMany({ where: own });
    await prisma.submission.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.invoice.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.requirement.deleteMany({
      where: { id: { in: requirementIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('access', () => {
    it('needs a session', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/report-builder/CANDIDATES?columns=name')
        .expect(401);
    });

    it.each(['TL', 'RECRUITER', 'ACCOUNTS'] as const)(
      'refuses %s with 403 on the preview and the download',
      async (role) => {
        const user = {
          TL: fx.tl,
          RECRUITER: fx.recruiter,
          ACCOUNTS: fx.accounts,
        }[role];
        const res = await get(user, '/CANDIDATES', { columns: ['name'] });
        expect(res.status).toBe(403);
        const file = await download(user, 'CANDIDATES', 'XLSX', ['name']);
        expect(file.status).toBe(403);
      },
    );

    it('answers 404 for a dataset that does not exist', async () => {
      const res = await get(fx.boss, '/PAYSLIPS', { columns: ['name'] });
      expect(res.status).toBe(404);
    });
  });

  describe('columns', () => {
    it('shows the chosen columns in the order asked', async () => {
      const body = await preview(fx.boss, 'SUBMISSIONS', [
        'stage',
        'client',
        'candidate',
      ]);
      expect(body.columns.map((c) => c.key)).toEqual([
        'stage',
        'client',
        'candidate',
      ]);
      expect(body.columns.map((c) => c.label)).toEqual([
        'Stage',
        'Client',
        'Candidate',
      ]);
      expect(body.items[0].cells).toHaveLength(3);
    });

    it('rejects a column that is not in the dataset, one that does not exist, none, and a repeat', async () => {
      for (const columns of [
        ['name', 'outstanding'],
        ['phone'],
        ['email', 'name'],
        ['currentCtcPaise'],
        [],
        ['name', 'name'],
      ]) {
        const res = await get(fx.boss, '/CANDIDATES', { columns });
        expect(res.status, JSON.stringify(columns)).toBe(400);
        const file = await download(fx.manager, 'CANDIDATES', 'XLSX', columns);
        expect(file.status, JSON.stringify(columns)).toBe(400);
      }
    });

    it('never offers candidate phone, email or pay', async () => {
      for (const key of [
        'phone',
        'email',
        'currentCtcPaise',
        'expectedCtcPaise',
      ]) {
        const res = await get(fx.boss, '/CANDIDATES', { columns: [key] });
        expect(res.status).toBe(400);
      }
    });

    it('gives the Manager the job fee, which the Manager may read', async () => {
      const body = await preview(fx.manager, 'SUBMISSIONS', ['job', 'jobFee']);
      expect(body.items.map((r) => r.cells[1])).toEqual(
        expect.arrayContaining([MINE_FEE]),
      );
      expect(body.items.every((r) => r.cells[1] === MINE_FEE)).toBe(true);
    });
  });

  describe('data scope', () => {
    it('Owner sees every row, a Manager only their own clients', async () => {
      const cases: [BuilderDataset, string[], number, number, Params?][] = [
        ['SUBMISSIONS', ['candidate', 'client'], 4, 3, { from: longAgoDay }],
        ['JOININGS', ['candidate', 'client'], 2, 1],
        ['INVOICES', ['number', 'client'], 3, 2, { from: addDays(today, -10) }],
        // The Owner also sees the candidate with no submission.
        ['CANDIDATES', ['name'], 5, 3, { from: longAgoDay }],
      ];
      for (const [dataset, columns, boss, manager, extra] of cases) {
        const all = await preview(fx.boss, dataset, columns, extra ?? {});
        expect(all.total, `${dataset} Owner`).toBe(boss);
        const own = await preview(fx.manager, dataset, columns, extra ?? {});
        expect(own.total, `${dataset} Manager`).toBe(manager);
      }
      const other = await preview(fx.otherManager, 'SUBMISSIONS', ['client']);
      expect(other.items.map((r) => r.cells[0])).toEqual([
        `Deepa ${run} Theirs`,
      ]);
      const mine = await preview(fx.manager, 'SUBMISSIONS', ['client'], {
        from: longAgoDay,
      });
      expect(new Set(mine.items.map((r) => r.cells[0]))).toEqual(
        new Set([`Deepa ${run} Mine`]),
      );
    });

    it("a Manager's download holds only their own clients, and as many rows as the preview total", async () => {
      for (const dataset of ['SUBMISSIONS', 'JOININGS', 'INVOICES'] as const) {
        const columns = ['client'];
        const total = (
          await preview(fx.manager, dataset, columns, { from: longAgoDay })
        ).total;
        const xlsx = await download(fx.manager, dataset, 'XLSX', columns, {
          from: longAgoDay,
        });
        expect(xlsx.status).toBe(200);
        expect(xlsxRows(xlsx), dataset).toBe(total);
        const sheet = unzip(binary(xlsx))['xl/worksheets/sheet1.xml'];
        expect(sheet).toContain(`Deepa ${run} Mine`);
        expect(sheet).not.toContain(`Deepa ${run} Theirs`);
      }
    });
  });

  describe('filters', () => {
    it('defaults the window to this month so far and moves with from and to', async () => {
      const month = await preview(fx.boss, 'SUBMISSIONS', ['candidate']);
      expect(month.to).toBe(today);
      expect(month.total).toBe(3);
      const wide = await preview(fx.boss, 'SUBMISSIONS', ['candidate'], {
        from: longAgoDay,
      });
      expect(wide.total).toBe(4);
      const old = await preview(fx.boss, 'SUBMISSIONS', ['candidate'], {
        from: longAgoDay,
        to: longAgoDay,
      });
      expect(old.total).toBe(1);
      const bad = await get(fx.boss, '/SUBMISSIONS', {
        columns: ['candidate'],
        from: today,
        to: longAgoDay,
      });
      expect(bad.status).toBe(400);
    });

    it('filters submissions by stage and invoices by standing, and refuses a value not in the list', async () => {
      const joined = await preview(fx.boss, 'SUBMISSIONS', ['stage'], {
        filter: 'JOINED',
      });
      expect(joined.total).toBe(2);
      expect(joined.items.every((r) => r.cells[0] === 'Joined')).toBe(true);
      const overdue = await preview(fx.boss, 'INVOICES', ['standing'], {
        filter: 'OVERDUE',
        from: addDays(today, -10),
      });
      expect(overdue.total).toBe(1);
      expect(overdue.items[0].cells[0]).toBe('Overdue');
      const partPaid = await preview(fx.boss, 'INVOICES', ['standing'], {
        filter: 'PART_PAID',
        from: addDays(today, -10),
      });
      expect(partPaid.total).toBe(1);
      for (const [dataset, filter] of [
        ['SUBMISSIONS', 'DELETED'],
        ['INVOICES', 'JOINED'],
        ['CANDIDATES', 'JOINED'],
        ['JOININGS', 'JOINED'],
      ] as const) {
        const res = await get(fx.boss, `/${dataset}`, {
          columns: ['id'],
          filter,
        });
        expect(res.status, `${dataset} ${filter}`).toBe(400);
      }
    });

    it('searches candidates by name and by code', async () => {
      const byName = await preview(fx.boss, 'CANDIDATES', ['code', 'name'], {
        q: `${run} loose`,
      });
      expect(byName.total).toBe(1);
      const code = String(byName.items[0].cells[0]);
      const byCode = await get(fx.boss, '/CANDIDATES', {
        columns: ['name'],
        q: code,
      });
      expect(byCode.status).toBe(200);
      expect(
        (byCode.body as BuilderResponse).items.map((r) => r.cells[0]),
      ).toContain(`Deepa ${run} loose`);
    });

    it('counts only joinings that count: the candidate is at Joined and the date is in the window', async () => {
      const body = await preview(fx.boss, 'JOININGS', [
        'candidate',
        'joiningDate',
      ]);
      expect(body.total).toBe(2);
      expect(body.items.every((r) => r.cells[1] === today)).toBe(true);
    });
  });

  describe('paging and files', () => {
    it('pages the preview on the server', async () => {
      const first = await preview(fx.boss, 'SUBMISSIONS', ['candidate'], {
        pageSize: 2,
        page: 1,
      });
      const second = await preview(fx.boss, 'SUBMISSIONS', ['candidate'], {
        pageSize: 2,
        page: 2,
      });
      expect(first.total).toBe(3);
      expect(first.items).toHaveLength(2);
      expect(second.items).toHaveLength(1);
      expect(
        new Set([...first.items, ...second.items].map((r) => r.id)).size,
      ).toBe(3);
    });

    it('writes an Excel file with the same cells as the preview, money in rupees', async () => {
      const columns = ['number', 'client', 'total', 'outstanding'];
      const body = await preview(fx.boss, 'INVOICES', columns, {
        from: addDays(today, -10),
      });
      expect(body.total).toBe(3);
      const res = await download(fx.boss, 'INVOICES', 'XLSX', columns, {
        from: addDays(today, -10),
      });
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('spreadsheetml.sheet');
      expect(res.headers['content-disposition']).toContain(
        `invoices-${addDays(today, -10)}-to-${today}.xlsx`,
      );
      const sheet = unzip(binary(res))['xl/worksheets/sheet1.xml'];
      expect(xlsxRows(res)).toBe(body.total);
      for (const row of body.items) {
        expect(sheet).toContain(String(row.cells[0]));
      }
      // 590,050 paise is 5900.50 rupees, written as text-exact decimal.
      expect(sheet).toContain('<v>5900.50</v>');
      expect(sheet).toContain('<v>11800.00</v>');
      // Outstanding of the part paid one: 1,180,000 - 500,000 = 6800.00.
      expect(sheet).toContain('<v>6800.00</v>');
    });

    it('writes a PDF, and refuses one with more columns than a page holds', async () => {
      const res = await download(fx.boss, 'SUBMISSIONS', 'PDF', [
        'candidate',
        'client',
        'stage',
      ]);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('application/pdf');
      expect(res.headers['content-disposition']).toContain('.pdf');
      const bytes = binary(res);
      expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
      const text = bytes.toString('latin1');
      expect(text).toContain(`Deepa ${run} mine joined`);
      expect(text).toContain('Page 1 of 1');
      const wide = await download(fx.boss, 'SUBMISSIONS', 'PDF', [
        'candidateCode',
        'candidate',
        'jobCode',
        'job',
        'client',
        'recruiter',
        'stage',
        'submitted',
        'updated',
      ]);
      expect(wide.status).toBe(400);
      const excel = await download(fx.boss, 'SUBMISSIONS', 'XLSX', [
        'candidateCode',
        'candidate',
        'jobCode',
        'job',
        'client',
        'recruiter',
        'stage',
        'submitted',
        'updated',
      ]);
      expect(excel.status).toBe(200);
    });

    it('refuses an unknown format and states the row cap it enforces', async () => {
      const res = await get(fx.boss, '/SUBMISSIONS/export', {
        columns: ['candidate'],
        format: 'CSV',
      });
      expect(res.status).toBe(400);
      expect(BUILDER_EXPORT_MAX_ROWS).toBe(5000);
    });

    it('writes an empty file for no matching rows', async () => {
      const res = await download(
        fx.boss,
        'SUBMISSIONS',
        'XLSX',
        ['candidate'],
        { q: `${run}-nothing` },
      );
      expect(res.status).toBe(200);
      expect(xlsxRows(res)).toBe(0);
    });
  });

  it('covers every dataset in the shared list', async () => {
    for (const dataset of BUILDER_DATASETS) {
      const first = await get(fx.boss, `/${dataset}`, {
        columns: [
          {
            CANDIDATES: 'name',
            REQUIREMENTS: 'title',
            SUBMISSIONS: 'candidate',
            JOININGS: 'candidate',
            INVOICES: 'number',
            CLIENTS: 'name',
            VENDORS: 'name',
          }[dataset],
        ],
      });
      expect(first.status, dataset).toBe(200);
    }
  });
});
