import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import {
  ALERTS,
  INTERVIEW_OUTCOMES,
  ROLES,
  STAGES,
  alertsForRole,
  type AlertKind,
} from '@fa/shared';
import request from 'supertest';
import {
  addDays,
  indiaDay,
  indiaDayStart,
  nextMonthStartOf,
  sentenceDay,
  toDbDate,
} from './../src/common/date-only.js';
import type { DashboardResponse } from './../src/dashboard/dto/dashboard.response.js';
import { periodsAt } from './../src/dashboard/periods.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { invoiceNumbering } from './invoice-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  leaveFields,
} from './helpers.js';

/**
 * Role dashboards (T-601). The Manager, TL and Recruiter cases build their own people, client
 * and rows, so their scopes hold only this spec's data and the tiles are compared with exact
 * numbers. The Owner and Accounts see every row in the shared database, so those tiles are
 * compared with direct Prisma counts over the same rows (retried if another spec writes between
 * the two reads).
 */
describe('Dashboard (e2e, T-601)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const candidateIds: string[] = [];
  const requirementIds: string[] = [];
  const clientIds: string[] = [];
  const expenseIds: string[] = [];
  const payslipIds: string[] = [];

  const now = new Date();
  const periods = periodsAt(now);
  const today = toDbDate(periods.today);
  const lastWeek = new Date(now.getTime() - 10 * 86_400_000);
  const tomorrow = new Date(now.getTime() + 86_400_000);
  const inThisMonth = (at: Date) =>
    indiaDay(at).slice(0, 7) === periods.monthStart.slice(0, 7);

  async function dashboard(user: TestUser): Promise<DashboardResponse> {
    const cookie = await sessionFor(user);
    // Signing in checks the person in (T-818); the fixture's one check-in is the recruiter's.
    await prisma.attendanceDay.deleteMany({
      where: { userId: user.id, NOT: { userId: fx.recruiter.id } },
    });
    const res = await request(app.getHttpServer())
      .get('/api/v1/dashboard')
      .set('Cookie', cookie)
      .expect(200);
    return res.body as DashboardResponse;
  }

  const value = (body: DashboardResponse, key: string) =>
    body.tiles.find((t) => t.key === key)?.value;
  const keys = (body: DashboardResponse) => body.tiles.map((t) => t.key);
  const stageCounts = (body: DashboardResponse) =>
    Object.fromEntries(body.pipeline!.map((p) => [p.stage, p.count]));

  /** The Owner and Accounts checks wait for a moment when no other spec is writing (T-042). */
  const WAIT_FOR_QUIET = 120_000;

  /**
   * What the Owner and Accounts tiles count, as one comparable value: a row count and the newest
   * `updatedAt` per table. Other specs write to the same tables while this one runs.
   */
  async function fingerprint() {
    const tables = [
      prisma.submission,
      prisma.expense,
      prisma.leaveRequest,
      prisma.interview,
      prisma.joining,
      prisma.payslip,
      prisma.invoice,
      prisma.requirement,
      prisma.attendanceDay,
      prisma.policy,
      prisma.user,
    ];
    const rows = await Promise.all(
      tables.map((table) =>
        (table as typeof prisma.user).aggregate({
          _count: { _all: true },
          _max: { updatedAt: true },
        }),
      ),
    );
    return JSON.stringify(rows);
  }

  /**
   * Runs `check`, which compares a dashboard response with direct counts. The Owner and Accounts
   * read tables other specs write to, so a mismatch only counts when nothing changed while `check`
   * ran; otherwise it runs again (T-042).
   */
  async function settled(check: () => Promise<void>) {
    let last: unknown;
    for (let attempt = 0; attempt < 1000; attempt++) {
      const before = await fingerprint();
      let failure: unknown;
      try {
        await check();
      } catch (error) {
        failure = error;
      }
      if ((await fingerprint()) === before) {
        if (failure) throw failure;
        return;
      }
      last = failure;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw last ?? new Error('The tables never stopped changing.');
  }

  /** Candidate + submission for `owner` on `requirementId`. */
  async function submit(
    owner: TestUser,
    requirementId: string,
    stage: (typeof STAGES)[number],
    createdAt = now,
  ) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: `9${Math.floor(Math.random() * 1e9)
          .toString()
          .padStart(9, '0')}`,
        ownerId: owner.id,
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    return prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId,
        ownerId: owner.id,
        stage,
        createdAt,
      },
      select: { id: true },
    });
  }

  type Fixture = Awaited<ReturnType<typeof fixture>>;

  /**
   * Owner → Manager → (TL → Recruiter) and (otherTL → otherRecruiter), plus Accounts under the
   * Manager. The Manager's one client has an open requirement for each recruiter and a closed one.
   */
  async function fixture() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    const otherTl = await createDeepa('TL', manager.id);
    const otherRecruiter = await createDeepa('RECRUITER', otherTl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);

    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    const requirement = async (
      assignee: TestUser | null,
      status: 'OPEN' | 'CLOSED',
    ) => {
      const row = await prisma.requirement.create({
        data: {
          clientId: client.id,
          title: `Telecaller ${randomUUID().slice(0, 8)}`,
          status,
          createdById: manager.id,
          ...(assignee && {
            assignments: {
              create: { userId: assignee.id, assignedById: manager.id },
            },
          }),
        },
        select: { id: true },
      });
      requirementIds.push(row.id);
      return row.id;
    };
    const mine = await requirement(recruiter, 'OPEN');
    const theirs = await requirement(otherRecruiter, 'OPEN');
    const closed = await requirement(recruiter, 'CLOSED');

    // The recruiter: two submissions this week and one from ten days ago.
    const interested = await submit(recruiter, mine, 'INTERESTED');
    const selected = await submit(recruiter, mine, 'SELECTED');
    const old = await submit(recruiter, closed, 'JOINED', lastWeek);
    // Another team's recruiter: one this week.
    const theirSub = await submit(otherRecruiter, theirs, 'SCREENING');

    // Interviews: today, tomorrow and a cancelled one today (only the first counts).
    const interview = (
      submissionId: string,
      scheduledAt: Date,
      status: 'SCHEDULED' | 'CANCELLED' = 'SCHEDULED',
    ) =>
      prisma.interview.create({
        data: { submissionId, scheduledAt, status, createdById: manager.id },
      });
    await interview(interested.id, now);
    await interview(interested.id, new Date(now.getTime() + 86_400_000));
    await interview(selected.id, now, 'CANCELLED');
    // Another recruiter's round tomorrow: it must stay out of the first recruiter's month tile.
    await interview(theirSub.id, new Date(now.getTime() + 86_400_000));

    // Joinings: one at Joined dated today (counts), one still at Selected dated next month (a
    // scheduled joining counts for nothing, T-432, D-095).
    const joining = (submissionId: string, joiningDate: Date) =>
      prisma.joining.create({
        data: { submissionId, joiningDate, createdById: manager.id },
      });
    await joining(old.id, today);
    await joining(selected.id, toDbDate(nextMonthStartOf(periods.today)));

    // Tasks and follow-ups: an overdue task, a task due later, a done task, a follow-up due today.
    const task = (
      kind: 'TASK' | 'FOLLOW_UP',
      dueDate: string,
      status: 'TODO' | 'DONE' = 'TODO',
    ) =>
      prisma.task.create({
        data: {
          kind,
          title: 'Call Deepa',
          dueDate: toDbDate(dueDate),
          status,
          assigneeId: recruiter.id,
          createdById: recruiter.id,
        },
      });
    await task('TASK', addDays(periods.today, -2));
    await task('TASK', addDays(periods.today, 3));
    await task('TASK', addDays(periods.today, -1), 'DONE');
    await task('FOLLOW_UP', periods.today);

    // Attendance: the recruiter checked in today.
    await prisma.attendanceDay.create({
      data: { userId: recruiter.id, day: today, checkInAt: now },
    });
    // Leave: the TL asked the Manager for leave; the recruiter asked the TL.
    const leave = async (userId: string) =>
      prisma.leaveRequest.create({
        data: {
          userId,
          startDate: toDbDate('2031-03-03'),
          endDate: toDbDate('2031-03-04'),
          ...(await leaveFields(prisma, '2031-03-03', '2031-03-04')),
          reason: 'Family function',
        },
      });
    await leave(tl.id);
    await leave(recruiter.id);

    // Expenses: Accounts' is pending; the Manager's was approved today.
    const expense = async (
      submittedById: string,
      status: 'PENDING' | 'APPROVED',
      amountPaise: number,
    ) => {
      const row = await prisma.expense.create({
        data: {
          title: 'Cab to client office',
          category: 'TRAVEL',
          amountPaise,
          spentOn: today,
          status,
          submittedById,
          statusChanges: {
            create: [
              { toStatus: 'PENDING', changedById: submittedById },
              ...(status === 'APPROVED'
                ? [
                    {
                      fromStatus: 'PENDING' as const,
                      toStatus: 'APPROVED' as const,
                      changedById: boss.id,
                    },
                  ]
                : []),
            ],
          },
        },
        select: { id: true },
      });
      expenseIds.push(row.id);
    };
    await expense(accounts.id, 'PENDING', 12_345);
    await expense(manager.id, 'APPROVED', 5_000);

    // A payslip for this month.
    const payslip = await prisma.payslip.create({
      data: {
        userId: recruiter.id,
        month: toDbDate(periods.monthStart),
        grossPaise: 2_500_000,
        generatedById: boss.id,
      },
      select: { id: true },
    });
    payslipIds.push(payslip.id);

    // Invoices for T-515: one overdue and unpaid, one open and part paid, one paid and one void.
    // Only the first two count towards outstanding, and only the first towards overdue.
    const invoice = async (
      dueInDays: number,
      totalPaise: number,
      settledPaise: number,
      status: 'ISSUED' | 'VOID' = 'ISSUED',
    ) => {
      const half = Math.round((totalPaise * 18) / 118 / 2);
      const subtotalPaise = totalPaise - 2 * half;
      const invoiceDate = addDays(periods.today, -40);
      await prisma.invoice.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          ...invoiceNumbering(invoiceDate),
          clientId: client.id,
          clientName: 'Deepa Textiles',
          clientGstin: '27BBBBB1111B1Z5',
          companyGstin: '27AAPFU0939F1ZV',
          interState: false,
          invoiceDate: toDbDate(invoiceDate),
          dueDate: toDbDate(addDays(periods.today, dueInDays)),
          subtotalPaise,
          gstRatePercent: 18,
          cgstPaise: half,
          sgstPaise: half,
          igstPaise: 0,
          totalPaise,
          settledPaise,
          status,
          createdById: boss.id,
        },
      });
    };
    await invoice(-5, 4_248_000, 0);
    await invoice(10, 1_180_000, 180_000);
    await invoice(-5, 1_180_000, 1_180_000);
    await invoice(-5, 2_360_000, 0, 'VOID');

    return {
      boss,
      manager,
      tl,
      recruiter,
      otherTl,
      otherRecruiter,
      accounts,
      interested,
      selected,
    };
  }

  let fx: Fixture;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    fx = await fixture();
    ownerCookie = await sessionFor(fx.boss);
    accountsCookie = await sessionFor(fx.accounts);
  });

  afterAll(async () => {
    // Only this spec's rows, lowest rung first.
    const submissions = { submission: { candidateId: { in: candidateIds } } };
    await prisma.interview.deleteMany({ where: submissions });
    await prisma.joining.deleteMany({ where: submissions });
    await prisma.payslip.deleteMany({ where: { id: { in: payslipIds } } });
    await prisma.expenseStatusChange.deleteMany({
      where: { expenseId: { in: expenseIds } },
    });
    await prisma.expense.deleteMany({ where: { id: { in: expenseIds } } });
    await prisma.dailyFeedback.deleteMany({
      where: { authorId: { in: userIds } },
    });
    await prisma.policyAcknowledgement.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.task.deleteMany({ where: { assigneeId: { in: userIds } } });
    await prisma.leaveRequest.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.attendanceDay.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: { candidateId: { in: candidateIds } } },
    });
    await prisma.submission.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.requirementAssignment.deleteMany({
      where: { requirementId: { in: requirementIds } },
    });
    await prisma.requirement.deleteMany({
      where: { id: { in: requirementIds } },
    });
    await prisma.invoice.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.clientEscalationChange.deleteMany({
      where: { escalation: { clientId: { in: clientIds } } },
    });
    await prisma.clientEscalation.deleteMany({
      where: { clientId: { in: clientIds } },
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

  /** The caller's own Cookie header, so a spec can call another route as the same user. */
  let ownerCookie: string;
  let accountsCookie: string;

  /**
   * T-515: the outstanding and overdue tiles equal the Outstanding total `GET /invoices` shows the
   * same user (unfiltered, and filtered to overdue), and the direct sums over issued invoices; the
   * paid and void invoices of this spec are in neither. Money is integer paise.
   */
  async function expectInvoiceTiles(body: DashboardResponse, cookie: string) {
    const list = async (query: string) =>
      (
        await request(app.getHttpServer())
          .get(`/api/v1/invoices?pageSize=1${query}`)
          .set('Cookie', cookie)
          .expect(200)
      ).body as { outstandingPaise: number };
    const issued = await prisma.invoice.aggregate({
      where: { status: 'ISSUED' },
      _sum: { totalPaise: true, settledPaise: true },
    });
    const overdue = await prisma.invoice.aggregate({
      where: {
        status: 'ISSUED',
        dueDate: { lt: toDbDate(periods.today) },
        settledPaise: { lt: prisma.invoice.fields.totalPaise },
      },
      _sum: { totalPaise: true, settledPaise: true },
    });
    const owed = (sum: typeof issued._sum) =>
      (sum.totalPaise ?? 0) - (sum.settledPaise ?? 0);
    expect(value(body, 'invoicesOutstanding')).toBe(owed(issued._sum));
    expect(value(body, 'invoicesOverdue')).toBe(owed(overdue._sum));
    expect(value(body, 'invoicesOutstanding')).toBe(
      (await list('')).outstandingPaise,
    );
    expect(value(body, 'invoicesOverdue')).toBe(
      (await list('&standing=OVERDUE')).outstandingPaise,
    );
    // This spec's own invoices: 4,248,000 overdue plus 1,000,000 still due on the part-paid one.
    expect(value(body, 'invoicesOverdue')).toBeGreaterThanOrEqual(4_248_000);
    expect(value(body, 'invoicesOutstanding')).toBeGreaterThanOrEqual(
      5_248_000,
    );
    const tile = (key: string) => body.tiles.find((t) => t.key === key);
    expect(tile('invoicesOutstanding')).toMatchObject({
      unit: 'PAISE',
      href: '/invoices',
    });
    expect(tile('invoicesOverdue')).toMatchObject({
      unit: 'PAISE',
      href: '/invoices?standing=OVERDUE',
    });
  }

  it('needs a session', async () => {
    await request(app.getHttpServer()).get('/api/v1/dashboard').expect(401);
  });

  it('reports the India periods and a timestamp', async () => {
    const body = await dashboard(fx.recruiter);
    expect(body.periods.monthStart).toBe(periods.monthStart);
    expect(body.periods.weekStart <= body.periods.today).toBe(true);
    expect(new Date(body.generatedAt).getTime()).toBeGreaterThan(
      now.getTime() - 1000,
    );
    expect(body.periods.today).toBe(indiaDay(new Date(body.generatedAt)));
  });

  it('Recruiter: own numbers, no payroll', async () => {
    const body = await dashboard(fx.recruiter);
    expect(body.tiles.map((t) => [t.key, t.value])).toEqual([
      ['openRequirements', 1],
      ['submissionsThisWeek', 2],
      ['interviewsToday', 1],
      ['joiningsThisMonth', 1],
      ['submissionsThisMonth', 2 + (inThisMonth(lastWeek) ? 1 : 0)],
      ['interviewsThisMonth', 1 + (inThisMonth(tomorrow) ? 1 : 0)],
      ['tasksDue', 1],
      ['followUpsDue', 1],
      ['checkedInToday', 1],
    ]);
    expect(stageCounts(body)).toMatchObject({
      INTERESTED: 1,
      SELECTED: 1,
      JOINED: 1,
      SCREENING: 0,
    });
    expect(body.pipeline!.map((p) => p.stage)).toEqual([...STAGES]);
  });

  it('Recruiter: the month tiles hold own figures only, equal to the lists (T-1735)', async () => {
    const body = await dashboard(fx.recruiter);
    const other = await dashboard(fx.otherRecruiter);
    // Own rounds and submissions only: the other recruiter's submissions and interview never add in.
    expect(value(body, 'submissionsThisMonth')).toBe(
      await prisma.submission.count({
        where: {
          ownerId: fx.recruiter.id,
          archivedAt: null,
          createdAt: {
            gte: new Date(`${periods.monthStart}T00:00:00+05:30`),
            lt: new Date(
              `${nextMonthStartOf(periods.monthStart)}T00:00:00+05:30`,
            ),
          },
        },
      }),
    );
    expect(value(other, 'submissionsThisMonth')).toBe(1);
    expect(value(other, 'interviewsThisMonth')).toBe(
      inThisMonth(tomorrow) ? 1 : 0,
    );
    // The Interviews list for the month, less its cancelled rounds, is the tile.
    const cookie = await sessionFor(fx.recruiter);
    const month = `from=${periods.monthStart}&to=${addDays(nextMonthStartOf(periods.monthStart), -1)}`;
    const total = async (extra: string) =>
      (
        (
          await request(app.getHttpServer())
            .get(`/api/v1/interviews?${month}&pageSize=1${extra}`)
            .set('Cookie', cookie)
            .expect(200)
        ).body as { total: number }
      ).total;
    expect((await total('')) - (await total('&status=CANCELLED'))).toBe(
      value(body, 'interviewsThisMonth'),
    );
  });

  it('TL: the team only, no payroll or expenses', async () => {
    const body = await dashboard(fx.tl);
    expect(value(body, 'openRequirements')).toBe(1);
    expect(value(body, 'submissionsThisWeek')).toBe(2);
    expect(value(body, 'interviewsToday')).toBe(1);
    expect(value(body, 'joiningsThisMonth')).toBe(1);
    // The TL and their recruiter, one checked in; the recruiter's leave waits for the TL.
    expect(
      body.tiles.find((t) => t.key === 'teamAttendanceToday'),
    ).toMatchObject({
      value: 1,
      of: 2,
    });
    expect(value(body, 'pendingLeave')).toBe(1);
    expect(keys(body)).not.toContain('pendingExpenses');
    expect(keys(body).some((k) => k.startsWith('payslips'))).toBe(false);
    expect(keys(body).some((k) => k.startsWith('invoices'))).toBe(false);
    expect(stageCounts(body)).toMatchObject({ INTERESTED: 1, SCREENING: 0 });
  });

  it('contract alert (T-773): Owner and Manager only, ending today to 7 India days away, live clients in scope', async () => {
    const otherManager = await createDeepa('MANAGER', fx.boss.id);
    const client = async (
      manager: TestUser,
      offset: number | null,
      extra: { status?: 'ACTIVE' | 'CLOSED'; archivedAt?: Date } = {},
    ) => {
      const row = await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa Contract ${randomUUID().slice(0, 8)}`,
          managerId: manager.id,
          createdById: fx.boss.id,
          contractEndsOn:
            offset === null ? null : toDbDate(addDays(periods.today, offset)),
          ...extra,
        },
        select: { id: true, name: true },
      });
      clientIds.push(row.id);
      return row;
    };
    const sixDays = await client(fx.manager, 6);
    const sevenDays = await client(fx.manager, 7);
    const endsToday = await client(fx.manager, 0);
    await client(fx.manager, 8);
    await client(fx.manager, -1);
    await client(fx.manager, null);
    await client(fx.manager, 3, { status: 'CLOSED' });
    await client(fx.manager, 2, { archivedAt: new Date() });
    await client(otherManager, 2);

    const body = await dashboard(fx.manager);
    expect(body.contractsEnding).toMatchObject({ withinDays: 7, total: 3 });
    expect(body.contractsEnding?.items).toEqual([
      expect.objectContaining({ id: endsToday.id, daysLeft: 0 }),
      expect.objectContaining({
        id: sixDays.id,
        name: sixDays.name,
        daysLeft: 6,
        contractEndsOn: addDays(periods.today, 6),
      }),
      expect.objectContaining({ id: sevenDays.id, daysLeft: 7 }),
    ]);

    // The Owner sees every manager's: at least this spec's four, the other manager's included.
    const owner = await dashboard(fx.boss);
    expect(owner.contractsEnding?.withinDays).toBe(7);
    expect(owner.contractsEnding?.total).toBeGreaterThanOrEqual(4);

    // A manager with nothing ending gets the field with a total of 0 (the widget hides itself).
    const quiet = await createDeepa('MANAGER', fx.boss.id);
    expect((await dashboard(quiet)).contractsEnding).toEqual({
      withinDays: 7,
      total: 0,
      items: [],
    });
    for (const user of [fx.tl, fx.recruiter, fx.accounts]) {
      expect((await dashboard(user)).contractsEnding).toBeUndefined();
    }
  });

  it('Manager: the clients they manage, expenses but no payroll', async () => {
    const body = await dashboard(fx.manager);
    expect(value(body, 'openRequirements')).toBe(2);
    expect(value(body, 'submissionsThisWeek')).toBe(3);
    expect(value(body, 'interviewsToday')).toBe(1);
    expect(value(body, 'joiningsThisMonth')).toBe(1);
    // Self, two TLs, Accounts and both recruiters.
    expect(
      body.tiles.find((t) => t.key === 'teamAttendanceToday'),
    ).toMatchObject({
      value: 1,
      of: 6,
    });
    // Only the TL's leave is the Manager's to decide.
    expect(value(body, 'pendingLeave')).toBe(1);
    expect(value(body, 'pendingExpenses')).toBe(1);
    expect(keys(body).some((k) => k.startsWith('payslips'))).toBe(false);
    // A Manager reads invoices but gets no company-wide money tile (T-515).
    expect(keys(body).some((k) => k.startsWith('invoices'))).toBe(false);
    expect(stageCounts(body)).toMatchObject({
      INTERESTED: 1,
      SCREENING: 1,
      SELECTED: 1,
      JOINED: 1,
    });
  });

  it(
    'Owner: matches direct counts over everything',
    async () => {
      await settled(async () => {
        const body = await dashboard(fx.boss);
        // The Owner reads their own agency; another agency's rows (the tenant isolation spec runs beside this one) are not theirs.
        const live = {
          archivedAt: null,
          candidate: { archivedAt: null },
          requirement: {
            archivedAt: null,
            client: { agencyId: BOOTSTRAP_AGENCY_ID },
          },
        };
        expect(value(body, 'openRequirements')).toBe(
          await prisma.requirement.count({
            where: {
              status: 'OPEN',
              archivedAt: null,
              client: { agencyId: BOOTSTRAP_AGENCY_ID },
            },
          }),
        );
        expect(value(body, 'submissionsThisWeek')).toBe(
          await prisma.submission.count({
            where: {
              ...live,
              createdAt: { gte: indiaDayStart(periods.weekStart) },
            },
          }),
        );
        expect(value(body, 'interviewsToday')).toBe(
          await prisma.interview.count({
            where: {
              submission: live,
              status: { not: 'CANCELLED' },
              scheduledAt: {
                gte: indiaDayStart(periods.today),
                lt: indiaDayStart(addDays(periods.today, 1)),
              },
            },
          }),
        );
        expect(value(body, 'joiningsThisMonth')).toBe(
          await prisma.joining.count({
            where: {
              submission: { ...live, stage: 'JOINED' },
              joiningDate: {
                gte: toDbDate(periods.monthStart),
                lt: toDbDate(nextMonthStartOf(periods.today)),
              },
            },
          }),
        );
        const tile = body.tiles.find((t) => t.key === 'teamAttendanceToday');
        expect(tile).toMatchObject({
          value: await prisma.attendanceDay.count({
            where: {
              day: today,
              user: { archivedAt: null, agencyId: BOOTSTRAP_AGENCY_ID },
            },
          }),
          of: await prisma.user.count({
            where: { archivedAt: null, agencyId: BOOTSTRAP_AGENCY_ID },
          }),
        });
        expect(value(body, 'pendingLeave')).toBe(
          await prisma.leaveRequest.count({ where: { status: 'PENDING' } }),
        );
        expect(value(body, 'pendingExpenses')).toBe(
          await prisma.expense.count({
            where: { status: 'PENDING', archivedAt: null },
          }),
        );
        const payslips = await prisma.payslip.aggregate({
          where: { archivedAt: null, month: toDbDate(periods.monthStart) },
          _count: { _all: true },
          _sum: { grossPaise: true },
        });
        expect(value(body, 'payslipsThisMonth')).toBe(payslips._count._all);
        expect(value(body, 'payslipsGrossThisMonth')).toBe(
          payslips._sum.grossPaise ?? 0,
        );
        await expectInvoiceTiles(body, ownerCookie);
        const byStage = await prisma.submission.groupBy({
          by: ['stage'],
          where: live,
          _count: { _all: true },
        });
        for (const stage of STAGES) {
          expect(stageCounts(body)[stage]).toBe(
            byStage.find((g) => g.stage === stage)?._count._all ?? 0,
          );
        }
      });
    },
    WAIT_FOR_QUIET,
  );

  it(
    'Accounts: finance only, no pipeline',
    async () => {
      await settled(async () => {
        const body = await dashboard(fx.accounts);
        expect(body.pipeline).toBeUndefined();
        expect(keys(body)).toEqual([
          'pendingExpenses',
          'pendingExpensesAmount',
          'approvedExpensesThisMonth',
          'approvedExpensesAmountThisMonth',
          'payslipsThisMonth',
          'payslipsGrossThisMonth',
          'invoicesOutstanding',
          'invoicesOverdue',
          'revenueRaisedThisMonth',
          'revenueCollectedThisMonth',
        ]);
        const pending = await prisma.expense.aggregate({
          where: { status: 'PENDING', archivedAt: null },
          _count: { _all: true },
          _sum: { amountPaise: true },
        });
        const approved = await prisma.expense.aggregate({
          where: {
            status: 'APPROVED',
            archivedAt: null,
            statusChanges: {
              some: {
                toStatus: 'APPROVED',
                createdAt: {
                  gte: indiaDayStart(periods.monthStart),
                  lt: indiaDayStart(nextMonthStartOf(periods.today)),
                },
              },
            },
          },
          _count: { _all: true },
          _sum: { amountPaise: true },
        });
        expect(value(body, 'pendingExpenses')).toBe(pending._count._all);
        expect(value(body, 'pendingExpensesAmount')).toBe(
          pending._sum.amountPaise ?? 0,
        );
        expect(value(body, 'approvedExpensesThisMonth')).toBe(
          approved._count._all,
        );
        expect(value(body, 'approvedExpensesAmountThisMonth')).toBe(
          approved._sum.amountPaise ?? 0,
        );
        // This spec's own rows are in the totals.
        expect(pending._sum.amountPaise).toBeGreaterThanOrEqual(12_345);
        expect(approved._sum.amountPaise).toBeGreaterThanOrEqual(5_000);
        const payslips = await prisma.payslip.aggregate({
          where: { archivedAt: null, month: toDbDate(periods.monthStart) },
          _count: { _all: true },
          _sum: { grossPaise: true },
        });
        expect(value(body, 'payslipsThisMonth')).toBe(payslips._count._all);
        expect(value(body, 'payslipsGrossThisMonth')).toBe(
          payslips._sum.grossPaise ?? 0,
        );
        await expectInvoiceTiles(body, accountsCookie);
      });
    },
    WAIT_FOR_QUIET,
  );

  it("Manager: today's interviews by outcome equal the Today list, cancelled left out (T-776)", async () => {
    // The fixture has one Scheduled round at stage Interested and one Cancelled at Selected.
    // Add a Completed and a No show round at Interested, and a Completed one at Selected.
    const extra = (submissionId: string, status: 'COMPLETED' | 'NO_SHOW') =>
      prisma.interview.create({
        data: {
          submissionId,
          scheduledAt: now,
          status,
          createdById: fx.manager.id,
        },
        select: { id: true },
      });
    const added = [
      await extra(fx.interested.id, 'COMPLETED'),
      await extra(fx.interested.id, 'NO_SHOW'),
      await extra(fx.selected.id, 'COMPLETED'),
    ];
    try {
      const body = await dashboard(fx.manager);
      expect(body.interviewOutcomes).toEqual([
        { outcome: 'SCHEDULED', count: 1 },
        { outcome: 'COMPLETED', count: 1 },
        { outcome: 'NO_SHOW', count: 1 },
        { outcome: 'SELECTED', count: 1 },
      ]);
      const total = body.interviewOutcomes!.reduce((n, o) => n + o.count, 0);
      expect(total).toBe(value(body, 'interviewsToday'));

      const cookie = await sessionFor(fx.manager);
      const listed = async (query: string) => {
        const res = await request(app.getHttpServer())
          .get(`/api/v1/interviews?when=TODAY&pageSize=1${query}`)
          .set('Cookie', cookie)
          .expect(200);
        return (res.body as { total: number }).total;
      };
      for (const { outcome, count } of body.interviewOutcomes!) {
        expect(await listed(`&outcome=${outcome}`)).toBe(count);
      }
      // The whole Today list also holds the one cancelled round.
      expect(await listed('')).toBe(total + 1);
      await request(app.getHttpServer())
        .get('/api/v1/interviews?outcome=CANCELLED')
        .set('Cookie', cookie)
        .expect(400);
    } finally {
      await prisma.interview.deleteMany({
        where: { id: { in: added.map((i) => i.id) } },
      });
    }
  });

  it('shows the interview outcomes to the Owner and Manager only', async () => {
    expect((await dashboard(fx.boss)).interviewOutcomes).toHaveLength(
      INTERVIEW_OUTCOMES.length,
    );
    expect((await dashboard(fx.tl)).interviewOutcomes).toBeUndefined();
    expect((await dashboard(fx.recruiter)).interviewOutcomes).toBeUndefined();
    expect((await dashboard(fx.accounts)).interviewOutcomes).toBeUndefined();
  });

  /** The alert of `kind`, or undefined when the role does not get it. */
  const alertOf = (body: DashboardResponse, kind: AlertKind) =>
    body.alerts.find((a) => a.kind === kind);

  /** The `total` of a list route, which an alert's link opens. */
  async function listed(cookie: string, path: string) {
    const res = await request(app.getHttpServer())
      .get(`/api/v1${path}`)
      .set('Cookie', cookie)
      .expect(200);
    return (res.body as { total: number }).total;
  }

  it('alerts (T-779): each role gets only the kinds it can act on, with the registry label and link', async () => {
    for (const role of ROLES) {
      const user = {
        BOSS: fx.boss,
        MANAGER: fx.manager,
        TL: fx.tl,
        RECRUITER: fx.recruiter,
        ACCOUNTS: fx.accounts,
      }[role];
      const body = await dashboard(user);
      expect(body.alerts.map((a) => a.kind)).toEqual(alertsForRole(role));
      for (const alert of body.alerts) {
        expect(alert.label).toBe(ALERTS[alert.kind].label);
        expect(alert.href).toBe(ALERTS[alert.kind].href);
        expect(Number.isInteger(alert.count)).toBe(true);
      }
    }
    // The Recruiter cannot open Feedback review, Joinings, Invoices or Vendor payments.
    const mine = (await dashboard(fx.recruiter)).alerts.map((a) => a.kind);
    expect(mine).toEqual(['INTERVIEWS_TO_UPDATE', 'POLICIES_TO_READ']);
  });

  it('alerts (T-779): Manager and TL counts are their scope and equal the list behind each link', async () => {
    const tomorrow = addDays(periods.today, 1);
    // The fixture's next-month joining is dated tomorrow on the last day of a month, so count from here.
    const tomorrowBefore = async (user: TestUser) =>
      alertOf(await dashboard(user), 'JOININGS_TOMORROW')?.count ?? 0;
    const [managerBefore, tlBefore, otherTlBefore] = [
      await tomorrowBefore(fx.manager),
      await tomorrowBefore(fx.tl),
      await tomorrowBefore(fx.otherTl),
    ];
    const own = await submit(fx.recruiter, requirementIds[0], 'SELECTED');
    await prisma.joining.create({
      data: {
        submissionId: own.id,
        joiningDate: toDbDate(tomorrow),
        createdById: fx.manager.id,
      },
    });
    const day = toDbDate(periods.today);
    await prisma.dailyFeedback.create({
      data: { authorId: fx.recruiter.id, date: day, body: 'Called 20 people' },
    });
    await prisma.dailyFeedback.create({
      data: {
        authorId: fx.otherRecruiter.id,
        date: day,
        body: 'Screened 5 profiles',
      },
    });

    const manager = await dashboard(fx.manager);
    // The Manager reads both teams, the TL only their own recruiter.
    expect(alertOf(manager, 'FEEDBACK_TO_REVIEW')?.count).toBe(2);
    expect(alertOf(manager, 'JOININGS_TOMORROW')?.count).toBe(
      managerBefore + 1,
    );
    // The fixture's round at the start of this spec is Scheduled and its time has passed.
    expect(alertOf(manager, 'INTERVIEWS_TO_UPDATE')?.count).toBe(1);

    const tl = await dashboard(fx.tl);
    expect(alertOf(tl, 'FEEDBACK_TO_REVIEW')?.count).toBe(1);
    expect(alertOf(tl, 'JOININGS_TOMORROW')?.count).toBe(tlBefore + 1);
    expect(alertOf(tl, 'INTERVIEWS_TO_UPDATE')?.count).toBe(1);

    const otherTl = await dashboard(fx.otherTl);
    expect(alertOf(otherTl, 'FEEDBACK_TO_REVIEW')?.count).toBe(1);
    expect(alertOf(otherTl, 'JOININGS_TOMORROW')?.count).toBe(otherTlBefore);
    expect(alertOf(otherTl, 'INTERVIEWS_TO_UPDATE')?.count).toBe(0);

    // Each count is the total of the page its link opens, for the same person.
    for (const [user, body] of [
      [fx.manager, manager],
      [fx.tl, tl],
      [fx.otherTl, otherTl],
    ] as const) {
      const cookie = await sessionFor(user);
      expect(alertOf(body, 'FEEDBACK_TO_REVIEW')?.count).toBe(
        await listed(cookie, '/feedback?status=PENDING&pageSize=1'),
      );
      expect(alertOf(body, 'JOININGS_TOMORROW')?.count).toBe(
        await listed(
          cookie,
          `/joinings?from=${tomorrow}&to=${tomorrow}&pageSize=1`,
        ),
      );
      expect(alertOf(body, 'INTERVIEWS_TO_UPDATE')?.count).toBe(
        await listed(
          cookie,
          '/interviews?when=PAST&outcome=SCHEDULED&pageSize=1',
        ),
      );
    }

    // A reviewed feedback leaves the count.
    const feedback = await prisma.dailyFeedback.findFirstOrThrow({
      where: { authorId: fx.recruiter.id },
      select: { id: true },
    });
    await request(app.getHttpServer())
      .post(`/api/v1/feedback/${feedback.id}/review`)
      .set('Cookie', await sessionFor(fx.tl))
      .set('X-Requested-With', 'e2e')
      .send({})
      .expect(200);
    expect(alertOf(await dashboard(fx.tl), 'FEEDBACK_TO_REVIEW')?.count).toBe(
      0,
    );
    expect(
      alertOf(await dashboard(fx.manager), 'FEEDBACK_TO_REVIEW')?.count,
    ).toBe(1);
  });

  it('alerts (T-779): policies to read fall once the person ticks the current version', async () => {
    const policy = await request(app.getHttpServer())
      .post('/api/v1/policies')
      .set('Cookie', ownerCookie)
      .set('X-Requested-With', 'e2e')
      .send({ title: 'Dress code', body: 'Dress for the client.' })
      .expect(201);
    const { id, version } = policy.body as { id: string; version: number };
    try {
      // Policies are agency-wide and the policies spec writes them too, so each count is compared with
      // a direct count of the live policies while none changes (T-799). The recruiter is new, so
      // before ticking they have every live policy to read.
      const toRead = (offset: number) =>
        settled(async () => {
          const live = await prisma.policy.count({
            where: { archivedAt: null },
          });
          expect(
            alertOf(await dashboard(fx.recruiter), 'POLICIES_TO_READ')?.count,
          ).toBe(live + offset);
        });
      await toRead(0);
      await request(app.getHttpServer())
        .post(`/api/v1/policies/${id}/acknowledge`)
        .set('Cookie', await sessionFor(fx.recruiter))
        .set('X-Requested-With', 'e2e')
        .send({ version })
        .expect(200);
      await toRead(-1);
      // The Accounts person has not ticked it.
      expect(
        alertOf(await dashboard(fx.accounts), 'POLICIES_TO_READ')?.count,
      ).toBeGreaterThanOrEqual(1);
    } finally {
      await prisma.policyAcknowledgement.deleteMany({
        where: { policyId: id },
      });
      await prisma.policyChange.deleteMany({ where: { policyId: id } });
      await prisma.policy.delete({ where: { id } });
    }
  });

  it(
    'alerts (T-779): the Owner and Accounts counts equal the invoices to raise and vendor payouts lists',
    async () => {
      for (const [user, cookie] of [
        [fx.boss, ownerCookie],
        [fx.accounts, accountsCookie],
      ] as const) {
        await settled(async () => {
          const body = await dashboard(user);
          expect(alertOf(body, 'INVOICES_TO_RAISE')?.count).toBe(
            await listed(cookie, '/invoices/billable-joinings?pageSize=1'),
          );
          expect(alertOf(body, 'VENDOR_PAYOUTS_DUE')?.count).toBe(
            await listed(cookie, '/vendor-payouts?status=DUE&pageSize=1'),
          );
          expect(alertOf(body, 'BILLING_DUE')?.count).toBe(
            await listed(cookie, '/invoices/billing-due?status=DUE&pageSize=1'),
          );
        });
      }
      // A Manager and a TL get neither kind.
      expect(alertOf(await dashboard(fx.manager), 'INVOICES_TO_RAISE')).toBe(
        undefined,
      );
      expect(alertOf(await dashboard(fx.manager), 'BILLING_DUE')).toBe(
        undefined,
      );
      expect(alertOf(await dashboard(fx.tl), 'VENDOR_PAYOUTS_DUE')).toBe(
        undefined,
      );
    },
    WAIT_FOR_QUIET,
  );

  it(
    'alerts (T-802): placements due for billing count only matured, un-invoiced joinings and equal the due list',
    async () => {
      const cookie = ownerCookie;
      const due = async (user: TestUser) =>
        alertOf(await dashboard(user), 'BILLING_DUE')?.count ?? 0;
      const before = await due(fx.boss);
      const ownList = (status: string) =>
        listed(
          cookie,
          `/invoices/billing-due?status=${status}&pageSize=1&clientId=${clientIds[0]}`,
        );
      const ownDueBefore = await ownList('DUE');
      const ownUpcomingBefore = await ownList('UPCOMING');
      const place = async (joiningDate: string, billingDays: number) => {
        const sub = await submit(fx.recruiter, requirementIds[0], 'JOINED');
        return prisma.joining.create({
          data: {
            submissionId: sub.id,
            joiningDate: toDbDate(joiningDate),
            billingDays,
            createdById: fx.manager.id,
          },
          select: { id: true },
        });
      };
      // Matured long ago, matures today (30 days after a joining 30 days ago), and not yet.
      await place(addDays(periods.today, -10), 0);
      await place(addDays(periods.today, -30), 30);
      await place(addDays(periods.today, -30), 31);
      await place(addDays(periods.today, 5), 0);

      // The alert counts every client, and the spec files share one database, so another file's
      // placements can add to it between two reads: the exact rows are checked on this file's own
      // client, the alert only has to cover them and equal the list behind its link.
      expect(await ownList('DUE')).toBe(ownDueBefore + 2);
      expect(await ownList('UPCOMING')).toBe(ownUpcomingBefore + 2);
      await settled(async () => {
        const body = await dashboard(fx.boss);
        const count = alertOf(body, 'BILLING_DUE')?.count ?? 0;
        expect(count).toBeGreaterThanOrEqual(before + 2);
        expect(count).toBe(
          await listed(cookie, '/invoices/billing-due?status=DUE&pageSize=1'),
        );
        expect(await due(fx.accounts)).toBeGreaterThanOrEqual(before + 2);
      });
      // A Manager and the TL get no billing alert, though the Manager may open the list.
      expect(alertOf(await dashboard(fx.tl), 'BILLING_DUE')).toBe(undefined);
    },
    WAIT_FOR_QUIET,
  );

  it(
    "alerts (T-785b): open client escalations are the Owner's all and a Manager's own, newest first, and resolving one removes it",
    async () => {
      const write = async (user: TestUser, path: string, body: object) =>
        (
          await request(app.getHttpServer())
            .post(`/api/v1${path}`)
            .set('Cookie', await sessionFor(user))
            .set('X-Requested-With', 'e2e')
            .send(body)
            .expect(path.endsWith('/resolve') ? 200 : 201)
        ).body as { id: string };
      const otherManager = await createDeepa('MANAGER', fx.boss.id);
      const otherClient = await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
          managerId: otherManager.id,
          createdById: fx.boss.id,
        },
        select: { id: true },
      });
      clientIds.push(otherClient.id);
      const mine = await prisma.client.findFirstOrThrow({
        where: { id: { in: clientIds }, managerId: fx.manager.id },
        select: { id: true, name: true },
      });

      const first = await write(fx.manager, `/clients/${mine.id}/escalations`, {
        note: 'Two joiners did not report.',
      });
      const second = await write(
        fx.manager,
        `/clients/${mine.id}/escalations`,
        {
          note: 'Payment query raised.',
        },
      );
      await write(otherManager, `/clients/${otherClient.id}/escalations`, {
        note: "Another manager's issue.",
      });

      const own = alertOf(
        await dashboard(fx.manager),
        'CLIENT_ESCALATIONS_OPEN',
      );
      expect(own).toMatchObject({
        label: ALERTS.CLIENT_ESCALATIONS_OPEN.label,
        href: '/clients',
        count: 2,
      });
      expect(own?.items).toEqual([
        {
          id: second.id,
          label: mine.name,
          detail: 'Payment query raised.',
          href: `/clients?open=${mine.id}`,
        },
        {
          id: first.id,
          label: mine.name,
          detail: 'Two joiners did not report.',
          href: `/clients?open=${mine.id}`,
        },
      ]);
      expect(
        alertOf(await dashboard(otherManager), 'CLIENT_ESCALATIONS_OPEN')
          ?.count,
      ).toBe(1);

      // The Owner's count is every open escalation, the total the Clients page strip lists.
      await settled(async () => {
        const alert = alertOf(
          await dashboard(fx.boss),
          'CLIENT_ESCALATIONS_OPEN',
        );
        expect(alert?.count).toBe(
          await listed(
            ownerCookie,
            '/client-escalations?status=OPEN&pageSize=1',
          ),
        );
        expect(alert?.count).toBeGreaterThanOrEqual(3);
        expect(alert?.items?.length).toBeLessThanOrEqual(3);
      });

      // Roles that cannot read escalations get no such alert.
      for (const user of [fx.tl, fx.recruiter, fx.accounts]) {
        expect(alertOf(await dashboard(user), 'CLIENT_ESCALATIONS_OPEN')).toBe(
          undefined,
        );
      }

      await write(
        fx.manager,
        `/clients/${mine.id}/escalations/${second.id}/resolve`,
        {
          note: 'Sorted with the client.',
        },
      );
      const afterOne = alertOf(
        await dashboard(fx.manager),
        'CLIENT_ESCALATIONS_OPEN',
      );
      expect(afterOne?.count).toBe(1);
      expect(afterOne?.items?.map((i) => i.detail)).toEqual([
        'Two joiners did not report.',
      ]);

      await write(
        fx.manager,
        `/clients/${mine.id}/escalations/${first.id}/resolve`,
        {
          note: 'Joiners reported.',
        },
      );
      const afterBoth = alertOf(
        await dashboard(fx.manager),
        'CLIENT_ESCALATIONS_OPEN',
      );
      expect(afterBoth?.count).toBe(0);
      expect(afterBoth?.items).toBeUndefined();
    },
    WAIT_FOR_QUIET,
  );

  it(
    "alerts (T-1370): fee revisions to decide are the pending ones in the caller's clients, a Manager's own requests left out, and a decision removes one",
    async () => {
      const otherManager = await createDeepa('MANAGER', fx.boss.id);
      const client = async (managerId: string) => {
        const row = await prisma.client.create({
          data: {
            agencyId: BOOTSTRAP_AGENCY_ID,
            name: `Deepa Mills ${randomUUID().slice(0, 8)}`,
            managerId,
            createdById: fx.boss.id,
          },
          select: { id: true, name: true },
        });
        clientIds.push(row.id);
        return row;
      };
      const mine = await client(fx.manager.id);
      const mineOwn = await client(fx.manager.id);
      const archived = await client(fx.manager.id);
      const theirs = await client(otherManager.id);
      const tomorrow = addDays(periods.today, 1);
      const revision = (clientId: string, requestedById: string) =>
        prisma.clientFeeRevision.create({
          data: {
            clientId,
            effectiveFrom: toDbDate(tomorrow),
            model: 'FLAT',
            feePaise: 5_000_000,
            reason: 'Annual rate review.',
            requestedById,
          },
          select: { id: true },
        });
      const asked = await revision(mine.id, fx.boss.id);
      await revision(mineOwn.id, fx.manager.id);
      await revision(archived.id, fx.boss.id);
      await revision(theirs.id, fx.boss.id);
      await prisma.client.update({
        where: { id: archived.id },
        data: { archivedAt: now, archivedById: fx.boss.id },
      });

      // The Manager decides only what the Owner asked on their own clients: one, not their own request.
      await settled(async () => {
        const own = alertOf(
          await dashboard(fx.manager),
          'FEE_REVISIONS_PENDING',
        );
        expect(own).toMatchObject({
          label: ALERTS.FEE_REVISIONS_PENDING.label,
          href: '/clients?feeRevision=PENDING',
          count: 1,
        });
        expect(own?.items).toEqual([
          {
            id: asked.id,
            label: mine.name,
            detail: `Fee change from ${sentenceDay(tomorrow)}`,
            href: `/clients?open=${mine.id}`,
          },
        ]);
        expect(
          alertOf(await dashboard(otherManager), 'FEE_REVISIONS_PENDING')
            ?.count,
        ).toBe(1);
      });

      // The Owner may decide every pending revision on a live client, their own requests too.
      await settled(async () => {
        const alert = alertOf(
          await dashboard(fx.boss),
          'FEE_REVISIONS_PENDING',
        );
        expect(alert?.count).toBe(
          await prisma.clientFeeRevision.count({
            where: { status: 'PENDING', client: { archivedAt: null } },
          }),
        );
        expect(alert?.count).toBeGreaterThanOrEqual(3);
        expect(alert?.items?.length).toBeLessThanOrEqual(3);
      });

      // Roles that do not decide fee revisions get no such alert.
      for (const user of [fx.tl, fx.recruiter, fx.accounts]) {
        expect(alertOf(await dashboard(user), 'FEE_REVISIONS_PENDING')).toBe(
          undefined,
        );
      }

      // Deciding it removes it from the Manager's alert.
      await request(app.getHttpServer())
        .post(`/api/v1/clients/${mine.id}/fee-revisions/${asked.id}/reject`)
        .set('Cookie', await sessionFor(fx.manager))
        .set('X-Requested-With', 'e2e')
        .send({ note: 'Not this year.' })
        .expect(200);
      await settled(async () => {
        const after = alertOf(
          await dashboard(fx.manager),
          'FEE_REVISIONS_PENDING',
        );
        expect(after?.count).toBe(0);
        expect(after?.items).toBeUndefined();
      });
    },
    WAIT_FOR_QUIET,
  );

  it(
    "alerts (T-1370): the alert follows a client's Manager, and the Owner counts their own requests while a Manager does not",
    async () => {
      const managerA = await createDeepa('MANAGER', fx.boss.id);
      const managerB = await createDeepa('MANAGER', fx.boss.id);
      const client = async (managerId: string) => {
        const row = await prisma.client.create({
          data: {
            agencyId: BOOTSTRAP_AGENCY_ID,
            name: `Deepa Mills ${randomUUID().slice(0, 8)}`,
            managerId,
            createdById: fx.boss.id,
          },
          select: { id: true },
        });
        clientIds.push(row.id);
        return row;
      };
      const revision = (clientId: string, requestedById: string) =>
        prisma.clientFeeRevision.create({
          data: {
            clientId,
            effectiveFrom: toDbDate(addDays(periods.today, 1)),
            model: 'FLAT',
            feePaise: 5_000_000,
            reason: 'Annual rate review.',
            requestedById,
          },
          select: { id: true },
        });
      const count = async (user: TestUser) =>
        alertOf(await dashboard(user), 'FEE_REVISIONS_PENDING')?.count;

      // A's client has an Owner request; B's client has a request B made themself.
      const moving = await client(managerA.id);
      const bOwn = await client(managerB.id);
      await revision(moving.id, fx.boss.id);
      await revision(bOwn.id, managerB.id);
      await settled(async () => {
        expect(await count(managerA)).toBe(1);
        // B's own request is not B's to decide.
        expect(await count(managerB)).toBe(0);
      });

      // The Owner may decide every pending revision, a request they made themself too: asked by the Owner
      // on a client of B, it counts for the Owner and for B alike.
      const ownerAsked = await client(managerB.id);
      await revision(ownerAsked.id, fx.boss.id);
      await settled(async () => {
        const all = await prisma.clientFeeRevision.count({
          where: { status: 'PENDING', client: { archivedAt: null } },
        });
        const notOwners = await prisma.clientFeeRevision.count({
          where: {
            status: 'PENDING',
            client: { archivedAt: null },
            requestedById: { not: fx.boss.id },
          },
        });
        expect(all).toBeGreaterThan(notOwners);
        expect(await count(fx.boss)).toBe(all);
        expect(await count(managerB)).toBe(1);
      });

      // Reassigned from A to B: A's count drops, B's rises.
      await prisma.client.update({
        where: { id: moving.id },
        data: { managerId: managerB.id },
      });
      await settled(async () => {
        expect(await count(managerA)).toBe(0);
        expect(await count(managerB)).toBe(2);
      });
    },
    WAIT_FOR_QUIET,
  );

  it(
    'alerts (T-1380): GET /clients?feeRevision=PENDING lists the clients the fee revision alert counts, scope and paging intact',
    async () => {
      const otherManager = await createDeepa('MANAGER', fx.boss.id);
      // A name fragment no other test uses, so `q` isolates this test's clients and totals are exact.
      const tag = randomUUID().slice(0, 8);
      const client = async (managerId: string) => {
        const row = await prisma.client.create({
          data: {
            agencyId: BOOTSTRAP_AGENCY_ID,
            name: `Deepa ${tag} ${randomUUID().slice(0, 4)}`,
            managerId,
            createdById: fx.boss.id,
          },
          select: { id: true },
        });
        clientIds.push(row.id);
        return row;
      };
      const revision = (clientId: string, requestedById: string) =>
        prisma.clientFeeRevision.create({
          data: {
            clientId,
            effectiveFrom: toDbDate(addDays(periods.today, 1)),
            model: 'FLAT',
            feePaise: 5_000_000,
            reason: 'Annual rate review.',
            requestedById,
          },
          select: { id: true },
        });
      const list = async (user: TestUser, query: string) => {
        const res = await request(app.getHttpServer())
          .get(`/api/v1/clients?${query}`)
          .set('Cookie', await sessionFor(user))
          .expect(200);
        return res.body as {
          items: { id: string }[];
          total: number;
          pageSize: number;
        };
      };

      const asked = await client(fx.manager.id);
      const managerOwn = await client(fx.manager.id);
      const archived = await client(fx.manager.id);
      const other = await client(otherManager.id);
      const none = await client(fx.manager.id);
      await revision(asked.id, fx.boss.id);
      await revision(managerOwn.id, fx.manager.id);
      await revision(archived.id, fx.boss.id);
      await revision(other.id, fx.boss.id);
      await prisma.client.update({
        where: { id: archived.id },
        data: { archivedAt: new Date(), archivedById: fx.boss.id },
      });

      await settled(async () => {
        // The Manager: the Owner's request on their client only, the same number as their alert.
        const manager = await list(fx.manager, 'feeRevision=PENDING');
        const managerIds = manager.items.map((c) => c.id);
        expect(managerIds).toContain(asked.id);
        for (const id of [managerOwn.id, archived.id, other.id, none.id]) {
          expect(managerIds).not.toContain(id);
        }
        expect(manager.total).toBe(
          alertOf(await dashboard(fx.manager), 'FEE_REVISIONS_PENDING')?.count,
        );

        // The Owner: every live client with a pending revision, their own requests included.
        const owner = await list(fx.boss, 'feeRevision=PENDING');
        const ownerIds = owner.items.map((c) => c.id);
        for (const id of [asked.id, managerOwn.id, other.id]) {
          expect(ownerIds).toContain(id);
        }
        for (const id of [archived.id, none.id]) {
          expect(ownerIds).not.toContain(id);
        }
        expect(owner.total).toBe(
          alertOf(await dashboard(fx.boss), 'FEE_REVISIONS_PENDING')?.count,
        );
      });

      // Exact totals with the other filters and the other roles' scopes.
      const only = `feeRevision=PENDING&q=${tag}`;
      const idsOf = async (user: TestUser, query: string) =>
        (await list(user, query)).items.map((c) => c.id).sort();
      const sorted = (...ids: string[]) => [...ids].sort();
      // Owner: three live clients with a pending revision, their own requests included.
      expect(await idsOf(fx.boss, only)).toEqual(
        sorted(asked.id, managerOwn.id, other.id),
      );
      // With a manager filter: only that manager's clients.
      expect(
        await idsOf(fx.boss, `${only}&managerId=${otherManager.id}`),
      ).toEqual([other.id]);
      expect(
        await idsOf(fx.boss, `${only}&managerId=${fx.manager.id}`),
      ).toEqual(sorted(asked.id, managerOwn.id));
      // The Manager: the Owner's request on their own client only.
      expect(await idsOf(fx.manager, only)).toEqual([asked.id]);
      // Accounts reads every client; a request is never theirs, so all three count.
      expect(await idsOf(fx.accounts, only)).toEqual(
        sorted(asked.id, managerOwn.id, other.id),
      );
      // The TL sees their Manager's clients only, the Manager's own request included.
      expect(await idsOf(fx.tl, only)).toEqual(sorted(asked.id, managerOwn.id));
      // Without the revision filter the live clients of the tag are listed.
      expect(await idsOf(fx.boss, `q=${tag}`)).toEqual(
        sorted(asked.id, managerOwn.id, other.id, none.id),
      );

      // Paging keeps the total.
      const paged = await list(fx.boss, 'feeRevision=PENDING&pageSize=1');
      expect(paged.items).toHaveLength(1);
      expect(paged.total).toBeGreaterThanOrEqual(3);

      // Without the filter the same clients are listed, so it narrows and does not widen.
      const unfiltered = await list(fx.manager, 'pageSize=100');
      expect(unfiltered.items.map((c) => c.id)).toContain(none.id);

      // Only the enum is accepted.
      await request(app.getHttpServer())
        .get('/api/v1/clients?feeRevision=APPROVED')
        .set('Cookie', await sessionFor(fx.boss))
        .expect(400);
    },
    WAIT_FOR_QUIET,
  );
});
