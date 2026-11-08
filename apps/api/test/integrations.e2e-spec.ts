import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { createHmac } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import {
  INTEGRATIONS_MAX,
  ROLES,
  WEBHOOK_MAX_ATTEMPTS,
  WEBHOOK_MAX_PENDING,
  WEBHOOK_RETRY_MINUTES,
} from '@fa/shared';
import request from 'supertest';
import { WebhookDeliveryService } from './../src/integrations/webhook-delivery.service.js';
import { WebhookTransport } from './../src/integrations/webhook-transport.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

type Sent = { url: string; headers: Record<string, string>; body: string };
const MINUTE = 60_000;

/** T-872 (D-303 to D-305): Owner-only integrations, signed outgoing webhooks, bounded retries, SSRF refusals. */
describe('Integrations and webhooks (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let deliveries: WebhookDeliveryService;
  let ownerCookie: string;
  const sent: Sent[] = [];
  let reply: () => Promise<{ status: number }> = () =>
    Promise.resolve({ status: 200 });
  const transport = {
    post: (url: URL, headers: Record<string, string>, body: string) => {
      sent.push({ url: url.toString(), headers, body });
      return reply();
    },
  };

  const send = (
    method: 'get' | 'post' | 'patch',
    path: string,
    cookie: string,
    body?: object,
  ) =>
    request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('X-Requested-With', 'fetch')
      .set('Cookie', cookie)
      .send(body);

  const make = async (events: string[] = ['candidate.created']) =>
    (
      await send('post', '/integrations', ownerCookie, {
        name: 'Deepa CRM',
        targetUrl: 'https://hooks.example.com/fa',
        events,
      }).expect(201)
    ).body as { id: string; secret: string; secretHint: string };

  const addCandidate = async () => {
    const phone = `9${Math.floor(Math.random() * 1e9)
      .toString()
      .padStart(9, '0')}`;
    return (
      await send('post', '/candidates', ownerCookie, {
        name: 'Deepa',
        phone,
      }).expect(201)
    ).body as { id: string };
  };

  const deliveriesOf = (integrationId: string) =>
    prisma.webhookDelivery.findMany({
      where: { integrationId },
      orderBy: { createdAt: 'asc' },
    });

  // Only the rows this file queued: other files' events reach this integration too (same agency).
  const ownRows = async (integrationId: string, candidateId: string) =>
    (await deliveriesOf(integrationId)).filter(
      (d) =>
        (d.payload as { candidateId?: string }).candidateId === candidateId,
    );

  beforeAll(async () => {
    ({ app, prisma } = await bootApp({
      overrides: [{ provide: WebhookTransport, useValue: transport }],
    }));
    deliveries = app.get(WebhookDeliveryService);
    ownerCookie = await sessionFor(await createDeepa('BOSS'));
  });

  beforeEach(async () => {
    // Each test starts with no live integration, so an event queues only for what the test made (and the limit test counts from 0).
    await prisma.integration.updateMany({
      where: { archivedAt: null, createdById: { in: userIds } },
      data: { active: false, archivedAt: new Date() },
    });
    sent.length = 0;
    reply = () => Promise.resolve({ status: 200 });
  });

  afterAll(async () => {
    await prisma.webhookDelivery.deleteMany({
      where: { integration: { createdById: { in: userIds } } },
    });
    await prisma.integrationChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    await prisma.integration.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it.each(ROLES.filter((r) => r !== 'BOSS'))(
    'a %s gets 403 on every route',
    async (role) => {
      const cookie = await sessionFor(await createDeepa(role));
      const id = '00000000-0000-4000-8000-000000000000';
      await send('get', '/integrations', cookie).expect(403);
      await send('post', '/integrations', cookie, {}).expect(403);
      await send('patch', `/integrations/${id}`, cookie, {}).expect(403);
      for (const verb of [
        'pause',
        'resume',
        'archive',
        'rotate-secret',
        'test',
      ]) {
        await send('post', `/integrations/${id}/${verb}`, cookie).expect(403);
      }
      await send('get', `/integrations/${id}/deliveries`, cookie).expect(403);
      await send('get', `/integrations/${id}/changes`, cookie).expect(403);
      await send(
        'post',
        `/integrations/${id}/deliveries/${id}/retry`,
        cookie,
      ).expect(403);
    },
  );

  it('401 without a session', async () => {
    await request(app.getHttpServer()).get('/api/v1/integrations').expect(401);
  });

  it('creates with a secret shown once, stored encrypted, and never listed again', async () => {
    const made = await make();
    expect(made.secret).toMatch(/^whsec_/);
    expect(made.secretHint).toBe(made.secret.slice(-4));
    const row = await prisma.integration.findUniqueOrThrow({
      where: { id: made.id },
    });
    expect(row.secretCipher).not.toContain(made.secret);
    expect(row.secretCipher.split('.')).toHaveLength(4);

    const listed = (
      await send('get', '/integrations?pageSize=100', ownerCookie).expect(200)
    ).body as {
      items: { id: string }[];
      total: number;
    };
    expect(listed.items.some((i) => i.id === made.id)).toBe(true);
    expect(JSON.stringify(listed)).not.toContain(made.secret);
    expect(JSON.stringify(listed)).not.toContain('secretCipher');
    const changes = (
      await send('get', `/integrations/${made.id}/changes`, ownerCookie).expect(
        200,
      )
    ).body;
    expect(changes.items.map((c: { kind: string }) => c.kind)).toEqual([
      'CREATED',
    ]);
  });

  it.each([
    'http://hooks.example.com/x',
    'https://localhost/x',
    'https://127.0.0.1/x',
    'https://10.0.0.5/x',
    'https://169.254.169.254/latest/meta-data',
    'https://[::1]/x',
    'https://user:pw@hooks.example.com/x',
    'not a url',
  ])(
    'refuses the address %s with 400 on create and on edit',
    async (targetUrl) => {
      await send('post', '/integrations', ownerCookie, {
        name: 'Bad',
        targetUrl,
        events: ['candidate.created'],
      }).expect(400);
      const made = await make();
      await send('patch', `/integrations/${made.id}`, ownerCookie, {
        targetUrl,
      }).expect(400);
    },
  );

  it('validates name and events', async () => {
    const base = { name: 'Deepa', targetUrl: 'https://hooks.example.com/x' };
    await send('post', '/integrations', ownerCookie, {
      ...base,
      events: [],
    }).expect(400);
    await send('post', '/integrations', ownerCookie, {
      ...base,
      events: ['nope'],
    }).expect(400);
    await send('post', '/integrations', ownerCookie, {
      ...base,
      events: ['candidate.created', 'candidate.created'],
    }).expect(400);
    await send('post', '/integrations', ownerCookie, {
      ...base,
      name: ' ',
      events: ['candidate.created'],
    }).expect(400);
  });

  it('queues a signed delivery for a subscribed event only, and marks it delivered', async () => {
    const wanted = await make(['candidate.created']);
    const other = await make(['submission.stage_changed']);
    const candidate = await addCandidate();

    const mine = (await deliveriesOf(wanted.id)).filter(
      (d) =>
        (d.payload as { candidateId?: string }).candidateId === candidate.id,
    );
    expect(mine).toHaveLength(1);
    expect(mine[0].status).toBe('PENDING');
    expect(await ownRows(other.id, candidate.id)).toHaveLength(0);
    // Ids only: no name or phone in the payload.
    expect(mine[0].payload).toEqual({ candidateId: candidate.id });

    await deliveries.sendNow(mine[0].id);
    const call = sent.find((s) => s.headers['X-FA-Delivery'] === mine[0].id);
    expect(call).toBeDefined();
    if (!call) return;
    expect(call.url).toBe('https://hooks.example.com/fa');
    const expected = createHmac('sha256', wanted.secret)
      .update(`${call.headers['X-FA-Timestamp']}.${call.body}`)
      .digest('hex');
    expect(call.headers['X-FA-Signature']).toBe(`v1=${expected}`);
    expect(call.headers['X-FA-Event']).toBe('candidate.created');
    expect(JSON.parse(call.body)).toMatchObject({
      id: mine[0].id,
      event: 'candidate.created',
      data: { candidateId: candidate.id },
    });
    const done = await prisma.webhookDelivery.findUniqueOrThrow({
      where: { id: mine[0].id },
    });
    expect(done).toMatchObject({
      status: 'DELIVERED',
      attempts: 1,
      lastStatusCode: 200,
      lastError: null,
    });
  });

  it('retries with backoff and ends FAILED after the last try; the Owner can retry it', async () => {
    const made = await make();
    reply = () => Promise.resolve({ status: 500 });
    await deliveries.emit(
      'candidate.created',
      { candidateId: 'c-retry' },
      BOOTSTRAP_AGENCY_ID,
    );
    const find = async () =>
      (await deliveriesOf(made.id)).find(
        (d) =>
          (d.payload as { candidateId?: string }).candidateId === 'c-retry',
      )!;

    // Drive only this row with `sendNow`: other files' events queue into this live integration, so `runDue` would
    // take theirs too. `sendNow` stamps the next try from the real clock, which the bounds below allow for.
    for (let attempt = 1; attempt <= WEBHOOK_MAX_ATTEMPTS; attempt++) {
      const before = Date.now();
      await deliveries.sendNow((await find()).id);
      const after = Date.now();
      const row = await find();
      expect(row.attempts).toBe(attempt);
      expect(row.lastStatusCode).toBe(500);
      expect(row.lastError).toBe('The receiver answered 500.');
      if (attempt < WEBHOOK_MAX_ATTEMPTS) {
        expect(row.status).toBe('PENDING');
        const wait = WEBHOOK_RETRY_MINUTES[attempt - 1] * MINUTE;
        expect(row.nextAttemptAt.getTime()).toBeGreaterThanOrEqual(
          before + wait,
        );
        expect(row.nextAttemptAt.getTime()).toBeLessThanOrEqual(after + wait);
      } else {
        expect(row.status).toBe('FAILED');
      }
    }
    const failed = await find();
    const listed = (
      await send(
        'get',
        `/integrations/${made.id}/deliveries?status=FAILED`,
        ownerCookie,
      ).expect(200)
    ).body;
    expect(listed.items.map((d: { id: string }) => d.id)).toContain(failed.id);

    reply = () => Promise.resolve({ status: 204 });
    await send(
      'post',
      `/integrations/${made.id}/deliveries/${failed.id}/retry`,
      ownerCookie,
    ).expect(200);
    await send(
      'post',
      `/integrations/${made.id}/deliveries/${failed.id}/retry`,
      ownerCookie,
    ).expect(409);
    await deliveries.sendNow(failed.id);
    expect((await find()).status).toBe('DELIVERED');
  });

  it('closes a row left with every try used, and still sends the rest of the batch', async () => {
    const made = await make();
    const stuck = await prisma.webhookDelivery.create({
      data: {
        integrationId: made.id,
        event: 'candidate.created',
        payload: { candidateId: 'c-stuck' },
        attempts: WEBHOOK_MAX_ATTEMPTS,
        nextAttemptAt: new Date(Date.now() - 3 * MINUTE),
      },
    });
    await deliveries.emit(
      'candidate.created',
      {
        candidateId: 'c-after-stuck',
      },
      BOOTSTRAP_AGENCY_ID,
    );
    await deliveries.runDue(new Date());
    expect(
      await prisma.webhookDelivery.findUniqueOrThrow({
        where: { id: stuck.id },
      }),
    ).toMatchObject({
      status: 'FAILED',
      attempts: WEBHOOK_MAX_ATTEMPTS,
      lastError:
        'The server stopped during the last try. It may not have gone out.',
    });
    expect(sent.some((c) => c.body.includes('c-after-stuck'))).toBe(true);
    expect(sent.some((c) => c.body.includes('c-stuck'))).toBe(false);
  });

  it('a transport failure is a failed try with a fixed sentence', async () => {
    const made = await make();
    const { TransportError } =
      await import('./../src/integrations/webhook-transport.js');
    reply = () =>
      Promise.reject(
        new TransportError('The receiver did not answer in time.'),
      );
    await deliveries.emit(
      'candidate.created',
      { candidateId: 'c-timeout' },
      BOOTSTRAP_AGENCY_ID,
    );
    const queued = (await deliveriesOf(made.id)).find(
      (d) =>
        (d.payload as { candidateId?: string }).candidateId === 'c-timeout',
    )!;
    await deliveries.sendNow(queued.id);
    const row = await prisma.webhookDelivery.findUniqueOrThrow({
      where: { id: queued.id },
    });
    expect(row).toMatchObject({
      status: 'PENDING',
      attempts: 1,
      lastStatusCode: null,
      lastError: 'The receiver did not answer in time.',
    });
  });

  it('send test delivers a ping at once and refuses while paused', async () => {
    const made = await make(['submission.stage_changed']);
    const ping = (
      await send('post', `/integrations/${made.id}/test`, ownerCookie).expect(
        200,
      )
    ).body;
    expect(ping).toMatchObject({
      event: 'webhook.ping',
      status: 'DELIVERED',
      attempts: 1,
    });
    await send('post', `/integrations/${made.id}/pause`, ownerCookie).expect(
      200,
    );
    await send('post', `/integrations/${made.id}/test`, ownerCookie).expect(
      409,
    );
  });

  it('pause stops queuing, resume restarts it, and each step is logged once', async () => {
    const made = await make();
    const paused = (
      await send('post', `/integrations/${made.id}/pause`, ownerCookie).expect(
        200,
      )
    ).body;
    expect(paused.active).toBe(false);
    await send('post', `/integrations/${made.id}/pause`, ownerCookie).expect(
      200,
    );
    await deliveries.emit(
      'candidate.created',
      { candidateId: 'c-paused' },
      BOOTSTRAP_AGENCY_ID,
    );
    expect(await ownRows(made.id, 'c-paused')).toHaveLength(0);
    await send('post', `/integrations/${made.id}/resume`, ownerCookie).expect(
      200,
    );
    await deliveries.emit(
      'candidate.created',
      { candidateId: 'c-resumed' },
      BOOTSTRAP_AGENCY_ID,
    );
    expect(await ownRows(made.id, 'c-resumed')).toHaveLength(1);
    const kinds = (
      await send('get', `/integrations/${made.id}/changes`, ownerCookie).expect(
        200,
      )
    ).body.items.map((c: { kind: string }) => c.kind);
    expect(kinds.sort()).toEqual(['CREATED', 'PAUSED', 'RESUMED']);
  });

  it('rotating replaces the secret: the old one stops signing, the new one is shown once', async () => {
    const made = await make();
    const rotated = (
      await send(
        'post',
        `/integrations/${made.id}/rotate-secret`,
        ownerCookie,
      ).expect(200)
    ).body;
    expect(rotated.secret).toMatch(/^whsec_/);
    expect(rotated.secret).not.toBe(made.secret);
    await deliveries.emit(
      'candidate.created',
      { candidateId: 'c-rotate' },
      BOOTSTRAP_AGENCY_ID,
    );
    const queued = (await deliveriesOf(made.id)).find(
      (d) =>
        (d.payload as { candidateId?: string }).candidateId === 'c-rotate',
    )!;
    await deliveries.sendNow(queued.id);
    const call = sent.find((s) => s.body.includes('c-rotate'))!;
    const sign = (secret: string) =>
      `v1=${createHmac('sha256', secret).update(`${call.headers['X-FA-Timestamp']}.${call.body}`).digest('hex')}`;
    expect(call.headers['X-FA-Signature']).toBe(sign(rotated.secret));
    expect(call.headers['X-FA-Signature']).not.toBe(sign(made.secret));
    const fetched = (
      await send('get', `/integrations?pageSize=100`, ownerCookie).expect(200)
    ).body;
    expect(JSON.stringify(fetched)).not.toContain(rotated.secret);
  });

  it('archiving ends waiting deliveries and hides it from the live list', async () => {
    const made = await make();
    await deliveries.emit(
      'candidate.created',
      { candidateId: 'c-archive' },
      BOOTSTRAP_AGENCY_ID,
    );
    await send('post', `/integrations/${made.id}/archive`, ownerCookie).expect(
      200,
    );
    const row = (await ownRows(made.id, 'c-archive'))[0];
    expect(row).toMatchObject({
      status: 'FAILED',
      lastError: 'The integration was archived.',
    });
    const live = (
      await send('get', '/integrations?pageSize=100', ownerCookie).expect(200)
    ).body.items;
    expect(live.some((i: { id: string }) => i.id === made.id)).toBe(false);
    const archived = (
      await send(
        'get',
        '/integrations?archived=true&pageSize=100',
        ownerCookie,
      ).expect(200)
    ).body.items;
    expect(archived.some((i: { id: string }) => i.id === made.id)).toBe(true);
    await send('patch', `/integrations/${made.id}`, ownerCookie, {
      name: 'x',
    }).expect(404);
    await send(
      'post',
      `/integrations/${made.id}/rotate-secret`,
      ownerCookie,
    ).expect(404);
  });

  it('holds at most WEBHOOK_MAX_PENDING waiting deliveries per integration', async () => {
    const made = await make();
    await prisma.webhookDelivery.createMany({
      data: Array.from({ length: WEBHOOK_MAX_PENDING }, () => ({
        integrationId: made.id,
        event: 'candidate.created',
        payload: { candidateId: 'c-fill' },
        nextAttemptAt: new Date(Date.now() + 60 * MINUTE),
      })),
    });
    await deliveries.emit(
      'candidate.created',
      { candidateId: 'c-over' },
      BOOTSTRAP_AGENCY_ID,
    );
    expect(await ownRows(made.id, 'c-fill')).toHaveLength(WEBHOOK_MAX_PENDING);
    expect(await ownRows(made.id, 'c-over')).toHaveLength(0);
    const listed = (
      await send(
        'get',
        `/integrations/${made.id}/deliveries?pageSize=5`,
        ownerCookie,
      ).expect(200)
    ).body;
    expect(listed.items).toHaveLength(5);
    // Other files' events may add rows to this live integration.
    expect(listed.total).toBeGreaterThanOrEqual(WEBHOOK_MAX_PENDING);
  });

  it('refuses a new integration at the limit with 422', async () => {
    // Other spec files share the table, so fill up to the limit whatever is already live.
    const body = {
      name: 'Deepa CRM',
      targetUrl: 'https://hooks.example.com/x',
      events: ['candidate.created'],
    };
    let created = 0;
    for (let i = 0; i <= INTEGRATIONS_MAX; i++) {
      const res = await send('post', '/integrations', ownerCookie, body);
      if (res.status === 422) break;
      expect(res.status).toBe(201);
      created += 1;
    }
    expect(created).toBeLessThanOrEqual(INTEGRATIONS_MAX);
    await send('post', '/integrations', ownerCookie, body).expect(422);
  });

  it('answers 404 for an unknown integration or delivery', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    await send('get', `/integrations/${id}/deliveries`, ownerCookie).expect(
      404,
    );
    const made = await make();
    await send(
      'post',
      `/integrations/${made.id}/deliveries/${id}/retry`,
      ownerCookie,
    ).expect(404);
    await send('post', `/integrations/${id}/pause`, ownerCookie).expect(404);
    await send('get', '/integrations/not-a-uuid/changes', ownerCookie).expect(
      400,
    );
  });
});
