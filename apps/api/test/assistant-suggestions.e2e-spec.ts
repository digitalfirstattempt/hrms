import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import type Anthropic from '@anthropic-ai/sdk';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import {
  ASSISTANT_MODEL,
  type AssistantModel,
  type AssistantRequest,
} from './../src/assistant/assistant-model.js';
import { SuggestionsService } from './../src/assistant/suggestions.service.js';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  aiOnAppSettings,
  sessionFor,
  userIds,
} from './helpers.js';

/**
 * AI daily suggestions and team reports (T-810). The model is a script, so no test calls the
 * provider; the roles, the throttle, the scope queries and the database are real. Acceptance:
 * without the key both say so; with a scripted model Owner, Manager and Team Lead get suggestions
 * and a report scoped to their data; Recruiter and Accounts get 403; status, success, cache and
 * provider error are covered.
 */
describe('AI suggestions and team report (e2e, T-810)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const people = {} as Record<Role, TestUser>;
  let otherManager: TestUser;
  const candidateIds: string[] = [];
  const requirementIds: string[] = [];
  const clientIds: string[] = [];
  const today = indiaDay(new Date());

  const requests: AssistantRequest[] = [];
  const done = (text: string) =>
    ({
      content: [{ type: 'text', text }],
      stop_reason: 'end_turn',
    }) as unknown as Anthropic.Message;
  let answer: (r: AssistantRequest) => Promise<Anthropic.Message> = () =>
    Promise.resolve(
      done('- Move the stale submission.\n- Prepare for the interview.'),
    );
  const model: AssistantModel = {
    enabled: true,
    create: (r) => {
      requests.push(r);
      return answer(r);
    },
  };

  const suggestions = async (user: TestUser) =>
    request(app.getHttpServer())
      .get('/api/v1/assistant/suggestions')
      .set('Cookie', await sessionFor(user));

  const report = async (user: TestUser, body: unknown = { period: 'WEEK' }) =>
    request(app.getHttpServer())
      .post('/api/v1/assistant/team-report')
      .set('X-Requested-With', 'fetch')
      .set('Cookie', await sessionFor(user))
      .send(body as object);

  /** The JSON the model was given in its last request. */
  const given = () =>
    JSON.parse(String(requests.at(-1)?.messages.at(-1)?.content)) as Record<
      string,
      unknown
    >;

  const padded = (prefix: string, code: number) =>
    `${prefix}-${String(code).padStart(4, '0')}`;

  let staleCandidate: { id: string; code: number };
  let emptyJob: { code: number };

  /**
   * Owner > Manager > TL > Recruiter, a second Manager, Accounts.
   * The Manager's client has two open jobs: one with no candidate (assigned to the Recruiter), one
   * with a stale submission of the Recruiter's, an interview today and an overdue follow-up. The
   * other Manager's client has one open job with no candidate: not in the Manager's or TL's scope.
   */
  async function fixture() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    Object.assign(people, {
      BOSS: boss,
      MANAGER: manager,
      TL: tl,
      RECRUITER: recruiter,
      ACCOUNTS: accounts,
    });

    const client = async (managerId: string) => {
      const row = await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa ${run} ${clientIds.length}`,
          managerId,
          createdById: boss.id,
        },
        select: { id: true },
      });
      clientIds.push(row.id);
      return row.id;
    };
    const job = async (clientId: string, title: string, assignee?: string) => {
      const row = await prisma.requirement.create({
        data: {
          clientId,
          title: `Deepa ${run} ${title}`,
          createdById: boss.id,
          ...(assignee && {
            assignments: {
              create: { userId: assignee, assignedById: boss.id },
            },
          }),
        },
        select: { id: true, code: true },
      });
      requirementIds.push(row.id);
      return row;
    };
    const mine = await client(manager.id);
    const theirs = await client(otherManager.id);
    emptyJob = await job(mine, 'Empty', recruiter.id);
    const busyJob = await job(mine, 'Busy', recruiter.id);
    await job(theirs, 'Elsewhere');

    staleCandidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} stale`,
        phone: `9${Math.floor(Math.random() * 1e9)
          .toString()
          .padStart(9, '0')}`,
        email: `stale.${run}@example.test`,
        ownerId: recruiter.id,
      },
      select: { id: true, code: true },
    });
    candidateIds.push(staleCandidate.id);
    const submission = await prisma.submission.create({
      data: {
        candidateId: staleCandidate.id,
        requirementId: busyJob.id,
        ownerId: recruiter.id,
        stage: 'SCREENING',
        // Ten days without a move.
        updatedAt: new Date(Date.now() - 10 * 86_400_000),
      },
      select: { id: true },
    });
    await prisma.interview.create({
      data: {
        submissionId: submission.id,
        scheduledAt: new Date(),
        createdById: recruiter.id,
      },
    });
    await prisma.task.create({
      data: {
        kind: 'FOLLOW_UP',
        title: `Call back ${run}`,
        dueDate: toDbDate(addDays(today, -1)),
        assigneeId: recruiter.id,
        createdById: recruiter.id,
        candidateId: staleCandidate.id,
      },
    });
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp({
      overrides: [
        { provide: ASSISTANT_MODEL, useValue: model },
        // The limit is the default of 20, whatever another spec has set in the shared database.
        aiOnAppSettings,
      ],
    }));
    await fixture();
  });

  afterAll(async () => {
    await prisma.task.deleteMany({ where: { title: `Call back ${run}` } });
    const own = { submission: { candidateId: { in: candidateIds } } };
    await prisma.interview.deleteMany({ where: own });
    await prisma.submissionStageChange.deleteMany({ where: own });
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
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  beforeEach(() => {
    // Each test starts on a day with nothing written yet.
    (
      app.get(SuggestionsService) as unknown as { cache: Map<string, unknown> }
    ).cache.clear();
    requests.length = 0;
    model.enabled = true;
    answer = () =>
      Promise.resolve(
        done('- Move the stale submission.\n- Prepare for the interview.'),
      );
  });

  describe('access', () => {
    it('needs a session', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/assistant/suggestions')
        .expect(401);
      await request(app.getHttpServer())
        .post('/api/v1/assistant/team-report')
        .set('X-Requested-With', 'fetch')
        .send({ period: 'WEEK' })
        .expect(401);
    });

    it.each(['RECRUITER', 'ACCOUNTS'] as const)(
      '%s gets 403 on both routes and nothing is sent',
      async (role) => {
        expect((await suggestions(people[role])).status).toBe(403);
        expect((await report(people[role])).status).toBe(403);
        expect(requests).toHaveLength(0);
      },
    );

    it.each(['BOSS', 'MANAGER', 'TL'] as const)(
      '%s gets suggestions and a report',
      async (role) => {
        const s = await suggestions(people[role]);
        expect(s.status).toBe(200);
        expect(s.body).toMatchObject({
          day: today,
          items: ['Move the stale submission.', 'Prepare for the interview.'],
        });
        const r = await report(people[role], { period: 'MONTH' });
        expect(r.status).toBe(201);
        expect(r.body).toMatchObject({
          period: 'MONTH',
          report: expect.any(String) as string,
        });
      },
    );
  });

  describe('without a key (T-1910)', () => {
    it('writes both from rules, from the same counts, and sends nothing', async () => {
      model.enabled = false;
      const s = await suggestions(people.MANAGER);
      expect(s.status).toBe(200);
      const body = s.body as { source: string; items: string[] };
      expect(body.source).toBe('RULES');
      expect(body.items.length).toBeGreaterThan(0);
      const r = await report(people.MANAGER);
      expect(r.status).toBe(201);
      const text = r.body as { source: string; report: string };
      expect(text.source).toBe('RULES');
      expect(text.report).toContain('submissions');
      expect(requests).toHaveLength(0);
    });
  });

  describe('suggestions', () => {
    it("gives the model counts and codes from the Manager's own scope, and no name, phone or email", async () => {
      await suggestions(people.MANAGER);
      expect(requests).toHaveLength(1);
      const facts = given();
      expect(facts).toMatchObject({
        today,
        staleSubmissions: {
          count: 1,
          candidateCodes: [padded('CAND', staleCandidate.code)],
        },
        interviewsLeftToday: 1,
        overdueFollowUps: 1,
        openRequirementsWithNoCandidate: {
          count: 1,
          codes: [padded('REQ', emptyJob.code)],
        },
      });
      const sent = JSON.stringify(requests);
      expect(sent).not.toContain(run);
      expect(sent).not.toContain('example.test');
      expect(requests[0]?.tools).toBeUndefined();
    });

    it("scopes: the Team Lead sees the team's numbers, the other Manager only their own job", async () => {
      await suggestions(people.TL);
      expect(given()).toMatchObject({
        staleSubmissions: { count: 1 },
        interviewsLeftToday: 1,
        overdueFollowUps: 1,
        openRequirementsWithNoCandidate: { count: 1 },
      });
      // Another Manager: no submissions, one open job with no candidate. Only that job's code can be there.
      await suggestions(otherManager);
      expect(given()).toMatchObject({
        staleSubmissions: { count: 0 },
        interviewsLeftToday: 0,
        overdueFollowUps: 0,
        openRequirementsWithNoCandidate: { count: 1 },
      });
    });

    it('lets the Owner see at least everything the Manager sees', async () => {
      await suggestions(people.BOSS);
      const facts = given() as {
        staleSubmissions: { count: number };
        openRequirementsWithNoCandidate: { count: number };
      };
      expect(facts.staleSubmissions.count).toBeGreaterThanOrEqual(1);
      expect(
        facts.openRequirementsWithNoCandidate.count,
      ).toBeGreaterThanOrEqual(2);
    });

    it('is written once a day: the second request is the same body and costs nothing', async () => {
      const first = await suggestions(people.MANAGER);
      const second = await suggestions(people.MANAGER);
      expect(requests).toHaveLength(1);
      expect(second.body).toEqual(first.body);
    });

    it('answers 502 with a sentence when the provider fails, and tries again next time', async () => {
      answer = () => Promise.reject(new Error('secret echo of the request'));
      const failed = await suggestions(people.TL);
      expect(failed.status).toBe(502);
      expect(JSON.stringify(failed.body)).not.toContain('secret');
      answer = () => Promise.resolve(done('- Try again.'));
      const retry = await suggestions(people.TL);
      expect(retry.status).toBe(200);
      expect(retry.body).toMatchObject({ items: ['Try again.'] });
    });
  });

  describe('team report', () => {
    it("gives the model this week against the week before, for the Manager's scope only", async () => {
      answer = () => Promise.resolve(done('Submissions are 1 this week.'));
      const res = await report(people.MANAGER);
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        period: 'WEEK',
        to: today,
        report: 'Submissions are 1 this week.',
      });
      const facts = given() as {
        periodName: string;
        window: { from: string; to: string };
        counts: { submissions: number; joinings: number };
        previousCounts: { submissions: number };
      };
      expect(facts.periodName).toBe('This week');
      expect(facts.window.to).toBe(today);
      expect(facts.counts.submissions).toBe(1);
      expect(facts.counts.joinings).toBe(0);
      expect(facts.previousCounts.submissions).toBe(0);
      const sent = JSON.stringify(requests);
      expect(sent).not.toContain(run);
      expect(sent).not.toContain('example.test');
    });

    it('scopes the numbers to the caller: the other Manager has none of them', async () => {
      await report(otherManager, { period: 'MONTH' });
      expect(given()).toMatchObject({
        periodName: 'This month',
        counts: { submissions: 0, interviews: 0 },
      });
    });

    it('is not kept: each request asks the model', async () => {
      await report(people.TL);
      await report(people.TL);
      expect(requests).toHaveLength(2);
    });

    it('validates the period', async () => {
      for (const body of [
        {},
        { period: 'YEAR' },
        { period: 'week' },
        { period: 'WEEK', userId: 'x' },
      ]) {
        expect((await report(people.MANAGER, body)).status).toBe(400);
      }
      expect(requests).toHaveLength(0);
    });

    it('answers 502 with a sentence when the provider fails', async () => {
      answer = () => Promise.reject(new Error('secret echo of the request'));
      const failed = await report(people.TL);
      expect(failed.status).toBe(502);
      expect(JSON.stringify(failed.body)).not.toContain('secret');
    });

    it('needs the X-Requested-With header', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/assistant/team-report')
        .set('Cookie', await sessionFor(people.MANAGER))
        .send({ period: 'WEEK' })
        .expect(403);
    });
  });
});
