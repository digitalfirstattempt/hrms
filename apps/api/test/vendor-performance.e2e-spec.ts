import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Stage } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

const DAY = 86_400_000;

type Numbers = {
  supplied: number;
  submitted: number;
  shortlisted: number;
  selected: number;
  placed: number;
  successPercent: number | null;
  averageDaysToSubmit: number | null;
};
type Row = Numbers & {
  id: string;
  jobsShared: number;
  jobsAccepted: number;
  name: string;
  owner: { id: string };
  recruiter: { id: string; name: string } | null;
};
type PerformancePage = {
  items: Row[];
  total: number;
  page: number;
  pageSize: number;
  totals: Numbers & { jobsShared: number; jobsAccepted: number };
};

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-703 (D-049): vendor performance. Counts come from `candidates.vendorId` and the live submissions.
describe('Vendor performance (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  const clientIds: string[] = [];
  const requirementIds: string[] = [];
  const candidateIds: string[] = [];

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
  let recruiter: TestUser;
  let cookies: Record<string, string>;
  let vendorA: string;
  let vendorB: string;
  let vendorEmpty: string;
  const submitDays = [1, 3, 8]; // days from supply to the first live submission, one per submitted candidate

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());

    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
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
          agencyId: BOOTSTRAP_AGENCY_ID,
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
    // T-2047: A is mapped to the recruiter; B and Empty are not mapped.
    vendorA = await vendor('Alpha', manager.id, { recruiterId: recruiter.id });
    vendorB = await vendor('Bravo', otherManager.id);
    vendorEmpty = await vendor('Empty', manager.id);
    await vendor('Gone', manager.id, { archivedAt: new Date() });

    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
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
    const unshared = await requirement();

    // T-1694: A has `live` and `second` shared (and the archived job, which never counts). It accepted `live`,
    // declined `second`, and its ACCEPTED answers on the archived job and on a job no longer shared do not count.
    for (const requirementId of [live, second, archivedJob]) {
      await prisma.vendorRequirement.create({
        data: { vendorId: vendorA, requirementId, assignedById: manager.id },
      });
    }
    const answers = [
      [live, 'ACCEPTED'],
      [second, 'DECLINED'],
      [archivedJob, 'ACCEPTED'],
      [unshared, 'ACCEPTED'],
    ] as const;
    for (const [requirementId, response] of answers) {
      await prisma.vendorJobResponse.create({
        data: { vendorId: vendorA, requirementId, response },
      });
    }

    const supplied = new Date(Date.now() - 30 * DAY);
    const candidate = async (
      vendorId: string,
      options: { archived?: boolean } = {},
    ) => {
      const row = await prisma.candidate.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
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
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: randomPhone(),
        ownerId: manager.id,
      },
      select: { id: true },
    });
    candidateIds.push(stranger.id);
    await submit(stranger.id, live, 'JOINED', 1);
    const bravo = await candidate(vendorB);
    await submit(bravo, live, 'SELECTED', 4);
  });

  afterAll(async () => {
    await prisma.vendorJobResponse.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorRequirement.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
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
      selected: 1,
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
      selected: 0,
      placed: 0,
      successPercent: null,
      averageDaysToSubmit: null,
    });
  });

  it('counts the jobs shared and accepted per vendor exactly as the vendor sheet lists them (T-1694)', async () => {
    const a = (await performance(cookies.boss)).items.find(
      (r) => r.id === vendorA,
    )!;
    expect(a).toMatchObject({ jobsShared: 2, jobsAccepted: 1 });
    const sheet = await get(
      cookies.boss,
      `/vendors/${vendorA}/requirements?pageSize=100`,
    );
    expect(sheet.status).toBe(200);
    const body = sheet.body as {
      total: number;
      items: { response: string | null }[];
    };
    expect(body.total).toBe(a.jobsShared);
    expect(body.items.filter((r) => r.response === 'ACCEPTED')).toHaveLength(
      a.jobsAccepted,
    );
    expect(body.items.map((r) => r.response).sort()).toEqual([
      'ACCEPTED',
      'DECLINED',
    ]);
    // The Manager of the client sees the same; Accounts sees no requirements, so nothing shared.
    const mine = (await performance(cookies.manager)).items.find(
      (r) => r.id === vendorA,
    )!;
    expect(mine).toMatchObject({ jobsShared: 2, jobsAccepted: 1 });
    const theirs = (await performance(cookies.accounts)).items.find(
      (r) => r.id === vendorA,
    )!;
    expect(theirs).toMatchObject({ jobsShared: 0, jobsAccepted: 0 });
    const empty = (await performance(cookies.boss)).items.find(
      (r) => r.id === vendorEmpty,
    )!;
    expect(empty).toMatchObject({ jobsShared: 0, jobsAccepted: 0 });
  });

  it('names the mapped recruiter and filters by recruiter under the scope (T-2047)', async () => {
    const all = await performance(cookies.boss);
    expect(all.items.find((r) => r.id === vendorA)!.recruiter).toMatchObject({
      id: recruiter.id,
    });
    expect(all.items.find((r) => r.id === vendorB)!.recruiter).toBeNull();
    const filtered = await performance(
      cookies.boss,
      `&recruiterId=${recruiter.id}`,
    );
    expect(filtered.items.map((r) => r.id)).toEqual([vendorA]);
    expect(filtered.total).toBe(1);
    // The totals follow the filter: only A's candidates.
    expect(filtered.totals).toMatchObject({
      supplied: 7,
      selected: 1,
      placed: 1,
      // T-2081: the jobs shared and accepted of the matching vendors, here only A.
      jobsShared: 2,
      jobsAccepted: 1,
    });
    const mine = await performance(
      cookies.manager,
      `&recruiterId=${recruiter.id}`,
    );
    expect(mine.items.map((r) => r.id)).toEqual([vendorA]);
    // Another Manager filtering by the same recruiter still sees only their own vendors: none.
    const theirs = await performance(
      cookies.other,
      `&recruiterId=${recruiter.id}`,
    );
    expect(theirs.items).toEqual([]);
    expect(theirs.totals.supplied).toBe(0);
    const bad = await get(cookies.boss, '/vendors/performance?recruiterId=x');
    expect(bad.status).toBe(400);
  });

  it('lists only the vendors mapped to no recruiter with unmapped=true, on the page and the vendor list (T-2081)', async () => {
    const unmapped = await performance(cookies.boss, '&unmapped=true');
    const ids = unmapped.items.map((r) => r.id);
    expect(ids).toContain(vendorB);
    expect(ids).not.toContain(vendorA);
    expect(unmapped.items.every((r) => r.recruiter === null)).toBe(true);
    const list = await get(cookies.boss, '/vendors?pageSize=100&unmapped=true');
    expect(list.status).toBe(200);
    const listIds = (list.body as { items: { id: string }[] }).items.map(
      (r) => r.id,
    );
    expect(listIds).toContain(vendorB);
    expect(listIds).not.toContain(vendorA);
    const bad = await get(cookies.boss, '/vendors/performance?unmapped=x');
    expect(bad.status).toBe(400);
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
      const selected = (s: {
        stage: Stage;
        stageChanges: { toStage: Stage }[];
      }) =>
        [s.stage, ...s.stageChanges.map((c) => c.toStage)].some((stage) =>
          ['SELECTED', 'JOINED'].includes(stage),
        );
      expect(row.selected).toBe(
        candidates.filter((c) => c.submissions.some(selected)).length,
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
    await get(cookies.boss, '/vendors/performance?sort=rate').expect(400);
    await get(cookies.boss, '/vendors/performance?sort=-bogus').expect(400);
    await get(cookies.boss, '/vendors/performance?pageSize=0').expect(400);
    await get(cookies.boss, '/vendors/performance?pageSize=100000').expect(400);
  });

  // T-707 (D-071): sort by a number across pages, the totals row over every match, the supply window.
  describe('sort, totals and supply window', () => {
    const tag = randomUUID().slice(0, 8);
    /** Vendor label → id. V1..V5 are the Manager's, V6 another Manager's. */
    const v: Record<string, string> = {};
    // The supply window under test: 10 to 20 Mar 2026, India days.
    const FROM = '2026-03-10';
    const TO = '2026-03-20';
    const at = (iso: string) => new Date(iso);
    const inside = at('2026-03-15T12:00:00+05:30');

    async function page(cookie: string, query: string) {
      const res = await get(cookie, `/vendors/performance?q=${tag}${query}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return res.body as PerformancePage;
    }

    /** Every page of a query at `pageSize` 2, joined, checking each page's size and `total`. */
    async function allPages(cookie: string, query: string) {
      const first = await page(cookie, `${query}&pageSize=2`);
      const rows = [...first.items];
      const pages = Math.ceil(first.total / 2);
      for (let n = 2; n <= pages; n++) {
        const next = await page(cookie, `${query}&pageSize=2&page=${n}`);
        expect(next.total).toBe(first.total);
        expect(next.totals).toEqual(first.totals);
        rows.push(...next.items);
      }
      expect(rows).toHaveLength(first.total);
      return { rows, first };
    }

    const label = (id: string) =>
      Object.entries(v).find(([, vendorId]) => vendorId === id)?.[0];

    beforeAll(async () => {
      const client = await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa ${tag} Textiles`,
          managerId: manager.id,
          createdById: boss.id,
        },
        select: { id: true },
      });
      clientIds.push(client.id);
      const job = await prisma.requirement.create({
        data: {
          clientId: client.id,
          title: `Deepa ${tag} job`,
          createdById: manager.id,
        },
        select: { id: true },
      });
      requirementIds.push(job.id);

      const vendor = async (name: string, ownerId: string) => {
        const row = await prisma.vendor.create({
          data: {
            agencyId: BOOTSTRAP_AGENCY_ID,
            name: `Deepa ${tag} ${name}`,
            city: 'Pune',
            contactName: 'Deepa',
            contactEmail: `deepa.${tag}.${name.toLowerCase()}@example.com`,
            contactPhone: randomPhone(),
            ownerId,
            createdById: boss.id,
          },
          select: { id: true },
        });
        vendorIds.push(row.id);
        v[name] = row.id;
        return row.id;
      };
      /** A supplied candidate; `stage` puts them on the job (JOINED = placed). */
      const supply = async (
        vendorId: string,
        createdAt: Date,
        stage?: Stage,
      ) => {
        const row = await prisma.candidate.create({
          data: {
            agencyId: BOOTSTRAP_AGENCY_ID,
            name: 'Deepa',
            phone: randomPhone(),
            ownerId: manager.id,
            vendorId,
            vendorConsentAt: createdAt,
            createdAt,
          },
          select: { id: true },
        });
        candidateIds.push(row.id);
        if (stage) {
          await prisma.submission.create({
            data: {
              candidateId: row.id,
              requirementId: job.id,
              ownerId: manager.id,
              stage,
              createdAt: new Date(createdAt.getTime() + 2 * DAY),
              stageChanges: {
                create: { toStage: stage, changedById: manager.id },
              },
            },
          });
        }
      };

      // V1: 4 supplied on the window's edges, 2 placed (50%).
      const v1 = await vendor('V1', manager.id);
      await supply(v1, at('2026-03-09T23:59:59.999+05:30'), 'SCREENING'); // the day before FROM
      await supply(v1, at('2026-03-10T00:00:00.000+05:30'), 'JOINED'); // FROM's first instant
      await supply(v1, at('2026-03-20T23:59:59.999+05:30')); // TO's last instant
      await supply(v1, at('2026-03-21T00:00:00.000+05:30'), 'JOINED'); // the day after TO
      // V2: 2 supplied, 1 placed (50%, the same rate as V1: the name breaks the tie).
      const v2 = await vendor('V2', manager.id);
      await prisma.vendor.update({
        where: { id: v2 },
        data: { recruiterId: recruiter.id },
      });
      await supply(v2, inside, 'JOINED');
      await supply(v2, inside, 'SELECTED');
      // V3: 5 supplied, none placed (0%).
      const v3 = await vendor('V3', manager.id);
      for (let i = 0; i < 5; i++)
        await supply(v3, inside, i < 2 ? 'SCREENING' : undefined);
      // V4: 1 supplied, placed (100%).
      const v4 = await vendor('V4', manager.id);
      await supply(v4, inside, 'JOINED');
      // V5: nothing supplied (no success rate).
      await vendor('V5', manager.id);
      // V6: another Manager's, 3 supplied, 1 placed (33.3%).
      const v6 = await vendor('V6', otherManager.id);
      await supply(v6, inside, 'JOINED');
      await supply(v6, inside, 'INTERVIEW_SCHEDULED');
      await supply(v6, inside);
    });

    it.each([
      ['-supplied', ['V3', 'V1', 'V6', 'V2', 'V4', 'V5']],
      ['supplied', ['V5', 'V4', 'V2', 'V6', 'V1', 'V3']],
      ['-placed', ['V1', 'V2', 'V4', 'V6', 'V3', 'V5']],
      ['placed', ['V3', 'V5', 'V2', 'V4', 'V6', 'V1']],
      // No success rate (nothing supplied) is last either way; V1 and V2 tie at 50%, by name.
      ['-successPercent', ['V4', 'V1', 'V2', 'V6', 'V3', 'V5']],
      ['successPercent', ['V3', 'V6', 'V1', 'V2', 'V4', 'V5']],
    ] as const)(
      'sort=%s orders every page by the number shown, across pages',
      async (sort, expected) => {
        const { rows } = await allPages(cookies.boss, `&sort=${sort}`);
        expect(rows.map((r) => label(r.id))).toEqual(expected);
        const key = sort.replace('-', '') as
          'supplied' | 'placed' | 'successPercent';
        const shown = rows.map((r) => r[key]).filter((n) => n !== null);
        const sorted = [...shown].sort((a, b) =>
          sort.startsWith('-') ? b - a : a - b,
        );
        expect(shown).toEqual(sorted);
      },
    );

    it('the totals row is the sum of every vendor on every page, and the same on each page', async () => {
      const { rows, first } = await allPages(cookies.boss, '&sort=-supplied');
      expect(first.total).toBe(6);
      const sum = (
        key:
          | 'supplied'
          | 'submitted'
          | 'shortlisted'
          | 'selected'
          | 'placed'
          | 'jobsShared'
          | 'jobsAccepted',
      ) => rows.reduce((n, r) => n + r[key], 0);
      expect(first.totals).toMatchObject({
        supplied: sum('supplied'),
        submitted: sum('submitted'),
        shortlisted: sum('shortlisted'),
        selected: sum('selected'),
        placed: sum('placed'),
      });
      // 15 supplied, 5 placed: 33.3%. Every submission came 2 days after the supply.
      expect(first.totals).toEqual({
        supplied: 15,
        submitted: 10,
        shortlisted: 7,
        selected: 6,
        placed: 5,
        successPercent: 33.3,
        averageDaysToSubmit: 2,
        // T-2081: the jobs columns are the sum of the rows too.
        jobsShared: sum('jobsShared'),
        jobsAccepted: sum('jobsAccepted'),
      });
      // The totals equal a direct count of the candidates behind them.
      const supplied = await prisma.candidate.count({
        where: { vendorId: { in: Object.values(v) }, archivedAt: null },
      });
      expect(first.totals.supplied).toBe(supplied);
      // A page past the end has no rows but the same total and totals.
      const past = await page(cookies.boss, '&pageSize=2&page=9');
      expect(past.items).toEqual([]);
      expect(past.total).toBe(6);
      expect(past.totals).toEqual(first.totals);
    });

    it('the totals row follows the scope and the filters', async () => {
      const mine = await allPages(cookies.manager, '');
      expect(mine.rows.map((r) => label(r.id)).sort()).toEqual([
        'V1',
        'V2',
        'V3',
        'V4',
        'V5',
      ]);
      expect(mine.first.totals).toMatchObject({
        supplied: 12,
        placed: 4,
        successPercent: 33.3,
      });
      const other = await page(cookies.other, '');
      expect(other.totals).toMatchObject({ supplied: 3, placed: 1 });
      const none = await page(cookies.boss, '&status=INACTIVE');
      expect(none.totals).toEqual({
        supplied: 0,
        submitted: 0,
        shortlisted: 0,
        selected: 0,
        placed: 0,
        successPercent: null,
        averageDaysToSubmit: null,
        jobsShared: 0,
        jobsAccepted: 0,
      });
    });

    it('the supply window counts candidates supplied from the first instant of `from` to the last of `to`, India time', async () => {
      const v1 = async (query: string) => {
        const res = await page(cookies.boss, query);
        return res.items.find((r) => r.id === v.V1)!;
      };
      // Inside: FROM's first instant and TO's last; out: the instant before and the one after.
      expect(await v1(`&from=${FROM}&to=${TO}`)).toMatchObject({
        supplied: 2,
        submitted: 1,
        placed: 1,
      });
      expect((await v1(`&from=${FROM}`)).supplied).toBe(3);
      expect((await v1(`&to=${TO}`)).supplied).toBe(3);
      expect(await v1(`&from=${FROM}&to=${FROM}`)).toMatchObject({
        supplied: 1,
        placed: 1,
      });
      expect((await v1('&from=2026-03-09&to=2026-03-09')).supplied).toBe(1);
      expect((await v1('&from=2026-03-21&to=2026-03-21')).supplied).toBe(1);
      expect((await v1('&from=2026-03-22')).supplied).toBe(0);
      // The window narrows the totals and the sort too; every vendor still has a row.
      const windowed = await allPages(
        cookies.boss,
        `&from=${FROM}&to=${TO}&sort=-supplied`,
      );
      expect(windowed.first.total).toBe(6);
      expect(windowed.rows.map((r) => label(r.id))).toEqual([
        'V3',
        'V6',
        'V1',
        'V2',
        'V4',
        'V5',
      ]);
      expect(windowed.first.totals.supplied).toBe(13);
    });

    it('rejects a bad window (400) and says which date is wrong', async () => {
      const bad = async (query: string, field: string, sentence: string) => {
        const res = await get(cookies.boss, `/vendors/performance?${query}`);
        expect(res.status).toBe(400);
        expect(
          (res.body as { fields: Record<string, string[]> }).fields[field],
        ).toContain(sentence);
      };
      await bad(
        `from=${TO}&to=${FROM}`,
        'from',
        'The from date must be on or before the to date.',
      );
      await bad('from=2026-02-30', 'from', 'Enter a real from date.');
      await bad('to=20-03-2026', 'to', 'Enter the to date as YYYY-MM-DD.');
      await bad(
        'from=2026-03-10T00:00',
        'from',
        'Enter the from date as YYYY-MM-DD.',
      );
    });

    it('matches exactly the vendors of the vendors list for the same filters and caller (SQL and Prisma filters agree)', async () => {
      const ids = async (cookie: string, path: string, query: string) => {
        const res = await get(cookie, `${path}?pageSize=100&${query}`);
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        return (res.body as { items: { id: string }[] }).items
          .map((r) => r.id)
          .sort();
      };
      const v2 = await prisma.vendor.findUniqueOrThrow({
        where: { id: v.V2 },
        select: { code: true, contactPhone: true },
      });
      const queries = [
        `q=${tag}`,
        `q=${tag}%25V1`, // `%` is a wildcard in both
        `q=${tag}_V`, // so is `_`
        `q=deepa.${tag}.v3@`, // contact email
        `q=VEN-${String(v2.code).padStart(4, '0')}`, // code
        `q=${encodeURIComponent(`+91 ${v2.contactPhone}`)}`, // phone
        `q=${tag}&status=ACTIVE&ownerId=${otherManager.id}`,
        `q=${tag}&status=INACTIVE`,
        `q=${tag}&recruiterId=${recruiter.id}`, // T-2047: the mapped recruiter
        `q=${tag}&unmapped=true`, // T-2081: no recruiter
      ];
      for (const cookie of [
        cookies.boss,
        cookies.manager,
        cookies.other,
        cookies.accounts,
      ]) {
        for (const query of queries) {
          expect(
            await ids(cookie, '/vendors/performance', query),
            query,
          ).toEqual(await ids(cookie, '/vendors', query));
        }
      }
      // Not vacuous: the email finds V3, the code V2, the phone V2.
      expect(
        await ids(cookies.boss, '/vendors/performance', queries[3]),
      ).toEqual([v.V3]);
      expect(
        await ids(cookies.boss, '/vendors/performance', queries[4]),
      ).toEqual([v.V2]);
      expect(
        await ids(cookies.boss, '/vendors/performance', queries[5]),
      ).toEqual([v.V2]);
    });
  });
});
