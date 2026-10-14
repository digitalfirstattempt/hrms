import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ROLES, type Role, type Stage } from '@fa/shared';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { hashPassword } from './../src/auth/password.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const PASSWORD = 'correct-horse-battery';
const DAY = 86_400_000;

type TestUser = { id: string; email: string; role: Role };

type Row = {
  id: string;
  name: string;
  supplied: number;
  submitted: number;
  shortlisted: number;
  placed: number;
  successPercent: number | null;
  averageDaysToSubmit: number | null;
  owner: { id: string };
};
type PerformancePage = {
  items: Row[];
  total: number;
  page: number;
  pageSize: number;
};

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-703 (D-047): vendor performance. Counts come from `candidates.vendorId` and the live submissions.
describe('Vendor performance (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const userIds: string[] = [];
  const vendorIds: string[] = [];
  const clientIds: string[] = [];
  const requirementIds: string[] = [];
  const candidateIds: string[] = [];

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

  const get = (cookie: string, path: string) =>
    request(app.getHttpServer()).get(`/api/v1${path}`).set('Cookie', cookie);

  async function performance(
    cookie: string,
    query = '',
  ): Promise<PerformancePage> {
    const res = await get(cookie, `/vendors/performance?q=${run}${query}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as PerformancePage;
  }

  // The fixture: A has the interesting mix, B belongs to another manager and has nothing.
  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let tl: TestUser;
  let accounts: TestUser;
  let cookies: Record<string, string>;
  let vendorA: string;
  let vendorB: string;
  let vendorEmpty: string;
  const submitDays = [1, 3, 8]; // days from supply to the first live submission, one per submitted candidate

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);

    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    cookies = {
      boss: await sessionFor(boss),
      manager: await sessionFor(manager),
      other: await sessionFor(otherManager),
      tl: await sessionFor(tl),
      rec: await sessionFor(recruiter),
      accounts: await sessionFor(accounts),
    };

    const vendor = async (label: string, ownerId: string, extra = {}) => {
      const row = await prisma.vendor.create({
        data: {
          name: `Deepa ${run} ${label}`,
          city: 'Pune',
          contactName: 'Deepa',
          contactPhone: randomPhone(),
          ownerId,
          createdById: boss.id,
          ...extra,
        },
        select: { id: true },
      });
      vendorIds.push(row.id);
      return row.id;
    };
    vendorA = await vendor('Alpha', manager.id);
    vendorB = await vendor('Bravo', otherManager.id);
    vendorEmpty = await vendor('Empty', manager.id);
    await vendor('Gone', manager.id, { archivedAt: new Date() });

    const client = await prisma.client.create({
      data: {
        name: `Deepa ${run} Textiles`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    const requirement = async (archived = false) => {
      const row = await prisma.requirement.create({
        data: {
          clientId: client.id,
          title: `Deepa ${run} job`,
          createdById: manager.id,
          archivedAt: archived ? new Date() : null,
        },
        select: { id: true },
      });
      requirementIds.push(row.id);
      return row.id;
    };
    const live = await requirement();
    const second = await requirement();
    const archivedJob = await requirement(true);

    const supplied = new Date(Date.now() - 30 * DAY);
    const candidate = async (
      vendorId: string,
      options: { archived?: boolean } = {},
    ) => {
      const row = await prisma.candidate.create({
        data: {
          name: 'Deepa',
          phone: randomPhone(),
          ownerId: manager.id,
          vendorId,
          vendorConsentAt: new Date(),
          createdAt: supplied,
          archivedAt: options.archived ? new Date() : null,
        },
        select: { id: true },
      });
      candidateIds.push(row.id);
      return row.id;
    };
    const submit = (
      candidateId: string,
      requirementId: string,
      stage: Stage,
      days: number,
      options: { archived?: boolean; history?: Stage[] } = {},
    ) =>
      prisma.submission.create({
        data: {
          candidateId,
          requirementId,
          ownerId: manager.id,
          stage,
          createdAt: new Date(supplied.getTime() + days * DAY),
          archivedAt: options.archived ? new Date() : null,
          stageChanges: {
            create: (options.history ?? [stage]).map((toStage) => ({
              toStage,
              changedById: manager.id,
            })),
          },
        },
        select: { id: true },
      });

    // Vendor A, nine candidates:
    await candidate(vendorA); // 1 supplied, never submitted
    const screening = await candidate(vendorA);
    await submit(screening, live, 'SCREENING', submitDays[0]); // submitted only
    const interview = await candidate(vendorA);
    await submit(interview, live, 'INTERVIEW_SCHEDULED', submitDays[1]); // shortlisted
    const dropped = await candidate(vendorA);
    await submit(dropped, live, 'DROPPED', submitDays[2], {
      history: ['INTERESTED', 'INTERVIEW_SCHEDULED', 'DROPPED'],
    }); // shortlisted before it dropped
    const joined = await candidate(vendorA);
    // Two live submissions: counted once; the earlier one sets the time to submit (2 days, not 12).
    await submit(joined, live, 'JOINED', 12);
    await submit(joined, second, 'SCREENING', 2);
    const archivedCandidate = await candidate(vendorA, { archived: true });
    await submit(archivedCandidate, live, 'JOINED', 1); // archived candidate: nothing counts
    const onlyArchivedSubmission = await candidate(vendorA);
    await submit(onlyArchivedSubmission, live, 'JOINED', 1, { archived: true }); // not live
    const onArchivedJob = await candidate(vendorA);
    await submit(onArchivedJob, archivedJob, 'JOINED', 1); // its requirement is archived: not live
    // A candidate a Manager added by hand (no vendor) and one of another vendor never count for A.
    const stranger = await prisma.candidate.create({
      data: { name: 'Deepa', phone: randomPhone(), ownerId: manager.id },
      select: { id: true },
    });
    candidateIds.push(stranger.id);
    await submit(stranger.id, live, 'JOINED', 1);
    const bravo = await candidate(vendorB);
    await submit(bravo, live, 'SELECTED', 4);
  });

  afterAll(async () => {
    const own = { submission: { candidateId: { in: candidateIds } } };
    await prisma.submissionStageChange.deleteMany({ where: own });
    await prisma.submission.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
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
      .get('/api/v1/vendors/performance')
      .expect(401);
  });

  it('counts supplied, submitted, shortlisted, placed, the success rate and the time to submit', async () => {
    const page = await performance(cookies.boss);
    const a = page.items.find((r) => r.id === vendorA)!;
    // Supplied: 7 live candidates (the archived one is out). Submitted: screening, interview,
    // dropped, joined. Shortlisted: interview, dropped (history), joined. Placed: joined.
    expect(a).toMatchObject({
      supplied: 7,
      submitted: 4,
      shortlisted: 3,
      placed: 1,
      successPercent: 14.3,
    });
    // (1 + 3 + 8 + 2) / 4 = 3.5 days.
    expect(a.averageDaysToSubmit).toBe(3.5);
    const empty = page.items.find((r) => r.id === vendorEmpty)!;
    expect(empty).toMatchObject({
      supplied: 0,
      submitted: 0,
      shortlisted: 0,
      placed: 0,
      successPercent: null,
      averageDaysToSubmit: null,
    });
  });

  it('every count equals the candidate and submission rows behind it', async () => {
    const page = await performance(cookies.boss);
    for (const row of page.items) {
      const mine = { vendorId: row.id, archivedAt: null };
      const live = { archivedAt: null, requirement: { archivedAt: null } };
      const candidates = await prisma.candidate.findMany({
        where: mine,
        select: {
          createdAt: true,
          submissions: {
            where: live,
            select: {
              stage: true,
              createdAt: true,
              stageChanges: { select: { toStage: true } },
            },
          },
        },
      });
      const reached = (s: {
        stage: Stage;
        stageChanges: { toStage: Stage }[];
      }) =>
        [s.stage, ...s.stageChanges.map((c) => c.toStage)].some((stage) =>
          [
            'INTERVIEW_SCHEDULED',
            'INTERVIEW_COMPLETED',
            'SELECTED',
            'JOINED',
          ].includes(stage),
        );
      const submitted = candidates.filter((c) => c.submissions.length > 0);
      expect(row.supplied).toBe(candidates.length);
      expect(row.submitted).toBe(submitted.length);
      expect(row.shortlisted).toBe(
        candidates.filter((c) => c.submissions.some(reached)).length,
      );
      expect(row.placed).toBe(
        candidates.filter((c) =>
          c.submissions.some((s) => s.stage === 'JOINED'),
        ).length,
      );
      if (submitted.length === 0) {
        expect(row.averageDaysToSubmit).toBeNull();
      } else {
        const total = submitted.reduce(
          (sum, c) =>
            sum +
            (Math.min(...c.submissions.map((s) => s.createdAt.getTime())) -
              c.createdAt.getTime()),
          0,
        );
        expect(row.averageDaysToSubmit).toBeCloseTo(
          total / submitted.length / DAY,
          1,
        );
      }
    }
  });

  it('a Manager sees only the vendors they manage; the Owner and Accounts see all', async () => {
    const manager1 = await performance(cookies.manager);
    expect(manager1.items.map((r) => r.id).sort()).toEqual(
      [vendorA, vendorEmpty].sort(),
    );
    expect(manager1.total).toBe(2);
    const other = await performance(cookies.other);
    expect(other.items.map((r) => r.id)).toEqual([vendorB]);
    expect(other.items[0]).toMatchObject({
      supplied: 1,
      submitted: 1,
      shortlisted: 1,
      placed: 0,
    });
    for (const cookie of [cookies.boss, cookies.accounts]) {
      const all = await performance(cookie);
      expect(all.total).toBe(3);
    }
  });

  it('refuses a TL and a Recruiter (403)', async () => {
    await get(cookies.tl, '/vendors/performance').expect(403);
    await get(cookies.rec, '/vendors/performance').expect(403);
  });

  it('pages, searches, sorts and filters like the vendor list; archived vendors are left out', async () => {
    const first = await performance(cookies.boss, '&pageSize=2');
    expect(first.items).toHaveLength(2);
    expect(first.total).toBe(3);
    expect(first.items.map((r) => r.name)).toEqual([
      `Deepa ${run} Alpha`,
      `Deepa ${run} Bravo`,
    ]);
    const second = await performance(cookies.boss, '&pageSize=2&page=2');
    expect(second.items.map((r) => r.id)).toEqual([vendorEmpty]);
    const desc = await performance(cookies.boss, '&sort=-name');
    expect(desc.items[0].id).toBe(vendorEmpty);
    const byOwner = await performance(
      cookies.boss,
      `&ownerId=${otherManager.id}`,
    );
    expect(byOwner.items.map((r) => r.id)).toEqual([vendorB]);
    const none = await performance(cookies.boss, '&status=INACTIVE');
    expect(none.total).toBe(0);
  });

  it('rejects a bad sort or page size (400)', async () => {
    await get(cookies.boss, '/vendors/performance?sort=supplied').expect(400);
    await get(cookies.boss, '/vendors/performance?pageSize=0').expect(400);
    await get(cookies.boss, '/vendors/performance?pageSize=100000').expect(400);
  });
});
