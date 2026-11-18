import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  logInterested,
  sessionFor,
  userIds,
} from './helpers.js';

type Question = {
  id: string;
  text: string;
  type: string;
  mandatory: boolean;
  knockout?: boolean;
  expectedYes?: boolean | null;
  minNumber?: number | null;
  score?: number;
};

// T-888 (F-155, D-161): job-specific pre-screening questions, mandatory answers, scores and knockouts.
describe('Pre-screening questions (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const send = (
    method: 'post' | 'patch',
    cookie: string,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  /** An Owner, a Manager with one client and a requirement, a TL and a Recruiter on it, and an outside Recruiter. */
  async function branch() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const otherRec = await createDeepa('RECRUITER', manager.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${randomUUID().slice(0, 8)} Textiles`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: `Telecaller ${randomUUID().slice(0, 8)}`,
        createdById: manager.id,
        assignments: {
          create: [
            { userId: rec.id, assignedById: manager.id },
            { userId: tl.id, assignedById: manager.id },
          ],
        },
      },
      select: { id: true },
    });
    return {
      requirement,
      managerCookie: await sessionFor(manager),
      bossCookie: await sessionFor(boss),
      tlCookie: await sessionFor(tl),
      recCookie: await sessionFor(rec),
      otherCookie: await sessionFor(otherRec),
    };
  }

  async function addQuestion(
    cookie: string,
    requirementId: string,
    body: object,
  ) {
    const res = await send(
      'post',
      cookie,
      `/requirements/${requirementId}/prescreen-questions`,
      body,
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Question;
  }

  async function addCandidate(cookie: string) {
    const res = await send('post', cookie, '/candidates', {
      name: `Deepa ${randomUUID().slice(0, 8)}`,
      phone: `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    await logInterested(prisma, res.body.id);
    return res.body as { id: string };
  }

  const submit = async (
    cookie: string,
    requirementId: string,
    answers?: { questionId: string; answer: string }[],
  ) => {
    const candidate = await addCandidate(cookie);
    return send('post', cookie, '/submissions', {
      candidateId: candidate.id,
      requirementId,
      answers,
    });
  };

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.prescreenAnswer.deleteMany({ where: { submission: mine } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: mine },
    });
    await prisma.submission.deleteMany({ where: mine });
    await prisma.candidateContact.deleteMany({
      where: { candidate: { ownerId: { in: userIds } } },
    });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.prescreenQuestion.deleteMany({
      where: { requirement: { createdById: { in: userIds } } },
    });
    await prisma.requirementAssignment.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.requirement.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.client.deleteMany({ where: { managerId: { in: userIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('questions', () => {
    it('the Owner and a Manager add, edit and archive; the key is hidden from a Recruiter', async () => {
      const { requirement, managerCookie, bossCookie, tlCookie, recCookie } =
        await branch();
      const q = await addQuestion(managerCookie, requirement.id, {
        text: 'Can you work night shifts?',
        type: 'YES_NO',
        mandatory: true,
        knockout: true,
        expectedYes: true,
        score: 20,
      });
      expect(q).toMatchObject({
        text: 'Can you work night shifts?',
        mandatory: true,
        knockout: true,
        expectedYes: true,
        score: 20,
      });
      const path = `/requirements/${requirement.id}/prescreen-questions`;

      const asTl = await get(tlCookie, path).expect(200);
      expect(asTl.body.items[0]).toMatchObject({ id: q.id, expectedYes: true });
      const asRec = await get(recCookie, path).expect(200);
      expect(asRec.body.total).toBe(1);
      expect(asRec.body.items[0]).toEqual({
        id: q.id,
        text: 'Can you work night shifts?',
        type: 'YES_NO',
        mandatory: true,
      });

      const edited = await send('patch', bossCookie, `${path}/${q.id}`, {
        score: 30,
      }).expect(200);
      expect(edited.body).toMatchObject({ score: 30, expectedYes: true });
      // Clearing the expected answer while it still carries points or a knockout is refused.
      const bad = await send('patch', bossCookie, `${path}/${q.id}`, {
        expectedYes: null,
      }).expect(400);
      expect(bad.body.message).toMatch(/earns the score/i);
      const cleared = await send('patch', bossCookie, `${path}/${q.id}`, {
        expectedYes: null,
        score: 0,
        knockout: false,
      }).expect(200);
      expect(cleared.body).toMatchObject({ expectedYes: null, score: 0 });

      await send('post', managerCookie, `${path}/${q.id}/archive`).expect(200);
      expect((await get(managerCookie, path).expect(200)).body.total).toBe(0);
      await send('post', managerCookie, `${path}/${q.id}/archive`).expect(404);
    });

    it('refuses writes by a TL or Recruiter (403), strangers (404) and bad shapes (400)', async () => {
      const { requirement, managerCookie, tlCookie, recCookie, otherCookie } =
        await branch();
      const path = `/requirements/${requirement.id}/prescreen-questions`;
      const body = { text: 'Own laptop?', type: 'YES_NO' };
      await send('post', tlCookie, path, body).expect(403);
      await send('post', recCookie, path, body).expect(403);
      await get(otherCookie, path).expect(404);
      await send('post', managerCookie, path, {
        text: '',
        type: 'YES_NO',
      }).expect(400);
      await send('post', managerCookie, path, {
        text: 'x',
        type: 'DATE',
      }).expect(400);
      // A minimum on a yes or no question, and a knockout with nothing to meet.
      await send('post', managerCookie, path, {
        text: 'x',
        type: 'YES_NO',
        minNumber: 2,
      }).expect(400);
      await send('post', managerCookie, path, {
        text: 'x',
        type: 'TEXT',
        mandatory: true,
        knockout: true,
      }).expect(400);
      await send('post', managerCookie, path, {
        text: 'x',
        type: 'NUMBER',
        score: 101,
      }).expect(400);
      await send(
        'post',
        managerCookie,
        `/requirements/${randomUUID()}/prescreen-questions`,
        body,
      ).expect(404);
    });

    it('caps live questions on one requirement', async () => {
      const { requirement, managerCookie } = await branch();
      for (let i = 0; i < 20; i += 1) {
        await addQuestion(managerCookie, requirement.id, {
          text: `Question ${i}`,
          type: 'TEXT',
        });
      }
      const res = await send(
        'post',
        managerCookie,
        `/requirements/${requirement.id}/prescreen-questions`,
        { text: 'One too many', type: 'TEXT' },
      ).expect(400);
      expect(res.body.message).toMatch(/at most 20/);
    });
  });

  describe('POST /submissions with questions', () => {
    it('saves answers, scores them and shows the total', async () => {
      const { requirement, managerCookie, recCookie, tlCookie, otherCookie } =
        await branch();
      const shifts = await addQuestion(managerCookie, requirement.id, {
        text: 'Night shifts?',
        type: 'YES_NO',
        mandatory: true,
        expectedYes: true,
        score: 10,
      });
      const years = await addQuestion(managerCookie, requirement.id, {
        text: 'Years of experience?',
        type: 'NUMBER',
        mandatory: true,
        minNumber: 2,
        score: 40,
      });
      const note = await addQuestion(managerCookie, requirement.id, {
        text: 'Anything else?',
        type: 'TEXT',
      });

      const res = await submit(recCookie, requirement.id, [
        { questionId: shifts.id, answer: 'no' },
        { questionId: years.id, answer: '3' },
      ]);
      expect(res.status, JSON.stringify(res.body)).toBe(201);

      const sheet = await get(
        tlCookie,
        `/submissions/${res.body.id}/prescreen`,
      ).expect(200);
      expect(sheet.body.score).toBe(40);
      expect(sheet.body.maxScore).toBe(50);
      // A Recruiter sees what they answered, never how it was scored.
      const asRec = await get(
        recCookie,
        `/submissions/${res.body.id}/prescreen`,
      ).expect(200);
      expect(asRec.body).toEqual({
        answers: [
          { questionId: shifts.id, question: 'Night shifts?', answer: 'NO' },
          {
            questionId: years.id,
            question: 'Years of experience?',
            answer: '3',
          },
          { questionId: note.id, question: 'Anything else?', answer: '' },
        ],
      });
      expect(sheet.body.answers).toEqual([
        expect.objectContaining({
          questionId: shifts.id,
          answer: 'NO',
          met: false,
          scoreAwarded: 0,
        }),
        expect.objectContaining({
          questionId: years.id,
          answer: '3',
          met: true,
          scoreAwarded: 40,
        }),
        expect.objectContaining({
          questionId: note.id,
          answer: '',
          met: null,
          scoreAwarded: 0,
        }),
      ]);
      // The TL in the recruiter's line sees it; a stranger does not.
      await get(tlCookie, `/submissions/${res.body.id}/prescreen`).expect(200);
      await get(otherCookie, `/submissions/${res.body.id}/prescreen`).expect(
        404,
      );
    });

    it('refuses a missing mandatory answer and leaves no submission (400)', async () => {
      const { requirement, managerCookie, recCookie } = await branch();
      await addQuestion(managerCookie, requirement.id, {
        text: 'Own laptop?',
        type: 'YES_NO',
        mandatory: true,
      });
      const res = await submit(recCookie, requirement.id);
      expect(res.status).toBe(400);
      expect(res.body.message).toContain('Own laptop?');
      const list = await get(recCookie, '/submissions').expect(200);
      expect(
        list.body.items.some(
          (s: { requirement: { id: string } }) =>
            s.requirement.id === requirement.id,
        ),
      ).toBe(false);
    });

    it('refuses an unmet knockout, a wrong answer shape, a stranger’s question and a repeat (400)', async () => {
      const { requirement, managerCookie, recCookie } = await branch();
      const other = await branch();
      const stranger = await addQuestion(
        other.managerCookie,
        other.requirement.id,
        {
          text: 'Elsewhere?',
          type: 'TEXT',
        },
      );
      const knock = await addQuestion(managerCookie, requirement.id, {
        text: 'Willing to relocate?',
        type: 'YES_NO',
        mandatory: true,
        knockout: true,
        expectedYes: true,
      });
      const out = await submit(recCookie, requirement.id, [
        { questionId: knock.id, answer: 'NO' },
      ]);
      expect(out.status).toBe(400);
      expect(out.body.message).toContain('Willing to relocate?');
      expect(
        (
          await submit(recCookie, requirement.id, [
            { questionId: knock.id, answer: 'maybe' },
          ])
        ).status,
      ).toBe(400);
      expect(
        (
          await submit(recCookie, requirement.id, [
            { questionId: stranger.id, answer: 'x' },
          ])
        ).status,
      ).toBe(400);
      expect(
        (
          await submit(recCookie, requirement.id, [
            { questionId: knock.id, answer: 'YES' },
            { questionId: knock.id, answer: 'YES' },
          ])
        ).status,
      ).toBe(400);
      // The right answer goes through.
      expect(
        (
          await submit(recCookie, requirement.id, [
            { questionId: knock.id, answer: 'yes' },
          ])
        ).status,
      ).toBe(201);
    });

    it('does not ask for archived questions, and a requirement without questions needs no answers', async () => {
      const { requirement, managerCookie, recCookie } = await branch();
      expect((await submit(recCookie, requirement.id)).status).toBe(201);
      const q = await addQuestion(managerCookie, requirement.id, {
        text: 'Old question',
        type: 'TEXT',
        mandatory: true,
      });
      await send(
        'post',
        managerCookie,
        `/requirements/${requirement.id}/prescreen-questions/${q.id}/archive`,
      ).expect(200);
      expect((await submit(recCookie, requirement.id)).status).toBe(201);
    });
  });
});
