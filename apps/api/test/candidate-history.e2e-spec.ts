import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  type TestUser,
} from './helpers.js';

const randomPhone = () =>
  `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;

type HistoryItem = {
  createdAt: string;
  submissionId: string;
  fromStage: string | null;
  toStage: string;
  note: string | null;
  changedBy: { id: string };
  requirement: { title: string; client: { name: string } };
  approvedRequest: { requestedBy: { id: string } } | null;
};

// T-809 (F-028): the candidate profile's History and Interviews tabs read the stage log, approved
// requests and interviews of one candidate, through the callers' data scope.
describe('Candidate history and interviews (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const otherTl = await createDeepa('TL', manager.id);
    const otherRec = await createDeepa('RECRUITER', otherTl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        managerId: manager.id,
        createdById: boss.id,
      },
    });
    const requirements = [];
    for (const title of ['Telecaller', 'Sales executive']) {
      requirements.push(
        await prisma.requirement.create({
          data: {
            clientId: client.id,
            title: `${title} ${randomUUID().slice(0, 8)}`,
            createdById: manager.id,
          },
        }),
      );
    }
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: randomPhone(),
        ownerId: rec.id,
      },
    });
    return {
      boss,
      manager,
      tl,
      rec,
      otherTl,
      otherRec,
      accounts,
      requirements,
      candidate,
    };
  }

  const submit = (
    owner: TestUser,
    candidateId: string,
    requirementId: string,
  ) =>
    prisma.submission.create({
      data: {
        candidateId,
        requirementId,
        ownerId: owner.id,
        stageChanges: {
          create: { toStage: 'INTERESTED', changedById: owner.id },
        },
      },
    });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.interviewChange.deleteMany({
      where: { interview: { submission: mine } },
    });
    await prisma.interview.deleteMany({ where: { submission: mine } });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.stageRequestStatusChange.deleteMany({
      where: { request: { submission: mine } },
    });
    await prisma.stageChangeRequest.deleteMany({ where: { submission: mine } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: mine },
    });
    await prisma.submission.deleteMany({ where: mine });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.requirement.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.client.deleteMany({ where: { managerId: { in: userIds } } });
    // Lowest rung first: reportsToId restricts deletes.
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('GET /candidates/:id/history', () => {
    it('lists the stage log of every submission newest first, marks the approved request, and leaves a direct move unmarked (acceptance)', async () => {
      const { rec, tl, candidate, requirements } = await org();
      const [first, second] = await Promise.all(
        requirements.map((r) => submit(rec, candidate.id, r.id)),
      );
      const recCookie = await sessionFor(rec);
      const tlCookie = await sessionFor(tl);
      await post(recCookie, `/submissions/${first.id}/move`, {
        stage: 'SCREENING',
        note: 'Screened.',
      }).expect(200);
      const asked = await post(recCookie, '/stage-change-requests', {
        submissionId: first.id,
        stage: 'SELECTED',
        note: 'Client said yes.',
      });
      expect(asked.status).toBe(201);
      await post(tlCookie, `/stage-change-requests/${asked.body.id}/approve`, {
        note: 'Good.',
      }).expect(200);
      await post(recCookie, `/submissions/${second.id}/move`, {
        stage: 'SCREENING',
      }).expect(200);

      const res = await get(recCookie, `/candidates/${candidate.id}/history`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ total: 5, page: 1 });
      const items = res.body.items as HistoryItem[];
      const times = items.map((i) => Date.parse(i.createdAt));
      expect(times).toEqual([...times].sort((a, b) => b - a));
      const approved = items.filter((i) => i.approvedRequest);
      expect(approved).toHaveLength(1);
      expect(approved[0]).toMatchObject({
        submissionId: first.id,
        fromStage: 'SCREENING',
        toStage: 'SELECTED',
        changedBy: { id: tl.id },
        approvedRequest: { requestedBy: { id: rec.id } },
      });
      expect(approved[0].note).toMatch(/^Approved request from/);
      const direct = items.find(
        (i) => i.submissionId === first.id && i.toStage === 'SCREENING',
      );
      expect(direct?.approvedRequest).toBeNull();
      expect(direct?.changedBy.id).toBe(rec.id);
      expect(items.filter((i) => i.fromStage === null)).toHaveLength(2);
      expect(items[0].requirement.client.name).toMatch(/^Deepa Textiles/);
    });

    it('a move whose request was rejected is never marked approved', async () => {
      const { rec, tl, candidate, requirements } = await org();
      const sub = await submit(rec, candidate.id, requirements[0].id);
      const recCookie = await sessionFor(rec);
      const asked = await post(recCookie, '/stage-change-requests', {
        submissionId: sub.id,
        stage: 'DROPPED',
      });
      await post(
        await sessionFor(tl),
        `/stage-change-requests/${asked.body.id}/reject`,
        { note: 'No.' },
      ).expect(200);
      const res = await get(recCookie, `/candidates/${candidate.id}/history`);
      expect(res.body.total).toBe(1);
      expect(res.body.items[0].approvedRequest).toBeNull();
    });

    it('follows scope: the owner’s recruiter, their TL, the Manager and the Owner read it; another team’s recruiter and TL get 404; Accounts 403', async () => {
      const { boss, manager, tl, rec, candidate, requirements, ...rest } =
        await org();
      await submit(rec, candidate.id, requirements[0].id);
      const path = `/candidates/${candidate.id}/history`;
      for (const user of [rec, tl, manager, boss]) {
        const res = await get(await sessionFor(user), path);
        expect(res.status).toBe(200);
        expect(res.body.total).toBe(1);
      }
      for (const user of [rest.otherRec, rest.otherTl]) {
        expect((await get(await sessionFor(user), path)).status).toBe(404);
      }
      expect((await get(await sessionFor(rest.accounts), path)).status).toBe(
        403,
      );
    });

    it('shows a recruiter only the submissions in their own scope', async () => {
      const { rec, otherRec, tl, candidate, requirements } = await org();
      await submit(rec, candidate.id, requirements[0].id);
      await submit(otherRec, candidate.id, requirements[1].id);
      const path = `/candidates/${candidate.id}/history`;
      expect((await get(await sessionFor(rec), path)).body.total).toBe(1);
      // The TL leads `rec` only; the other submission belongs to another team.
      expect((await get(await sessionFor(tl), path)).body.total).toBe(1);
    });

    it('keeps the history of an archived candidate readable, an unknown id is 404 and a malformed one 400, and it pages on the server', async () => {
      const { rec, candidate, requirements } = await org();
      const sub = await submit(rec, candidate.id, requirements[0].id);
      const cookie = await sessionFor(rec);
      for (const stage of ['SCREENING', 'CV_SUBMITTED']) {
        await post(cookie, `/submissions/${sub.id}/move`, { stage }).expect(
          200,
        );
      }
      await prisma.candidate.update({
        where: { id: candidate.id },
        data: { archivedAt: new Date() },
      });
      const path = `/candidates/${candidate.id}/history`;
      expect((await get(cookie, path)).body.total).toBe(3);
      const page = await get(cookie, `${path}?page=2&pageSize=2`);
      expect(page.body).toMatchObject({ total: 3, page: 2, pageSize: 2 });
      expect(page.body.items).toHaveLength(1);
      expect(
        (
          await get(
            cookie,
            '/candidates/00000000-0000-4000-8000-000000000000/history',
          )
        ).status,
      ).toBe(404);
      expect((await get(cookie, '/candidates/nope/history')).status).toBe(400);
    });
  });

  describe('GET /interviews?candidateId=', () => {
    it('lists the candidate’s interviews across submissions and nobody else’s, inside the caller’s scope', async () => {
      const { rec, otherRec, tl, otherTl, candidate, requirements } =
        await org();
      const mine = await submit(rec, candidate.id, requirements[0].id);
      const second = await submit(rec, candidate.id, requirements[1].id);
      const elsewhere = await prisma.candidate.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: 'Deepa',
          phone: randomPhone(),
          ownerId: rec.id,
        },
      });
      const other = await submit(rec, elsewhere.id, requirements[0].id);
      const at = (hours: number) => new Date(Date.now() + hours * 3_600_000);
      for (const [submissionId, round, scheduledAt] of [
        [mine.id, 1, at(24)],
        [second.id, 1, at(48)],
        [other.id, 1, at(72)],
      ] as const) {
        await prisma.interview.create({
          data: { submissionId, round, scheduledAt, createdById: rec.id },
        });
      }
      const query = `/interviews?candidateId=${candidate.id}`;
      const res = await get(await sessionFor(rec), query);
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(2);
      expect(
        res.body.items.map(
          (i: { submission: { id: string } }) => i.submission.id,
        ),
      ).toEqual(expect.arrayContaining([mine.id, second.id]));
      expect((await get(await sessionFor(tl), query)).body.total).toBe(2);
      expect((await get(await sessionFor(otherRec), query)).body.total).toBe(0);
      expect((await get(await sessionFor(otherTl), query)).body.total).toBe(0);
      expect(
        (await get(await sessionFor(rec), '/interviews?candidateId=nope'))
          .status,
      ).toBe(400);
    });
  });
});
