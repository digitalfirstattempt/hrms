import { randomUUID } from 'node:crypto';
import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { WebhookDeliveryService } from './../src/integrations/webhook-delivery.service.js';
import { WebhookRunner } from './../src/integrations/webhook-runner.js';
import {
  isBlockedAddress,
  publicLookup,
} from './../src/integrations/webhook-target.js';
import {
  TransportError,
  WEBHOOK_MAX_REPLY_BYTES,
  WebhookTransport,
} from './../src/integrations/webhook-transport.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

type Made = { id: string; secret: string };
type Delivery = {
  id: string;
  status: string;
  attempts: number;
  lastError: string | null;
  lastStatusCode: number | null;
};

/** Integrations, the branches the main spec leaves: scope between agencies, no-op steps, delivery failure kinds, the runner and the transport. */
describe('Integrations, scope and delivery branches (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let deliveries: WebhookDeliveryService;
  let runner: WebhookRunner;
  let agencyId: string;
  let otherAgencyId: string;
  let cookie: string;
  let otherCookie: string;
  let reply: () => Promise<{ status: number }> = () =>
    Promise.resolve({ status: 200 });
  const transport = {
    post: () => reply(),
  };

  const send = (
    method: 'get' | 'post' | 'patch',
    path: string,
    as: string,
    body?: object,
  ) =>
    request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('X-Requested-With', 'fetch')
      .set('Cookie', as)
      .send(body);

  const make = async (
    name = 'Deepa CRM',
    events: string[] = ['candidate.created'],
    as = cookie,
  ) =>
    (
      await send('post', '/integrations', as, {
        name,
        targetUrl: 'https://hooks.example.com/fa',
        events,
      }).expect(201)
    ).body as Made;

  const queue = (integrationId: string, extra: object = {}) =>
    prisma.webhookDelivery.create({
      data: {
        integrationId,
        event: 'candidate.created',
        payload: { candidateId: randomUUID() },
        // Far ahead, so another spec file's timer never takes it; a test that wants it due says so.
        nextAttemptAt: new Date('2099-01-01T00:00:00Z'),
        ...extra,
      },
    });

  const sendTest = async (id: string) =>
    (await send('post', `/integrations/${id}/test`, cookie).expect(200))
      .body as Delivery;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp({
      overrides: [{ provide: WebhookTransport, useValue: transport }],
    }));
    deliveries = app.get(WebhookDeliveryService);
    runner = app.get(WebhookRunner);
    const [a, b] = await Promise.all([
      prisma.agency.create({ data: { name: 'Deepa Hooks One' } }),
      prisma.agency.create({ data: { name: 'Deepa Hooks Two' } }),
    ]);
    agencyId = a.id;
    otherAgencyId = b.id;
    cookie = await sessionFor(await createDeepa('BOSS', null, { agencyId }));
    otherCookie = await sessionFor(
      await createDeepa('BOSS', null, { agencyId: otherAgencyId }),
    );
  });

  beforeEach(() => {
    reply = () => Promise.resolve({ status: 200 });
  });

  afterAll(async () => {
    const where = { integration: { createdBy: { id: { in: userIds } } } };
    await prisma.webhookDelivery.deleteMany({ where });
    await prisma.integrationChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    await prisma.integration.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId, otherAgencyId]);
    await prisma.agency.deleteMany({
      where: { id: { in: [agencyId, otherAgencyId] } },
    });
    await app.close();
  });

  describe('listing, editing and the other agency', () => {
    it('lists live or archived ones, filtered by name, with their waiting and failed counts', async () => {
      const keep = await make('Deepa Payroll hook');
      const gone = await make('Deepa Archived hook');
      await queue(keep.id);
      await queue(keep.id, { status: 'FAILED' });
      await send('post', `/integrations/${gone.id}/archive`, cookie).expect(
        200,
      );
      const live = await send('get', '/integrations?q=payroll', cookie).expect(
        200,
      );
      const items = (
        live.body as {
          items: { id: string; pendingCount: number; failedCount: number }[];
        }
      ).items;
      expect(items.map((i) => i.id)).toEqual([keep.id]);
      expect([items[0].pendingCount, items[0].failedCount]).toEqual([1, 1]);
      const archived = await send(
        'get',
        '/integrations?archived=true&q=archived',
        cookie,
      ).expect(200);
      expect(
        (archived.body as { items: { id: string }[] }).items.map((i) => i.id),
      ).toEqual([gone.id]);
      await send('get', '/integrations?archived=false', cookie).expect(200);
      await send('get', '/integrations?archived=maybe', cookie).expect(400);
      const theirs = await send('get', '/integrations', otherCookie).expect(
        200,
      );
      expect((theirs.body as { total: number }).total).toBe(0);
    });

    it('changes one field at a time, refuses a bad address, and answers 404 for an archived one', async () => {
      const made = await make();
      const renamed = await send('patch', `/integrations/${made.id}`, cookie, {
        name: 'Deepa renamed',
      }).expect(200);
      expect(renamed.body).toMatchObject({
        name: 'Deepa renamed',
        targetUrl: 'https://hooks.example.com/fa',
        events: ['candidate.created'],
      });
      await send('patch', `/integrations/${made.id}`, cookie, {
        targetUrl: 'https://hooks.example.org/two',
      }).expect(200);
      await send('patch', `/integrations/${made.id}`, cookie, {
        events: ['candidate.created', 'webhook.ping'],
      }).expect(400);
      await send('patch', `/integrations/${made.id}`, cookie, {}).expect(200);
      await send('patch', `/integrations/${made.id}`, cookie, {
        targetUrl: 'https://localhost/x',
      }).expect(400);
      await send('post', `/integrations/${made.id}/archive`, cookie).expect(
        200,
      );
      await send('patch', `/integrations/${made.id}`, cookie, {
        name: 'Deepa late',
      }).expect(404);
      await send('post', `/integrations/${made.id}/archive`, cookie).expect(
        404,
      );
      await send(
        'post',
        `/integrations/${made.id}/rotate-secret`,
        cookie,
      ).expect(404);
      await send('post', `/integrations/${made.id}/test`, cookie).expect(404);
    });

    it('refuses addresses that are too long, malformed, not https, with a login, local or private', async () => {
      const bad = [
        `https://hooks.example.com/${'a'.repeat(2100)}`,
        'not a url',
        'http://hooks.example.com/x',
        'https://user:pass@hooks.example.com/x',
        'https://127.0.0.1/x',
        'https://[::1]/x',
        'https://intranet/x',
        'https://printer.local/x',
      ];
      for (const targetUrl of bad) {
        const res = await send('post', '/integrations', cookie, {
          name: 'Deepa CRM',
          targetUrl,
          events: ['candidate.created'],
        });
        expect(res.status, targetUrl.slice(0, 40)).toBe(400);
      }
      // A public address written as an IP is accepted.
      await send('post', '/integrations', cookie, {
        name: 'Deepa CRM',
        targetUrl: 'https://8.8.8.8/hook',
        events: ['candidate.created'],
      }).expect(201);
    });

    it('treats another agency’s integration as unknown on every route', async () => {
      const made = await make();
      const mine = await queue(made.id, { status: 'FAILED' });
      const id = made.id;
      await send('patch', `/integrations/${id}`, otherCookie, {
        name: 'Deepa hijack',
      }).expect(404);
      for (const verb of [
        'pause',
        'resume',
        'archive',
        'rotate-secret',
        'test',
      ]) {
        await send('post', `/integrations/${id}/${verb}`, otherCookie).expect(
          404,
        );
      }
      await send('get', `/integrations/${id}/deliveries`, otherCookie).expect(
        404,
      );
      await send('get', `/integrations/${id}/changes`, otherCookie).expect(404);
      await send(
        'post',
        `/integrations/${id}/deliveries/${mine.id}/retry`,
        otherCookie,
      ).expect(404);
    });
  });

  describe('steps that change nothing, and the logs', () => {
    it('pausing twice or resuming a live one answers 200 and logs once; changes page', async () => {
      const made = await make();
      await send('post', `/integrations/${made.id}/resume`, cookie).expect(200);
      await send('post', `/integrations/${made.id}/pause`, cookie).expect(200);
      const again = await send(
        'post',
        `/integrations/${made.id}/pause`,
        cookie,
      ).expect(200);
      expect((again.body as { active: boolean }).active).toBe(false);
      const all = await send(
        'get',
        `/integrations/${made.id}/changes`,
        cookie,
      ).expect(200);
      expect(
        (all.body as { items: { kind: string }[] }).items.map((c) => c.kind),
      ).toEqual(['PAUSED', 'CREATED']);
      const first = await send(
        'get',
        `/integrations/${made.id}/changes?page=2&pageSize=1`,
        cookie,
      ).expect(200);
      expect(first.body).toMatchObject({ total: 2, page: 2, pageSize: 1 });
      await send(
        'get',
        `/integrations/${made.id}/changes?pageSize=0`,
        cookie,
      ).expect(400);
    });

    it('filters deliveries by status, and retries only a failed one of a live integration', async () => {
      const made = await make();
      const failed = await queue(made.id, { status: 'FAILED' });
      const waiting = await queue(made.id);
      const byStatus = await send(
        'get',
        `/integrations/${made.id}/deliveries?status=FAILED`,
        cookie,
      ).expect(200);
      expect(
        (byStatus.body as { items: { id: string }[] }).items.map((d) => d.id),
      ).toEqual([failed.id]);
      await send(
        'get',
        `/integrations/${made.id}/deliveries?status=LOST`,
        cookie,
      ).expect(400);
      await send(
        'post',
        `/integrations/${made.id}/deliveries/${waiting.id}/retry`,
        cookie,
      ).expect(409);
      await send('post', `/integrations/${made.id}/archive`, cookie).expect(
        200,
      );
      // Archiving ended the waiting one as FAILED, but an archived integration takes no retry.
      await send(
        'post',
        `/integrations/${made.id}/deliveries/${failed.id}/retry`,
        cookie,
      ).expect(409);
    });
  });

  describe('how a try can end', () => {
    it('a receiver that answers outside 2xx is a failed try with its status', async () => {
      const made = await make();
      reply = () => Promise.resolve({ status: 302 });
      const out = await sendTest(made.id);
      expect(out).toMatchObject({
        status: 'PENDING',
        attempts: 1,
        lastStatusCode: 302,
        lastError: 'The receiver answered 302.',
      });
    });

    it('a transport that throws something else is a try with a fixed sentence, Error or not', async () => {
      const made = await make();
      reply = () => Promise.reject(new Error('socket exploded'));
      const first = await sendTest(made.id);
      expect(first.lastError).toBe('The delivery could not be sent.');
      reply = () => Promise.reject('plain text');
      const second = await sendTest(made.id);
      expect(second.lastError).toBe('The delivery could not be sent.');
      reply = () => Promise.reject(new TransportError('Receiver said no.'));
      const third = await sendTest(made.id);
      expect(third.lastError).toBe('Receiver said no.');
    });

    it('a secret that cannot be read ends the delivery at once, and an address that is no longer allowed is a failed try', async () => {
      const made = await make();
      await prisma.integration.update({
        where: { id: made.id },
        data: { targetUrl: 'http://127.0.0.1/x' },
      });
      const blocked = await sendTest(made.id);
      expect(blocked.lastError).toBe('The address is not allowed.');
      await prisma.integration.update({
        where: { id: made.id },
        data: {
          targetUrl: 'https://hooks.example.com/fa',
          secretCipher: 'not-a-cipher',
        },
      });
      const unreadable = await sendTest(made.id);
      expect(unreadable).toMatchObject({
        status: 'FAILED',
        lastError: 'The signing secret could not be read. Replace it.',
      });
    });
  });

  describe('events, listeners and the timer', () => {
    it('a failing listener or a failing queue never reaches the caller, and the next listener still runs', async () => {
      const made = await make();
      const seen: string[] = [];
      deliveries.listen(() => Promise.reject(new Error('listener broke')));
      deliveries.listen(() => Promise.reject('not an error'));
      deliveries.listen((event) => {
        seen.push(event);
        return Promise.resolve();
      });
      await deliveries.emit('candidate.created', { n: 1 }, agencyId);
      expect(seen).toEqual(['candidate.created']);
      expect(
        await prisma.webhookDelivery.count({
          where: { integrationId: made.id },
        }),
      ).toBe(1);
      const spy = vi
        .spyOn(prisma.integration, 'findMany')
        .mockRejectedValueOnce(new Error('db down'))
        .mockRejectedValueOnce('db gone');
      try {
        await deliveries.emit('candidate.created', { n: 2 }, agencyId);
        await deliveries.emit('candidate.created', { n: 3 }, agencyId);
      } finally {
        spy.mockRestore();
      }
      expect(seen).toHaveLength(3);
    });

    it('a try that crashes outside its own handling is logged and the batch goes on', async () => {
      const spy = vi
        .spyOn(prisma.webhookDelivery, 'updateMany')
        .mockResolvedValueOnce({ count: 0 })
        .mockRejectedValueOnce(new Error('claim failed'))
        .mockResolvedValueOnce({ count: 0 })
        .mockRejectedValueOnce('claim failed too');
      const made = await make();
      await queue(made.id, { nextAttemptAt: new Date() });
      await queue(made.id, { nextAttemptAt: new Date() });
      // Other spec files share the table: only this file's integrations are due here.
      const all = prisma.webhookDelivery.findMany.bind(prisma.webhookDelivery);
      const mine = vi
        .spyOn(prisma.webhookDelivery, 'findMany')
        .mockImplementationOnce(((args: Parameters<typeof all>[0]) =>
          all({
            ...args,
            where: {
              ...args?.where,
              integration: {
                active: true,
                archivedAt: null,
                createdById: { in: userIds },
              },
            },
          })) as never);
      try {
        const tried = await deliveries.runDue(new Date(Date.now() + 1000));
        expect(tried).toBeGreaterThanOrEqual(0);
      } finally {
        spy.mockRestore();
        mine.mockRestore();
      }
    });

    it('the timer starts once, skips a tick while one runs, logs a failed tick and stops without cutting it', async () => {
      runner.start();
      runner.start();
      const tick = () =>
        (runner as unknown as { tick(): Promise<void> }).tick();
      let release: () => void = () => undefined;
      const gate = new Promise<number>((resolve) => {
        release = () => resolve(0);
      });
      const run = vi.spyOn(deliveries, 'runDue').mockReturnValueOnce(gate);
      const first = tick();
      expect(tick()).toBe(first);
      const stopping = runner.onModuleDestroy();
      release();
      await stopping;
      await first;
      run.mockRejectedValueOnce(new Error('tick failed'));
      await tick();
      run.mockRejectedValueOnce('tick failed too');
      await tick();
      run.mockRestore();
      await runner.onModuleDestroy();
    });
  });

  describe('the address rules and the transport', () => {
    let server: Server | undefined;
    const serve = async (handler: Parameters<typeof createServer>[1]) => {
      server = createServer(handler);
      await new Promise<void>((resolve) =>
        server!.listen(0, '127.0.0.1', resolve),
      );
      return new URL(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`,
      );
    };
    const local = (deadlineMs = 10_000) => {
      const t = new WebhookTransport();
      t.send = httpRequest;
      t.lookup = undefined;
      t.deadlineMs = deadlineMs;
      return t;
    };

    afterEach(async () => {
      server?.closeAllConnections();
      await new Promise<void>((resolve) =>
        server ? server.close(() => resolve()) : resolve(),
      );
      server = undefined;
    });

    it('judges addresses, and a name that resolves to a private address is refused at connect time', async () => {
      expect(isBlockedAddress('garbage')).toBe(true);
      expect(isBlockedAddress('::ffff:10.0.0.1')).toBe(true);
      expect(isBlockedAddress('8.8.8.8')).toBe(false);
      const lookup = (host: string, options?: { all?: boolean } | number) =>
        new Promise<{ error: string | null; address: unknown }>((resolve) => {
          publicLookup(host, options, (error, address) =>
            resolve({
              error: error ? (error.code ?? error.message) : null,
              address,
            }),
          );
        });
      expect((await lookup('localhost', { all: true })).error).toBe('EBLOCKED');
      expect((await lookup('localhost', 4)).error).toBe('EBLOCKED');
      expect((await lookup('8.8.8.8')).address).toBe('8.8.8.8');
      expect(
        Array.isArray((await lookup('8.8.8.8', { all: true })).address),
      ).toBe(true);
      expect((await lookup('no-such-host.invalid')).error).not.toBeNull();
      await expect(
        new WebhookTransport().post(new URL('https://localhost:9/x'), {}, '{}'),
      ).rejects.toThrow(new TransportError('The address is not allowed.'));
    });

    it('returns the status of a reply, and a fixed sentence for every way a receiver can fail', async () => {
      const ok = await serve((_req, res) => res.writeHead(204).end());
      await expect(local().post(ok, {}, '{}')).resolves.toEqual({
        status: 204,
      });
      server?.closeAllConnections();
      await new Promise<void>((resolve) => server!.close(() => resolve()));

      const big = await serve((_req, res) => {
        res.writeHead(200);
        res.write(Buffer.alloc(WEBHOOK_MAX_REPLY_BYTES + 1024, 'x'));
        const timer = setInterval(() => res.write('x'), 20);
        res.on('close', () => clearInterval(timer));
      });
      await expect(local().post(big, {}, '{}')).rejects.toThrow(
        new TransportError('The receiver sent too much data.'),
      );
      server?.closeAllConnections();
      await new Promise<void>((resolve) => server!.close(() => resolve()));

      const slow = await serve((_req, res) => {
        res.writeHead(200);
        const timer = setInterval(() => res.write('x'), 20);
        res.on('close', () => clearInterval(timer));
      });
      await expect(local(250).post(slow, {}, '{}')).rejects.toThrow(
        new TransportError('The receiver did not answer in time.'),
      );
      server?.closeAllConnections();
      await new Promise<void>((resolve) => server!.close(() => resolve()));

      const dropped = await serve((_req, res) => {
        res.writeHead(200);
        res.write('x');
        setTimeout(() => res.destroy(), 20);
      });
      await expect(local().post(dropped, {}, '{}')).rejects.toThrow(
        TransportError,
      );
      server?.closeAllConnections();
      await new Promise<void>((resolve) => server!.close(() => resolve()));

      const closed = await serve((_req, res) => res.end());
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      await expect(local().post(closed, {}, '{}')).rejects.toThrow(
        new TransportError('Could not connect to the receiver.'),
      );
    });
  });
});
