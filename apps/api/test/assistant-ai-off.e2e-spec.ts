import type Anthropic from '@anthropic-ai/sdk';
import { INestApplication } from '@nestjs/common';
import { APP_SETTINGS } from '@fa/shared';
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
  defaultAppSettings,
  sessionFor,
  userIds,
} from './helpers.js';

/**
 * AI is off by default per agency (T-1910, D-1910). The server HAS a key (the model is enabled) but the agency never
 * turned `assistant.aiEnabled` on, so the job description, Focus today and the team report are written from rules and
 * the model is never called.
 */
describe('AI off by default (e2e, T-1910)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let manager: TestUser;
  let recruiter: TestUser;

  const requests: AssistantRequest[] = [];
  const model: AssistantModel = {
    enabled: true,
    create: (r) => {
      requests.push(r);
      return Promise.resolve({
        content: [{ type: 'text', text: 'AI text' }],
        stop_reason: 'end_turn',
      } as unknown as Anthropic.Message);
    },
  };

  const get = async (user: TestUser, path: string) =>
    request(app.getHttpServer())
      .get(`/api/v1${path}`)
      .set('Cookie', await sessionFor(user));
  const post = async (user: TestUser, path: string, body: object) =>
    request(app.getHttpServer())
      .post(`/api/v1${path}`)
      .set('X-Requested-With', 'fetch')
      .set('Cookie', await sessionFor(user))
      .send(body);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp({
      overrides: [
        { provide: ASSISTANT_MODEL, useValue: model },
        // Every setting at its registry default, whatever another spec wrote to the shared database.
        defaultAppSettings,
      ],
    }));
    const boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    recruiter = await createDeepa('RECRUITER', manager.id);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { id: { in: userIds }, role: 'RECRUITER' },
    });
    await prisma.user.deleteMany({
      where: { id: { in: userIds }, role: 'MANAGER' },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('ships the switch off', () => {
    expect(APP_SETTINGS['assistant.aiEnabled'].default).toBe(false);
  });

  it('says the AI is off for the agency even though a key is set', async () => {
    const res = await get(recruiter, '/assistant/job-description/status');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ enabled: false });
  });

  it('writes a job description from a template and never calls the model', async () => {
    const res = await post(recruiter, '/assistant/job-description', {
      title: 'Customer support executive',
      skills: 'Hindi, English',
      experience: '1 to 3 years',
    });
    expect(res.status).toBe(201);
    const body = res.body as { source: string; description: string };
    expect(body.source).toBe('RULES');
    expect(body.description).toContain('About the role:');
    expect(body.description).toContain('- Experience: 1 to 3 years');
    expect(body.description).toContain('Skills:\n- Hindi\n- English');
    expect(requests).toHaveLength(0);
  });

  it('shows rule-based suggestions, and a team report from the counts, with no model call', async () => {
    const s = await get(manager, '/assistant/suggestions');
    expect(s.status).toBe(200);
    expect((s.body as { source: string }).source).toBe('RULES');
    const r = await post(manager, '/assistant/team-report', {
      period: 'WEEK',
    });
    expect(r.status).toBe(201);
    const text = r.body as { source: string; report: string };
    expect(text.source).toBe('RULES');
    expect(text.report).toContain('submissions');
    expect(requests).toHaveLength(0);
  });

  it('answers the chat plainly with AI off: no model call, and the page status says so (T-1922)', async () => {
    const status = await get(manager, '/assistant/status');
    expect(status.status).toBe(200);
    expect(status.body).toEqual({ enabled: false, aiOff: true });
    const res = await post(manager, '/assistant/ask', {
      messages: [{ role: 'user', text: 'match candidates to REQ-0001' }],
    });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      answer: expect.stringContaining('AI is off for your agency') as string,
      lookups: [],
    });
    expect(requests).toHaveLength(0);
  });
});
