import { INestApplication } from '@nestjs/common';
import { ROLES, type Stage } from '@fa/shared';
import request from 'supertest';
import { indiaDay, toDbDate } from './../src/common/date-only.js';
import type {
  RecruiterConversionResponse,
  RecruiterConversionRow,
} from './../src/dashboard/dto/recruiter-conversion.response.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteOwnAgency,
  sessionFor,
  useOwnAgency,
  userIds,
} from './helpers.js';

/**
 * The Owner and Manager dashboard's recruiter-wise conversion card (T-2152, Excel ORG-007): per recruiter in the
 * caller's people scope, live submissions they work inside the caller's submission scope, then reached a shortlist,
 * reached a selection and at Joined now. The file has its own agency so the Owner's rows are exactly its own.
 */
describe('Dashboard recruiter conversion (e2e, T-2152)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  const candidateIds: string[] = [];
  const clientIds: string[] = [];
  let boss: TestUser;
  let managerA: TestUser;
  let managerB: TestUser;
  let tl: TestUser;
  let accounts: TestUser;
  let recruiterA: TestUser;
  let recruiterTeam: TestUser;
  let recruiterB: TestUser;
  let idle: TestUser;
  let clientA: string;
  let clientB: string;

  async function get(user: TestUser) {
    return request(app.getHttpServer())
      .get('/api/v1/dashboard/recruiter-conversion')
      .set('Cookie', await sessionFor(user));
  }

  async function client(managerId: string) {
    const c = await prisma.client.create({
      data: {
        agencyId,
        name: 'Deepa Textiles',
        managerId,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientIds.push(c.id);
    return c.id;
  }

  /** One candidate and job per call, a live submission at `stage`, with `through` written to the stage log. */
  async function submit(
    owner: TestUser,
    clientId: string,
    stage: Stage,
    options: { through?: Stage[]; archived?: boolean } = {},
  ) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId,
        name: 'Deepa candidate',
        phone: `9${Math.floor(Math.random() * 1e9)
          .toString()
          .padStart(9, '0')}`,
        ownerId: owner.id,
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    const req = await prisma.requirement.create({
      data: { clientId, title: 'Deepa job', openings: 3, createdById: boss.id },
      select: { id: true },
    });
    let from: Stage = 'INTERESTED';
    await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId: req.id,
        ownerId: owner.id,
        stage,
        archivedAt: options.archived ? new Date() : null,
        ...(stage === 'JOINED' && {
          joining: {
            create: {
              joiningDate: toDbDate(indiaDay(new Date())),
              createdById: boss.id,
            },
          },
        }),
        stageChanges: {
          create: (options.through ?? []).map((toStage) => {
            const row = { fromStage: from, toStage, changedById: boss.id };
            from = toStage;
            return row;
          }),
        },
      },
    });
  }

  const rowOf = (body: RecruiterConversionResponse, user: TestUser) =>
    body.items.find((i) => i.recruiterId === user.id);

  const counts = (row: RecruiterConversionRow | undefined) =>
    row && {
      submitted: row.submitted,
      shortlisted: row.shortlisted,
      selected: row.selected,
      joined: row.joined,
    };

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = await useOwnAgency();
    boss = await createDeepa('BOSS');
    managerA = await createDeepa('MANAGER', boss.id);
    managerB = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', managerA.id);
    recruiterA = await createDeepa('RECRUITER', managerA.id);
    tl = await createDeepa('TL', managerA.id);
    recruiterTeam = await createDeepa('RECRUITER', tl.id);
    recruiterB = await createDeepa('RECRUITER', managerB.id);
    idle = await createDeepa('RECRUITER', managerA.id);
    await createDeepa('RECRUITER', managerA.id, { archivedAt: new Date() });
    clientA = await client(managerA.id);
    clientB = await client(managerB.id);

    // Recruiter A on Manager A's client: one of each step, a shortlisted one that dropped, and an archived one.
    await submit(recruiterA, clientA, 'INTERESTED');
    await submit(recruiterA, clientA, 'INTERVIEW_SCHEDULED', {
      through: ['INTERVIEW_SCHEDULED'],
    });
    await submit(recruiterA, clientA, 'DROPPED', {
      through: ['INTERVIEW_SCHEDULED', 'SELECTED', 'DROPPED'],
    });
    await submit(recruiterA, clientA, 'JOINED', {
      through: ['INTERVIEW_SCHEDULED', 'SELECTED', 'JOINED'],
    });
    await submit(recruiterA, clientA, 'JOINED', { archived: true });
    // Recruiter A on Manager B's client: outside Manager A's submission scope.
    await submit(recruiterA, clientB, 'SELECTED', { through: ['SELECTED'] });
    // A TL's recruiter on Manager A's client, and Manager B's recruiter on both clients.
    await submit(recruiterTeam, clientA, 'INTERVIEW_COMPLETED');
    await submit(recruiterB, clientA, 'JOINED');
    await submit(recruiterB, clientB, 'INTERESTED');
  });

  afterAll(async () => {
    const own = { submission: { candidateId: { in: candidateIds } } };
    await prisma.joining.deleteMany({ where: own });
    await prisma.submissionStageChange.deleteMany({ where: own });
    await prisma.submission.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.requirement.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteOwnAgency(prisma);
    await app.close();
  });

  it("a Manager sees every recruiter working their clients, their own idle ones, and only their clients' submissions", async () => {
    const res = await get(managerA);
    expect(res.status).toBe(200);
    const body = res.body as RecruiterConversionResponse;
    expect(body.truncated).toBe(false);
    expect(body.items.map((i) => i.recruiterId).sort()).toEqual(
      [recruiterA.id, recruiterTeam.id, idle.id, recruiterB.id].sort(),
    );
    // Shortlisted and selected count the dropped one; the archived one and the other manager's client never count.
    expect(counts(rowOf(body, recruiterA))).toEqual({
      submitted: 4,
      shortlisted: 3,
      selected: 2,
      joined: 1,
    });
    expect(counts(rowOf(body, recruiterTeam))).toEqual({
      submitted: 1,
      shortlisted: 1,
      selected: 0,
      joined: 0,
    });
    expect(counts(rowOf(body, idle))).toEqual({
      submitted: 0,
      shortlisted: 0,
      selected: 0,
      joined: 0,
    });
    // Manager B's recruiter counts on Manager A's client, so the card adds up like the vendor funnel; not clientB.
    expect(counts(rowOf(body, recruiterB))).toEqual({
      submitted: 1,
      shortlisted: 1,
      selected: 1,
      joined: 1,
    });
  });

  it("the other Manager sees each recruiter's submissions on their own client only", async () => {
    const body = (await get(managerB)).body as RecruiterConversionResponse;
    expect(body.items.map((i) => i.recruiterId).sort()).toEqual(
      [recruiterA.id, recruiterB.id].sort(),
    );
    expect(counts(rowOf(body, recruiterB))).toEqual({
      submitted: 1,
      shortlisted: 0,
      selected: 0,
      joined: 0,
    });
    expect(counts(rowOf(body, recruiterA))).toEqual({
      submitted: 1,
      shortlisted: 1,
      selected: 1,
      joined: 0,
    });
  });

  it("a Manager's rows add up to the live submissions on their clients", async () => {
    const body = (await get(managerA)).body as RecruiterConversionResponse;
    const total = body.items.reduce((sum, i) => sum + i.submitted, 0);
    const direct = await prisma.submission.count({
      where: {
        archivedAt: null,
        candidate: { archivedAt: null },
        owner: { role: 'RECRUITER', archivedAt: null },
        requirement: { archivedAt: null, client: { managerId: managerA.id } },
      },
    });
    expect(total).toBe(direct);
  });

  it("the Owner sees every active recruiter of the agency and every client's submissions", async () => {
    const body = (await get(boss)).body as RecruiterConversionResponse;
    expect(body.items).toHaveLength(4);
    expect(counts(rowOf(body, recruiterA))).toEqual({
      submitted: 5,
      shortlisted: 4,
      selected: 3,
      joined: 1,
    });
    expect(counts(rowOf(body, recruiterB))).toEqual({
      submitted: 2,
      shortlisted: 1,
      selected: 1,
      joined: 1,
    });
  });

  it("submitted equals the recruiter's live submissions on the Manager's clients", async () => {
    const body = (await get(managerA)).body as RecruiterConversionResponse;
    const direct = await prisma.submission.count({
      where: {
        ownerId: recruiterA.id,
        archivedAt: null,
        candidate: { archivedAt: null },
        requirement: { archivedAt: null, client: { managerId: managerA.id } },
      },
    });
    expect(rowOf(body, recruiterA)?.submitted).toBe(direct);
  });

  it('is refused to a Team Lead, a Recruiter and Accounts', async () => {
    for (const user of [tl, recruiterA, accounts]) {
      expect((await get(user)).status).toBe(403);
    }
  });
});
