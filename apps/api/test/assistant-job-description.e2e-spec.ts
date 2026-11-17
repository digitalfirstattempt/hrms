import type Anthropic from '@anthropic-ai/sdk';
import { INestApplication } from '@nestjs/common';
import { JOB_DESCRIPTION_ROLES, ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import {
  ASSISTANT_MODEL,
  type AssistantModel,
  type AssistantRequest,
} from './../src/assistant/assistant-model.js';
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
 * "Write with AI" on the requirement form (T-801). The model is a script, so no test calls the
 * provider; the roles, the throttle, the validation and the database are real. Acceptance:
 * without the key the action says so; with a stubbed client the draft comes back; Recruiter and
 * above only; status, success and a provider error are covered.
 */
describe('Job description writer (e2e, T-801)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const people = {} as Record<Role, TestUser>;

  const requests: AssistantRequest[] = [];
  let answer: (r: AssistantRequest) => Promise<Anthropic.Message> = () =>
    Promise.resolve(done('ok'));
  const done = (text: string) =>
    ({
      content: [{ type: 'text', text }],
      stop_reason: 'end_turn',
    }) as unknown as Anthropic.Message;
  const model: AssistantModel = {
    enabled: true,
    create: (r) => {
      requests.push(r);
      return answer(r);
    },
  };

  const draft = async (user: TestUser, body: unknown) =>
    request(app.getHttpServer())
      .post('/api/v1/assistant/job-description')
      .set('X-Requested-With', 'fetch')
      .set('Cookie', await sessionFor(user))
      .send(body as object);

  const status = async (user: TestUser) =>
    request(app.getHttpServer())
      .get('/api/v1/assistant/job-description/status')
      .set('Cookie', await sessionFor(user));

  beforeAll(async () => {
    ({ app, prisma } = await bootApp({
      overrides: [
        { provide: ASSISTANT_MODEL, useValue: model },
        // The limit is the default of 20, whatever another spec has set in the shared database.
        aiOnAppSettings,
      ],
    }));
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    Object.assign(people, {
      BOSS: boss,
      MANAGER: manager,
      TL: tl,
      RECRUITER: recruiter,
      ACCOUNTS: accounts,
    });
  });

  afterAll(async () => {
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  beforeEach(() => {
    requests.length = 0;
    model.enabled = true;
    answer = () => Promise.resolve(done('About the role:\n- Answer calls.'));
  });

  describe('access', () => {
    it('needs a session', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/assistant/job-description/status')
        .expect(401);
      await request(app.getHttpServer())
        .post('/api/v1/assistant/job-description')
        .set('X-Requested-With', 'fetch')
        .send({ title: 'Support' })
        .expect(401);
    });

    it('is closed to Accounts on both routes, and calls nothing', async () => {
      expect((await status(people.ACCOUNTS)).status).toBe(403);
      expect((await draft(people.ACCOUNTS, { title: 'Support' })).status).toBe(
        403,
      );
      expect(requests).toHaveLength(0);
    });

    it('is open to Owner, Manager, Team Lead and Recruiter', async () => {
      expect([...JOB_DESCRIPTION_ROLES]).toEqual([
        'BOSS',
        'MANAGER',
        'TL',
        'RECRUITER',
      ]);
      for (const role of JOB_DESCRIPTION_ROLES) {
        const res = await status(people[role]);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ enabled: true });
      }
    });

    it('leaves the assistant itself closed to a Recruiter', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/assistant/status')
        .set('Cookie', await sessionFor(people.RECRUITER))
        .expect(403);
    });
  });

  describe('status', () => {
    it('says the writer is off without a key', async () => {
      model.enabled = false;
      const res = await status(people.MANAGER);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ enabled: false });
    });
  });

  describe('a draft', () => {
    it('comes back as text for the description field, from only what was typed', async () => {
      const res = await draft(people.RECRUITER, {
        title: '  Customer support executive ',
        skills: 'Hindi, English, typing',
        experience: '1 to 3 years',
        notes: 'Night shift, Pune',
      });
      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        description: 'About the role:\n- Answer calls.',
        source: 'AI',
      });
      expect(requests).toHaveLength(1);
      const sent = requests[0];
      expect(sent?.tools).toBeUndefined();
      expect(sent?.messages).toEqual([
        {
          role: 'user',
          content:
            'Job title: Customer support executive\nSkills: Hindi, English, typing\nExperience: 1 to 3 years\nNotes from the client: Night shift, Pune',
        },
      ]);
      // Nothing about the person or any record goes with it.
      const everything = JSON.stringify(sent);
      expect(everything).not.toContain(people.RECRUITER.id);
      expect(everything).not.toContain(people.RECRUITER.email);
    });

    it('needs only a title', async () => {
      const res = await draft(people.MANAGER, { title: 'Accountant' });
      expect(res.status).toBe(201);
      expect(requests[0]?.messages[0]?.content).toBe('Job title: Accountant');
    });

    it('is never saved: no requirement is created or changed', async () => {
      // Counted for this file's people only: other files add requirements to the shared database meanwhile (T-1932).
      const mine = () =>
        prisma.requirement.count({ where: { createdById: { in: userIds } } });
      const before = await mine();
      await draft(people.MANAGER, { title: 'Accountant' }).then((r) =>
        expect(r.status).toBe(201),
      );
      expect(await mine()).toBe(before);
    });

    it('refuses a missing title, a too long value and an unknown field with 400, calling nothing', async () => {
      const missing = await draft(people.MANAGER, { skills: 'Excel' });
      expect(missing.status).toBe(400);
      expect(missing.body.message).toContain('Enter the job title.');
      expect(
        (await draft(people.MANAGER, { title: 'x', notes: 'x'.repeat(1001) }))
          .status,
      ).toBe(400);
      const unknown = await draft(people.MANAGER, {
        title: 'x',
        clientId: people.BOSS.id,
      });
      expect(unknown.status).toBe(400);
      expect(requests).toHaveLength(0);
    });

    it('writes a template and calls nothing when there is no key (T-1910)', async () => {
      model.enabled = false;
      const res = await draft(people.MANAGER, {
        title: 'Accountant',
        skills: 'Tally, GST',
      });
      expect(res.status).toBe(201);
      expect(res.body.source).toBe('RULES');
      expect(res.body.description).toContain('We are hiring a Accountant.');
      expect(res.body.description).toContain('Skills:\n- Tally\n- GST');
      expect(requests).toHaveLength(0);
      expect((await status(people.MANAGER)).body).toEqual({ enabled: false });
    });

    it('answers 502 with a sentence that never repeats the provider text', async () => {
      answer = () => Promise.reject(new Error('sk-secret echoed request'));
      const res = await draft(people.MANAGER, { title: 'Accountant' });
      expect(res.status).toBe(502);
      expect(res.body.message).toBe(
        'The AI service did not answer. Try again in a moment.',
      );
      expect(JSON.stringify(res.body)).not.toContain('sk-secret');
    });

    it('answers 502 for a refusal, with nothing to fill the field', async () => {
      answer = () =>
        Promise.resolve({
          content: [],
          stop_reason: 'refusal',
        } as unknown as Anthropic.Message);
      const res = await draft(people.MANAGER, { title: 'Accountant' });
      expect(res.status).toBe(502);
      expect(res.body.description).toBeUndefined();
    });
  });

  describe("limits (the assistant's own throttle)", () => {
    it('counts drafts with questions: 20 per 10 minutes, then 429 with Retry-After, and nothing more is sent', async () => {
      const tl = people.TL;
      for (let i = 0; i < 20; i++) {
        expect((await draft(tl, { title: 'Accountant' })).status).toBe(201);
      }
      expect(requests).toHaveLength(20);
      const refused = await draft(tl, { title: 'Accountant' });
      expect(refused.status).toBe(429);
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
      expect(requests).toHaveLength(20);
      // The same counter: the assistant is refused too.
      const ask = await request(app.getHttpServer())
        .post('/api/v1/assistant/ask')
        .set('X-Requested-With', 'fetch')
        .set('Cookie', await sessionFor(tl))
        .send({ messages: [{ role: 'user', text: 'hi' }] });
      expect(ask.status).toBe(429);
      // Another person is not affected.
      expect((await draft(people.RECRUITER, { title: 'x' })).status).toBe(201);
    });
  });
});
