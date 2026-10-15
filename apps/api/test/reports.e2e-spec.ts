import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { REPORT_KINDS, ROLES, type ReportKind, type Role } from '@fa/shared';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { hashPassword } from './../src/auth/password.js';
import {
  addDays,
  indiaDay,
  monthStartOf,
  toDbDate,
} from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import type { ReportResponse } from './../src/reports/dto/report.response.js';

const PASSWORD = 'correct-horse-battery';

type TestUser = { id: string; email: string; role: Role };

/**
 * Standard reports and their CSV export (T-602, D-046). Every person, client, job and vendor
 * carries this run's id in its name, and every request searches for it (`q`), so the Owner's
 * reports hold only this spec's rows and the numbers are exact. The acceptance check: the CSV
 * of each report equals the report on screen, cell for cell, for every role that may open it.
 */
describe('Reports (e2e, T-602)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const userIds: string[] = [];
  const candidateIds: string[] = [];
  const requirementIds: string[] = [];
  const clientIds: string[] = [];
  const vendorIds: string[] = [];
  const cookies = new Map<string, string>();

  const now = new Date();
  const today = indiaDay(now);
  const monthStart = monthStartOf(today);
  const longAgo = new Date(now.getTime() - 40 * 86_400_000);

  async function createDeepa(
    role: Role,
    label: string,
    reportsToId: string | null = null,
  ): Promise<TestUser> {
    const user = await prisma.user.create({
      data: {
        name: `Deepa ${run} ${label}`,
        email: `deepa+${randomUUID()}@example.test`,
        passwordHash: await hashPassword(PASSWORD),
        role,
        reportsToId,
      },
      select: { id: true, email: true, role: true },
    });
    userIds.push(user.id);
    return user;
  }

  async function cookieFor(user: TestUser) {
    const known = cookies.get(user.id);
    if (known) return known;
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email: user.email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    const cookie = header
      .find((c) => c.startsWith('fa_session='))!
      .split(';')[0];
    cookies.set(user.id, cookie);
    return cookie;
  }

  const query = (extra: Record<string, string | number> = {}) => ({
    q: run,
    ...extra,
  });

  async function report(
    user: TestUser,
    kind: ReportKind,
    extra: Record<string, string | number> = {},
  ): Promise<ReportResponse> {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/reports/${kind}`)
      .query(query(extra))
      .set('Cookie', await cookieFor(user))
      .expect(200);
    return res.body as ReportResponse;
  }

  async function exportCsv(
    user: TestUser,
    kind: ReportKind,
    extra: Record<string, string | number> = {},
  ) {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/reports/${kind}/export`)
      .query(query(extra))
      .set('Cookie', await cookieFor(user));
    return res;
  }

  /** The export, which must be a 200. */
  async function exportOk(user: TestUser, kind: ReportKind) {
    const res = await exportCsv(user, kind);
    expect(res.status).toBe(200);
    return res;
  }

  /** The rows of one report by their first cell (the name), as `{ column key: cell }`. */
  const byName = (body: ReportResponse) =>
    Object.fromEntries(
      body.items.map((row) => [
        row.cells[0],
        Object.fromEntries(body.columns.map((c, i) => [c.key, row.cells[i]])),
      ]),
    );
  const totalsOf = (body: ReportResponse) =>
    Object.fromEntries(body.columns.map((c, i) => [c.key, body.totals[i]]));

  async function submit(
    owner: TestUser,
    requirementId: string,
    options: {
      stage?: 'INTERESTED' | 'SELECTED' | 'JOINED' | 'SCREENING';
      selected?: boolean;
      vendorId?: string;
      createdAt?: Date;
    } = {},
  ) {
    const candidate = await prisma.candidate.create({
      data: {
        name: `Deepa ${run} candidate`,
        phone: `9${Math.floor(Math.random() * 1e9)
          .toString()
          .padStart(9, '0')}`,
        ownerId: options.vendorId ? fx.manager.id : owner.id,
        ...(options.vendorId && {
          vendorId: options.vendorId,
          vendorConsentAt: now,
        }),
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    return prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId,
        ownerId: owner.id,
        stage: options.stage ?? 'INTERESTED',
        createdAt: options.createdAt ?? now,
        ...(options.selected && {
          stageChanges: {
            create: { toStage: 'SELECTED', changedById: fx.manager.id },
          },
        }),
      },
      select: { id: true },
    });
  }

  type Fixture = Awaited<ReturnType<typeof fixture>>;
  let fx: Fixture;

  /**
   * Owner → Manager → TL → Recruiter and TL2 → Recruiter2, plus Accounts, and a second Manager
   * with a client of their own. Manager's client has an open job (3 openings) and a closed one;
   * the second Manager's client has an open job (5 openings). One vendor, owned by the Manager.
   */
  async function fixture() {
    const boss = await createDeepa('BOSS', 'boss');
    const manager = await createDeepa('MANAGER', 'manager', boss.id);
    const otherManager = await createDeepa('MANAGER', 'other manager', boss.id);
    const tl = await createDeepa('TL', 'tl', manager.id);
    const recruiter = await createDeepa('RECRUITER', 'recruiter', tl.id);
    const otherTl = await createDeepa('TL', 'other tl', manager.id);
    const otherRecruiter = await createDeepa(
      'RECRUITER',
      'other recruiter',
      otherTl.id,
    );
    const accounts = await createDeepa('ACCOUNTS', 'accounts', manager.id);

    const client = async (label: string, managerId: string) => {
      const row = await prisma.client.create({
        data: {
          name: `Deepa ${run} ${label}`,
          managerId,
          createdById: boss.id,
        },
        select: { id: true },
      });
      clientIds.push(row.id);
      return row.id;
    };
    const mine = await client('Textiles', manager.id);
    const theirs = await client('Mills', otherManager.id);

    const job = async (
      clientId: string,
      title: string,
      openings: number,
      status: 'OPEN' | 'CLOSED',
      assignee: TestUser,
    ) => {
      const row = await prisma.requirement.create({
        data: {
          clientId,
          title: `Deepa ${run} ${title}`,
          openings,
          status,
          createdById: manager.id,
          assignments: {
            create: { userId: assignee.id, assignedById: manager.id },
          },
        },
        select: { id: true },
      });
      requirementIds.push(row.id);
      return row.id;
    };
    const open = await job(mine, 'Telecaller', 3, 'OPEN', recruiter);
    const closed = await job(mine, 'Cashier', 2, 'CLOSED', recruiter);
    const elsewhere = await job(theirs, 'Weaver', 5, 'OPEN', recruiter);

    const vendor = await prisma.vendor.create({
      data: {
        name: `Deepa ${run} Staffing`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: '9876543210',
        ownerId: manager.id,
        createdById: manager.id,
      },
      select: { id: true },
    });
    vendorIds.push(vendor.id);

    return {
      boss,
      manager,
      otherManager,
      tl,
      recruiter,
      otherTl,
      otherRecruiter,
      accounts,
      jobs: { open, closed, elsewhere },
      vendorId: vendor.id,
    };
  }

  /** The recruiter's rows, the other team's one row, and the old one that only a wide window sees. */
  async function rows() {
    const { recruiter, otherRecruiter, jobs, vendorId, manager } = fx;
    // The vendor's candidate: put forward, moved to Selected, scheduled and joining today.
    const selected = await submit(recruiter, jobs.open, {
      stage: 'SELECTED',
      selected: true,
      vendorId,
    });
    await submit(recruiter, jobs.open);
    await submit(recruiter, jobs.closed, { stage: 'JOINED' });
    await submit(recruiter, jobs.elsewhere);
    await submit(otherRecruiter, jobs.open, { stage: 'SCREENING' });
    await submit(recruiter, jobs.open, { createdAt: longAgo });

    await prisma.interview.create({
      data: {
        submissionId: selected.id,
        scheduledAt: now,
        createdById: manager.id,
      },
    });
    await prisma.interview.create({
      data: {
        submissionId: selected.id,
        round: 2,
        scheduledAt: now,
        status: 'CANCELLED',
        createdById: manager.id,
      },
    });
    await prisma.joining.create({
      data: {
        submissionId: selected.id,
        joiningDate: toDbDate(today),
        createdById: manager.id,
      },
    });
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);
    fx = await fixture();
    await rows();
  });

  afterAll(async () => {
    const own = { submission: { candidateId: { in: candidateIds } } };
    await prisma.interview.deleteMany({ where: own });
    await prisma.joining.deleteMany({ where: own });
    await prisma.submissionStageChange.deleteMany({ where: own });
    await prisma.submission.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.requirementAssignment.deleteMany({
      where: { requirementId: { in: requirementIds } },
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

  it('needs a session', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/reports/RECRUITER')
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/reports/RECRUITER/export')
      .expect(401);
  });

  it('defaults to this India month so far and stamps the window', async () => {
    const body = await report(fx.manager, 'RECRUITER');
    expect(body.from).toBe(monthStart);
    expect(body.to).toBe(today);
    expect(body.title).toBe('Recruiter performance');
    expect(body.columns.map((c) => c.label)).toEqual([
      'Recruiter',
      'Team lead',
      'Submissions',
      'Interviews',
      'Selections',
      'Joinings',
      'Success %',
    ]);
  });

  describe('Recruiter performance', () => {
    it('Manager: counts only the clients they manage', async () => {
      const body = await report(fx.manager, 'RECRUITER');
      const rowsByName = byName(body);
      expect(body.total).toBe(2);
      // The recruiter's four this-month submissions, minus the one to the other Manager's client.
      expect(rowsByName[`Deepa ${run} recruiter`]).toMatchObject({
        teamLead: `Deepa ${run} tl`,
        submissions: 3,
        interviews: 1, // the cancelled round is left out
        selections: 1,
        joinings: 1,
        success: 33.3,
      });
      expect(rowsByName[`Deepa ${run} other recruiter`]).toMatchObject({
        submissions: 1,
        interviews: 0,
        selections: 0,
        joinings: 0,
        success: 0,
      });
      expect(totalsOf(body)).toMatchObject({
        recruiter: 'Total',
        submissions: 4,
        interviews: 1,
        selections: 1,
        joinings: 1,
        success: 25,
      });
    });

    it('Owner: sees every client, so the recruiter has one more submission', async () => {
      const body = await report(fx.boss, 'RECRUITER');
      expect(byName(body)[`Deepa ${run} recruiter`]).toMatchObject({
        submissions: 4,
        success: 25,
      });
      expect(totalsOf(body)).toMatchObject({ submissions: 5 });
    });

    it('TL: only their team, by submission owner', async () => {
      const body = await report(fx.tl, 'RECRUITER');
      expect(body.items.map((r) => r.cells[0])).toEqual([
        `Deepa ${run} recruiter`,
      ]);
      expect(totalsOf(body)).toMatchObject({ submissions: 4, joinings: 1 });
    });

    it('a wider window includes older submissions; a narrower one excludes today', async () => {
      const wide = await report(fx.manager, 'RECRUITER', {
        from: addDays(today, -60),
      });
      expect(byName(wide)[`Deepa ${run} recruiter`]).toMatchObject({
        submissions: 4,
        success: 25,
      });
      const past = await report(fx.manager, 'RECRUITER', {
        from: addDays(today, -60),
        to: addDays(today, -30),
      });
      expect(byName(past)[`Deepa ${run} recruiter`]).toMatchObject({
        submissions: 1,
        joinings: 0,
      });
      const yesterday = await report(fx.manager, 'RECRUITER', {
        from: addDays(today, -1),
        to: addDays(today, -1),
      });
      expect(totalsOf(yesterday)).toMatchObject({
        submissions: 0,
        success: null,
      });
    });
  });

  describe('Team performance', () => {
    it('Manager: each team lead with their reports', async () => {
      const body = await report(fx.manager, 'TEAM');
      expect(byName(body)).toMatchObject({
        [`Deepa ${run} tl`]: {
          recruiters: 1,
          submissions: 3,
          selections: 1,
          joinings: 1,
          success: 33.3,
        },
        [`Deepa ${run} other tl`]: { recruiters: 1, submissions: 1 },
      });
      expect(totalsOf(body)).toMatchObject({
        recruiters: 2,
        submissions: 4,
        joinings: 1,
      });
    });

    it('TL: only their own team row', async () => {
      const body = await report(fx.tl, 'TEAM');
      expect(body.items.map((r) => r.cells[0])).toEqual([`Deepa ${run} tl`]);
    });
  });

  describe('Client performance', () => {
    it('Manager: their client only, with the open openings', async () => {
      const body = await report(fx.manager, 'CLIENT');
      expect(body.items.map((r) => r.cells[0])).toEqual([
        `Deepa ${run} Textiles`,
      ]);
      expect(byName(body)[`Deepa ${run} Textiles`]).toMatchObject({
        status: 'Active',
        manager: `Deepa ${run} manager`,
        openings: 3, // the closed job's 2 are not counted
        submissions: 4, // 3 by the recruiter, 1 by the other
        selections: 1,
        joinings: 1,
        success: 25,
      });
      expect(
        (byName(body)[`Deepa ${run} Textiles`] as { code: string }).code,
      ).toMatch(/^CLI-\d{4,}$/);
    });

    it('Owner: both clients, and the status filter narrows the list', async () => {
      const body = await report(fx.boss, 'CLIENT');
      expect(body.total).toBe(2);
      expect(totalsOf(body)).toMatchObject({ openings: 8, submissions: 5 });
      const closed = await report(fx.boss, 'CLIENT', { status: 'CLOSED' });
      expect(closed.total).toBe(0);
      expect(closed.totals[0]).toBe('Total');
    });

    it('TL: their Manager’s client is listed, with only the team’s numbers', async () => {
      const body = await report(fx.tl, 'CLIENT');
      expect(byName(body)[`Deepa ${run} Textiles`]).toMatchObject({
        submissions: 3,
      });
    });
  });

  describe('Job performance', () => {
    it('Manager: open and closed jobs of their client, age only for open ones', async () => {
      const body = await report(fx.manager, 'JOB');
      expect(body.total).toBe(2);
      expect(byName(body)[`Deepa ${run} Telecaller`]).toMatchObject({
        client: `Deepa ${run} Textiles`,
        status: 'Open',
        openings: 3,
        age: 0,
        submissions: 3, // recruiter ×2 and the other recruiter ×1 this month
        selections: 1,
        joinings: 1,
      });
      expect(byName(body)[`Deepa ${run} Cashier`]).toMatchObject({
        status: 'Closed',
        age: null,
        submissions: 1,
      });
      expect(totalsOf(body)).toMatchObject({ openings: 5, submissions: 4 });
    });

    it('filters by status, and pages with totals over every row', async () => {
      const closed = await report(fx.manager, 'JOB', { status: 'CLOSED' });
      expect(closed.items.map((r) => r.cells[0])).toEqual([
        `Deepa ${run} Cashier`,
      ]);
      const all = await report(fx.manager, 'JOB');
      const first = await report(fx.manager, 'JOB', { pageSize: 1 });
      expect(first.items).toHaveLength(1);
      expect(first.total).toBe(2);
      expect(first.pageSize).toBe(1);
      expect(first.totals).toEqual(all.totals);
      const second = await report(fx.manager, 'JOB', { pageSize: 1, page: 2 });
      expect([...first.items, ...second.items]).toEqual(all.items);
    });
  });

  describe('Vendor performance', () => {
    it('Manager: the vendor they own, with candidates supplied and joinings', async () => {
      const body = await report(fx.manager, 'VENDOR');
      expect(body.items.map((r) => r.cells[0])).toEqual([
        `Deepa ${run} Staffing`,
      ]);
      expect(byName(body)[`Deepa ${run} Staffing`]).toMatchObject({
        status: 'Active',
        supplied: 1,
        submissions: 1,
        selections: 1,
        joinings: 1,
        success: 100,
      });
      expect(totalsOf(body)).toMatchObject({ supplied: 1, joinings: 1 });
    });

    it('Owner sees it too; a TL, Recruiter and Accounts are refused', async () => {
      expect((await report(fx.boss, 'VENDOR')).total).toBe(1);
      for (const user of [fx.tl, fx.recruiter, fx.accounts]) {
        await request(app.getHttpServer())
          .get('/api/v1/reports/VENDOR')
          .query(query())
          .set('Cookie', await cookieFor(user))
          .expect(403);
      }
    });
  });

  it('refuses Recruiter on every report and Accounts on the recruitment ones (finance reports are in finance-reports.e2e-spec.ts), and unknown kinds are 404', async () => {
    const recruitment = REPORT_KINDS.filter(
      (kind) => kind !== 'CLIENT_BILLING' && kind !== 'EXPENSES',
    );
    for (const user of [fx.recruiter, fx.accounts]) {
      for (const kind of user === fx.recruiter ? REPORT_KINDS : recruitment) {
        await request(app.getHttpServer())
          .get(`/api/v1/reports/${kind}`)
          .set('Cookie', await cookieFor(user))
          .expect(403);
        await exportCsv(user, kind).then((res) => expect(res.status).toBe(403));
      }
    }
    await request(app.getHttpServer())
      .get('/api/v1/reports/PAYROLL')
      .set('Cookie', await cookieFor(fx.boss))
      .expect(404);
  });

  it('validates the filters with a sentence', async () => {
    const get = async (extra: Record<string, string | number>, kind = 'JOB') =>
      request(app.getHttpServer())
        .get(`/api/v1/reports/${kind}`)
        .query(query(extra))
        .set('Cookie', await cookieFor(fx.boss));

    expect((await get({ from: '2026-13-40' })).status).toBe(400);
    expect((await get({ to: 'yesterday' })).status).toBe(400);
    expect((await get({ page: 0 })).status).toBe(400);
    expect((await get({ pageSize: 101 })).status).toBe(400);
    expect((await get({ sort: 'name' })).status).toBe(400);
    const reversed = await get({ from: '2026-10-10', to: '2026-10-01' });
    expect(reversed.status).toBe(400);
    expect(JSON.stringify(reversed.body)).toContain(
      'The from date must be on or before the to date.',
    );
    const status = await get({ status: 'ACTIVE' });
    expect(status.status).toBe(400);
    expect((await get({ status: 'OPEN' }, 'RECRUITER')).status).toBe(400);
  });

  describe('CSV export', () => {
    /** Reads the CSV back: label row, data rows, totals row (the fixture has no commas or quotes). */
    function parse(text: string) {
      const lines = text.replace(/^﻿/, '').trimEnd().split('\r\n');
      return lines.map((line) => line.split(','));
    }
    const asCell = (cell: string | number | null) =>
      cell === null ? '' : String(cell);

    const cases: [Role, ReportKind][] = [
      ['BOSS', 'RECRUITER'],
      ['BOSS', 'TEAM'],
      ['BOSS', 'CLIENT'],
      ['BOSS', 'JOB'],
      ['BOSS', 'VENDOR'],
      ['MANAGER', 'RECRUITER'],
      ['MANAGER', 'TEAM'],
      ['MANAGER', 'CLIENT'],
      ['MANAGER', 'JOB'],
      ['MANAGER', 'VENDOR'],
      ['TL', 'RECRUITER'],
      ['TL', 'TEAM'],
      ['TL', 'CLIENT'],
      ['TL', 'JOB'],
    ];

    it.each(cases)(
      '%s: the %s CSV equals the report on screen, cell for cell',
      async (role, kind) => {
        const user = (
          { BOSS: fx.boss, MANAGER: fx.manager, TL: fx.tl } as Record<
            string,
            TestUser
          >
        )[role];
        const screen = await report(user, kind, { pageSize: 100 });
        const res = await exportOk(user, kind);

        expect(res.headers['content-type']).toContain('text/csv');
        expect(res.headers['content-disposition']).toContain('attachment');
        expect(res.headers['content-disposition']).toContain(
          `-${screen.from}-to-${screen.to}.csv`,
        );
        const text = res.text;
        expect(text.startsWith('﻿')).toBe(true);

        const [header, ...rest] = parse(text);
        expect(header).toEqual(screen.columns.map((c) => c.label));
        expect(rest.slice(0, -1)).toEqual(
          screen.items.map((row) => row.cells.map(asCell)),
        );
        expect(rest.at(-1)).toEqual(screen.totals.map(asCell));
        expect(rest.length).toBe(screen.total + 1);
      },
    );

    it('is not paged: the export holds every row even when the screen page is small', async () => {
      const screen = await report(fx.manager, 'JOB', { pageSize: 1 });
      const [, ...rest] = parse((await exportOk(fx.manager, 'JOB')).text);
      expect(rest.length).toBe(screen.total + 1);
      expect(rest.at(-1)).toEqual(screen.totals.map(asCell));
    });

    it('applies the same data scope: a TL’s file has no row of another team', async () => {
      const res = await exportOk(fx.tl, 'RECRUITER');
      expect(res.text).toContain(`Deepa ${run} recruiter`);
      expect(res.text).not.toContain('other recruiter');
    });

    it('rejects paging params and a bad window', async () => {
      await exportCsv(fx.boss, 'JOB', { page: 1 }).then((res) =>
        expect(res.status).toBe(400),
      );
      await exportCsv(fx.boss, 'JOB', {
        from: '2026-10-10',
        to: '2026-10-01',
      }).then((res) => expect(res.status).toBe(400));
    });
  });
});
