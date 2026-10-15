import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ROLES, STAGES, type Role } from '@fa/shared';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { hashPassword } from './../src/auth/password.js';
import {
  addDays,
  indiaDay,
  indiaDayStart,
  nextMonthStartOf,
  toDbDate,
} from './../src/common/date-only.js';
import type { DashboardResponse } from './../src/dashboard/dto/dashboard.response.js';
import { periodsAt } from './../src/dashboard/periods.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const PASSWORD = 'correct-horse-battery';

type TestUser = { id: string; email: string; role: Role };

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
  const userIds: string[] = [];
  const candidateIds: string[] = [];
  const requirementIds: string[] = [];
  const clientIds: string[] = [];
  const expenseIds: string[] = [];
  const payslipIds: string[] = [];

  const now = new Date();
  const periods = periodsAt(now);
  const today = toDbDate(periods.today);
  const lastWeek = new Date(now.getTime() - 10 * 86_400_000);

  async function createDeepa(
    role: Role,
    reportsToId: string | null = null,
  ): Promise<TestUser> {
    const user = await prisma.user.create({
      data: {
        name: 'Deepa',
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

  async function sessionFor(user: TestUser) {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email: user.email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header.find((c) => c.startsWith('fa_session='))!.split(';')[0];
  }

  async function dashboard(user: TestUser): Promise<DashboardResponse> {
    const res = await request(app.getHttpServer())
      .get('/api/v1/dashboard')
      .set('Cookie', await sessionFor(user))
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
    await submit(otherRecruiter, theirs, 'SCREENING');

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

    // Joinings: this month (today) and next month.
    const joining = (submissionId: string, joiningDate: Date) =>
      prisma.joining.create({
        data: { submissionId, joiningDate, createdById: manager.id },
      });
    await joining(selected.id, today);
    await joining(old.id, toDbDate(nextMonthStartOf(periods.today)));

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
    const leave = (userId: string) =>
      prisma.leaveRequest.create({
        data: {
          userId,
          startDate: toDbDate('2031-03-03'),
          endDate: toDbDate('2031-03-04'),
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
      await prisma.invoice.create({
        data: {
          clientId: client.id,
          clientName: 'Deepa Textiles',
          clientGstin: '27BBBBB1111B1Z5',
          companyGstin: '27AAPFU0939F1ZV',
          interState: false,
          invoiceDate: toDbDate(addDays(periods.today, -40)),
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

    return { boss, manager, tl, recruiter, otherTl, otherRecruiter, accounts };
  }

  let fx: Fixture;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);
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
        const live = {
          archivedAt: null,
          candidate: { archivedAt: null },
          requirement: { archivedAt: null },
        };
        expect(value(body, 'openRequirements')).toBe(
          await prisma.requirement.count({
            where: { status: 'OPEN', archivedAt: null },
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
              submission: live,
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
            where: { day: today, user: { archivedAt: null } },
          }),
          of: await prisma.user.count({ where: { archivedAt: null } }),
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
});
