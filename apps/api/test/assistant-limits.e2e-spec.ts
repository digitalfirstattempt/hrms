import type Anthropic from '@anthropic-ai/sdk';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import {
  ASSISTANT_MODEL,
  type AssistantModel,
  type AssistantRequest,
} from './../src/assistant/assistant-model.js';
import { QUESTIONS_PER_WINDOW } from './../src/assistant/assistant-throttle.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

/**
 * What one person may spend on the assistant (T-603, D-084): the real throttle, a scripted
 * model. One question at a time and a number per ten minutes, both answered 429 with
 * `Retry-After`; and a browser that goes away stops its question.
 */
describe('AI assistant limits (e2e, T-603)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let manager: TestUser;
  let other: TestUser;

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

  const ask = async (user: TestUser) =>
    request(app.getHttpServer())
      .post('/api/v1/assistant/ask')
      .set('X-Requested-With', 'fetch')
      .set('Cookie', await sessionFor(user))
      .send({
        messages: [{ role: 'user', text: 'how many joinings this month?' }],
      });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp({
      overrides: [{ provide: ASSISTANT_MODEL, useValue: model }],
    }));
    manager = await createDeepa('MANAGER');
    other = await createDeepa('MANAGER');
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
    answer = () => Promise.resolve(done('ok'));
  });

  it(`answers ${QUESTIONS_PER_WINDOW} questions, then 429 with Retry-After, and the model is not called again`, async () => {
    for (let i = 0; i < QUESTIONS_PER_WINDOW; i++) {
      expect((await ask(manager)).status).toBe(201);
    }
    const refused = await ask(manager);
    expect(refused.status).toBe(429);
    expect(refused.body.message).toMatch(
      /You have asked 20 questions in the last 10 minutes\. Try again in \d+ minutes?\./,
    );
    const wait = Number(refused.headers['retry-after']);
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(600);
    expect(requests).toHaveLength(QUESTIONS_PER_WINDOW);
  });

  it('does not hold another person to that count', async () => {
    expect((await ask(other)).status).toBe(201);
  });

  it('keeps counting for the person who is over, whatever they ask next', async () => {
    expect((await ask(manager)).status).toBe(429);
  });

  describe('one question at a time', () => {
    let free: TestUser;
    beforeAll(async () => {
      free = await createDeepa('MANAGER');
    });

    it('answers a second question with 429 and a short Retry-After while the first runs, then lets the next in', async () => {
      let release: (m: Anthropic.Message) => void = () => undefined;
      answer = () => new Promise((resolve) => (release = resolve));
      const first = ask(free).then((r) => r);
      // The model has the first question.
      await vi.waitFor(() => expect(requests).toHaveLength(1));
      const second = await ask(free);
      expect(second.status).toBe(429);
      expect(second.body.message).toMatch(/still being answered/);
      expect(second.headers['retry-after']).toBe('5');
      expect(requests).toHaveLength(1);
      release(done('Done.'));
      expect((await first).status).toBe(201);
      answer = () => Promise.resolve(done('Next.'));
      const third = await ask(free);
      expect(third.status).toBe(201);
      expect(third.body.answer).toBe('Next.');
    });
  });

  describe('a browser that goes away', () => {
    it('ends its question, hands the model a signal that was aborted, and frees the person to ask again', async () => {
      const gone = await createDeepa('MANAGER');
      let seen: AbortSignal | undefined;
      answer = (r) =>
        new Promise((_resolve, reject) => {
          seen = r.signal;
          r.signal?.addEventListener('abort', () =>
            reject(new Error('aborted')),
          );
        });
      const pending = request(app.getHttpServer())
        .post('/api/v1/assistant/ask')
        .set('X-Requested-With', 'fetch')
        .set('Cookie', await sessionFor(gone))
        .send({ messages: [{ role: 'user', text: 'slow question' }] });
      pending.end(() => undefined);
      await vi.waitFor(() => expect(requests).toHaveLength(1));
      expect(seen?.aborted).toBe(false);
      pending.abort();
      await vi.waitFor(() => expect(seen?.aborted).toBe(true));
      // The slot is free again once the question has ended.
      answer = () => Promise.resolve(done('Back.'));
      await vi.waitFor(async () => {
        const again = await ask(gone);
        expect(again.status).toBe(201);
      });
    });
  });
});
