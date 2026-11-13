import Anthropic from '@anthropic-ai/sdk';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import {
  ASSISTANT_MODEL,
  type AssistantModel,
  type AssistantRequest,
} from './../src/assistant/assistant-model.js';
import { AssistantTools } from './../src/assistant/assistant-tools.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

describe('Assistant: failures (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let tools: AssistantTools;
  const seen: AssistantRequest[] = [];
  let script: (call: number) => unknown;

  const model: AssistantModel = {
    enabled: true,
    create: async (r) => {
      seen.push(r);
      const out = script(seen.length);
      if (out instanceof Error || typeof out === 'string') throw out;
      return out as Awaited<ReturnType<AssistantModel['create']>>;
    },
  };
  const reply = (text: string) => ({
    content: [{ type: 'text', text, citations: null }],
    stop_reason: 'end_turn',
  });
  const toolUse = (name: string, input: unknown) => ({
    content: [{ type: 'tool_use', id: 'tu1', name, input }],
    stop_reason: 'tool_use',
  });

  const ask = async (user: TestUser, messages: unknown) =>
    request(app.getHttpServer())
      .post('/api/v1/assistant/ask')
      .set('X-Requested-With', 'fetch')
      .set('Cookie', await sessionFor(user))
      .send({ messages });
  const say = (text = 'How are we doing?') => [{ role: 'user', text }];

  beforeAll(async () => {
    ({ app, prisma } = await bootApp({
      overrides: [{ provide: ASSISTANT_MODEL, useValue: model }],
    }));
    tools = app.get(AssistantTools);
    const agency = await prisma.agency.create({
      data: { name: 'Deepa Assistant Staffing' },
      select: { id: true },
    });
    agencyId = agency.id;
    boss = await createDeepa('BOSS', null, { agencyId });
    manager = await createDeepa('MANAGER', boss.id, { agencyId });
  });

  afterAll(async () => {
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agencyUsage.deleteMany({ where: { agencyId } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.delete({ where: { id: agencyId } });
    await app.close();
  });

  beforeEach(() => {
    seen.length = 0;
  });

  it('answers 502 with one sentence for every kind of provider failure, and never leaks the cause', async () => {
    const failures: unknown[] = [
      new Error('connection reset'),
      new Anthropic.APIError(
        500,
        { error: { message: 'secret detail' } },
        'secret detail',
        new Headers(),
      ),
      new Anthropic.APIError(undefined, undefined, 'no status', new Headers()),
      'a plain string',
    ];
    for (const failure of failures) {
      script = () => failure;
      const res = await ask(boss, say());
      expect(res.status).toBe(502);
      expect(JSON.stringify(res.body)).not.toContain('secret detail');
      expect(JSON.stringify(res.body)).not.toContain('connection reset');
    }
  });

  it('answers a refusal and an empty reply with a sentence, not an error', async () => {
    script = () => ({ content: [], stop_reason: 'refusal' });
    const refused = await ask(boss, say());
    expect(refused.status).toBe(201);
    expect(refused.body.lookups).toEqual([]);
    expect(typeof refused.body.answer).toBe('string');
    script = () => ({
      content: [{ type: 'text', text: '   ', citations: null }],
      stop_reason: 'end_turn',
    });
    const empty = await ask(boss, say());
    expect(empty.status).toBe(201);
    expect(empty.body.answer.length).toBeGreaterThan(0);
    script = () => reply('Fine.');
    expect(
      (await ask(boss, [{ role: 'assistant', text: 'Hello' }])).status,
    ).toBe(400);
    expect(
      (
        await ask(boss, [
          { role: 'user', text: 'a' },
          { role: 'assistant', text: 'b' },
        ])
      ).status,
    ).toBe(400);
    expect((await ask(boss, [])).status).toBe(400);
  });

  it('hands a failing lookup back to the model as an error and carries on', async () => {
    const outcomes: [string, () => void][] = [
      ['an unknown tool', () => undefined],
      [
        'an unexpected error',
        () =>
          vi
            .spyOn(tools, 'run')
            .mockRejectedValueOnce(new Error('database exploded')),
      ],
      [
        'something that is not an Error',
        () => vi.spyOn(tools, 'run').mockRejectedValueOnce('odd'),
      ],
      [
        'an error with a code',
        () =>
          vi
            .spyOn(tools, 'run')
            .mockRejectedValueOnce(
              Object.assign(new Error('x'), { code: 'P2002' }),
            ),
      ],
    ];
    for (const [label, arm] of outcomes) {
      seen.length = 0;
      arm();
      script = (call) =>
        call === 1
          ? toolUse(
              label === 'an unknown tool' ? 'no_such_tool' : 'pipeline_summary',
              {},
            )
          : reply('Done.');
      const res = await ask(manager, say());
      expect(res.status, label).toBe(201);
      expect(res.body.answer).toBe('Done.');
      const last = seen.at(-1)?.messages.at(-1)?.content;
      const blocks = Array.isArray(last) ? last : [];
      const result = blocks.find((b) => b.type === 'tool_result');
      expect(result, label).toMatchObject({ is_error: true });
      expect(JSON.stringify(result)).not.toContain('database exploded');
    }
    vi.restoreAllMocks();
  });

  it('writes a job description draft, and says so in one sentence when the model fails, refuses or writes nothing', async () => {
    const post = async (user: TestUser, path: string, body: object) =>
      request(app.getHttpServer())
        .post(`/api/v1/assistant/${path}`)
        .set('X-Requested-With', 'fetch')
        .set('Cookie', await sessionFor(user))
        .send(body);
    const draft = (body: object = { title: 'Customer support executive' }) =>
      post(manager, 'job-description', body);

    script = () => reply('A clear job description.');
    const ok = await draft();
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(JSON.stringify(ok.body)).toContain('A clear job description.');

    for (const failure of [
      new Error('provider down'),
      new Anthropic.APIError(undefined, undefined, 'x', new Headers()),
      'plain string',
    ]) {
      script = () => failure;
      const res = await draft();
      expect(res.status).toBe(502);
      expect(JSON.stringify(res.body)).not.toContain('provider down');
    }
    script = () => ({ content: [], stop_reason: 'refusal' });
    expect((await draft()).status).toBe(502);
    script = () => ({
      content: [{ type: 'text', text: '  ', citations: null }],
      stop_reason: 'end_turn',
    });
    expect((await draft()).status).toBe(502);
    expect((await draft({ title: '' })).status).toBe(400);
    expect((await draft({})).status).toBe(400);
    const status = await request(app.getHttpServer())
      .get('/api/v1/assistant/job-description/status')
      .set('Cookie', await sessionFor(manager));
    expect(status.status).toBe(200);
  });

  it('writes the team report for a week and a month, refuses another period, and a quiet day has no suggestions to write', async () => {
    const post = async (period: string) =>
      request(app.getHttpServer())
        .post('/api/v1/assistant/team-report')
        .set('X-Requested-With', 'fetch')
        .set('Cookie', await sessionFor(manager))
        .send({ period });
    script = () => reply('A quiet week.');
    for (const period of ['WEEK', 'MONTH']) {
      const res = await post(period);
      expect(res.status, period).toBe(201);
    }
    expect((await post('YEAR')).status).toBe(400);
    script = () => ({ content: [], stop_reason: 'refusal' });
    const refused = await post('WEEK');
    expect(refused.status).toBe(502);

    seen.length = 0;
    script = () => reply('1. Call them.');
    const quiet = await request(app.getHttpServer())
      .get('/api/v1/assistant/suggestions')
      .set('Cookie', await sessionFor(manager));
    expect(quiet.status).toBe(200);
    expect(quiet.body.items).toEqual([]);
    expect(seen).toHaveLength(0);
  });
});
