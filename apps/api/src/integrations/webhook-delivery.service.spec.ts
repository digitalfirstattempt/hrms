import { WEBHOOK_MAX_ATTEMPTS, WEBHOOK_MAX_PENDING } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { IntegrationSecret } from './integration-secret.js';
import { WebhookDeliveryService } from './webhook-delivery.service.js';
import { signWebhook } from './webhook-signature.js';
import { TransportError, type WebhookTransport } from './webhook-transport.js';

const NOW = new Date('2026-11-13T06:00:00Z');
const AGENCY = '00000000-0000-4000-8000-000000000001';

function dueRow(over: Record<string, unknown> = {}) {
  return {
    id: 'd1',
    event: 'candidate.created',
    payload: { candidateId: 'c1' },
    attempts: 0,
    nextAttemptAt: new Date('2026-11-13T05:59:00Z'),
    createdAt: new Date('2026-11-13T05:58:00Z'),
    integration: {
      id: 'i1',
      targetUrl: 'https://example.com/hook',
      secretCipher: 'sealed',
    },
    ...over,
  };
}

function setup() {
  const db = {
    integration: { findMany: vi.fn().mockResolvedValue([]) },
    webhookDelivery: {
      groupBy: vi.fn().mockResolvedValue([]),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn(),
    },
  };
  const secrets = { open: vi.fn().mockReturnValue('whsec_plain') };
  const transport = { post: vi.fn().mockResolvedValue({ status: 200 }) };
  const service = new WebhookDeliveryService(
    db as unknown as PrismaService,
    secrets as unknown as IntegrationSecret,
    transport as unknown as WebhookTransport,
  );
  return { db, secrets, transport, service };
}

/** The `data` of the update that settles a try: the last updateMany call. */
function settled(db: ReturnType<typeof setup>['db']) {
  return db.webhookDelivery.updateMany.mock.calls.at(-1)![0] as {
    where: { id: string; status: string; attempts: number };
    data: Record<string, unknown>;
  };
}

describe('WebhookDeliveryService.emit', () => {
  it('queues one delivery per live subscribed integration of the event agency only', async () => {
    const { db, service } = setup();
    db.integration.findMany.mockResolvedValue([{ id: 'i1' }, { id: 'i2' }]);
    await service.emit('candidate.created', { candidateId: 'c1' }, AGENCY);
    expect(db.integration.findMany).toHaveBeenCalledWith({
      where: {
        active: true,
        archivedAt: null,
        events: { has: 'candidate.created' },
        createdBy: { agencyId: AGENCY },
      },
      select: { id: true },
    });
    const data = (
      db.webhookDelivery.createMany.mock.calls[0]![0] as {
        data: { integrationId: string; event: string }[];
      }
    ).data;
    expect(data.map((d) => d.integrationId)).toEqual(['i1', 'i2']);
    expect(data[0]!.event).toBe('candidate.created');
  });

  it('queues nothing when no integration subscribed', async () => {
    const { db, service } = setup();
    await service.emit('invoice.issued', {}, AGENCY);
    expect(db.webhookDelivery.createMany).not.toHaveBeenCalled();
  });

  it('drops the event for an integration whose queue is full and keeps the others', async () => {
    const { db, service } = setup();
    db.integration.findMany.mockResolvedValue([{ id: 'i1' }, { id: 'i2' }]);
    db.webhookDelivery.groupBy.mockResolvedValue([
      { integrationId: 'i1', _count: { _all: WEBHOOK_MAX_PENDING } },
      { integrationId: 'i2', _count: { _all: WEBHOOK_MAX_PENDING - 1 } },
    ]);
    await service.emit('candidate.created', {}, AGENCY);
    const data = (
      db.webhookDelivery.createMany.mock.calls[0]![0] as {
        data: { integrationId: string }[];
      }
    ).data;
    expect(data.map((d) => d.integrationId)).toEqual(['i2']);
  });

  it('never throws into the caller when queueing fails', async () => {
    const { db, service } = setup();
    db.integration.findMany.mockRejectedValue(new TypeError('db down'));
    await expect(
      service.emit('candidate.created', {}, AGENCY),
    ).resolves.toBeUndefined();
  });

  it('tells every listener after queueing, and one failing listener does not stop the next', async () => {
    const { service } = setup();
    const calls: string[] = [];
    service.listen(async () => {
      calls.push('a');
      throw new RangeError('boom');
    });
    service.listen(async (event, data, agencyId) => {
      calls.push(`b:${event}:${agencyId}:${JSON.stringify(data)}`);
    });
    await service.emit('joining.scheduled', { id: 1 }, AGENCY);
    expect(calls).toEqual(['a', `b:joining.scheduled:${AGENCY}:{"id":1}`]);
  });
});

describe('WebhookDeliveryService.runDue', () => {
  it('first closes a row whose every try is used, then sends what is due', async () => {
    const { db, service } = setup();
    db.webhookDelivery.findMany.mockResolvedValue([dueRow()]);
    await expect(service.runDue(NOW)).resolves.toBe(1);
    const first = db.webhookDelivery.updateMany.mock.calls[0]![0] as {
      where: { attempts: { gte: number } };
      data: { status: string };
    };
    expect(first.where.attempts).toEqual({ gte: WEBHOOK_MAX_ATTEMPTS });
    expect(first.data.status).toBe('FAILED');
  });

  it('counts only the tries it won the claim for', async () => {
    const { db, service } = setup();
    db.webhookDelivery.findMany.mockResolvedValue([
      dueRow(),
      dueRow({ id: 'd2' }),
    ]);
    db.webhookDelivery.updateMany
      .mockResolvedValueOnce({ count: 0 }) // the closing sweep
      .mockResolvedValueOnce({ count: 0 }) // d1 claimed by another tick
      .mockResolvedValue({ count: 1 });
    await expect(service.runDue(NOW)).resolves.toBe(1);
  });

  it('logs a crashed try and still finishes the batch', async () => {
    const { db, service } = setup();
    db.webhookDelivery.findMany.mockResolvedValue([dueRow()]);
    db.webhookDelivery.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockRejectedValueOnce(new TypeError('db down'));
    await expect(service.runDue(NOW)).resolves.toBe(0);
  });
});

describe('WebhookDeliveryService.sendNow', () => {
  it('sends a pending delivery and does nothing for one already finished', async () => {
    const { db, transport, service } = setup();
    db.webhookDelivery.findFirst.mockResolvedValue(dueRow());
    await service.sendNow('d1');
    expect(transport.post).toHaveBeenCalledTimes(1);
    db.webhookDelivery.findFirst.mockResolvedValue(null);
    await service.sendNow('d2');
    expect(transport.post).toHaveBeenCalledTimes(1);
  });
});

describe('WebhookDeliveryService delivery outcomes', () => {
  async function run(
    setupFn: (ctx: ReturnType<typeof setup>) => void,
    row = dueRow(),
  ) {
    const ctx = setup();
    setupFn(ctx);
    ctx.db.webhookDelivery.findMany.mockResolvedValue([row]);
    await ctx.service.runDue(NOW);
    return ctx;
  }

  it('signs the body with the stored secret and sends the event headers', async () => {
    const { transport } = await run(() => undefined);
    const [url, headers, body] = transport.post.mock.calls[0] as [
      URL,
      Record<string, string>,
      string,
    ];
    expect(url.href).toBe('https://example.com/hook');
    const timestamp = String(Math.floor(NOW.getTime() / 1000));
    expect(headers).toMatchObject({
      'X-FA-Event': 'candidate.created',
      'X-FA-Delivery': 'd1',
      'X-FA-Timestamp': timestamp,
      'X-FA-Signature': signWebhook('whsec_plain', timestamp, body),
    });
    expect(JSON.parse(body)).toMatchObject({
      id: 'd1',
      event: 'candidate.created',
      data: { candidateId: 'c1' },
    });
  });

  it('marks a 2xx answer delivered, guarded on the try count the claim made', async () => {
    const { db } = await run(() => undefined);
    const done = settled(db);
    expect(done.where).toEqual({ id: 'd1', status: 'PENDING', attempts: 1 });
    expect(done.data).toMatchObject({
      status: 'DELIVERED',
      lastStatusCode: 200,
      lastError: null,
    });
  });

  it('retries a non-2xx answer after one minute and keeps the status code', async () => {
    const { db } = await run(({ transport }) => {
      transport.post.mockResolvedValue({ status: 503 });
    });
    const done = settled(db);
    expect(done.data).toMatchObject({
      status: 'PENDING',
      lastStatusCode: 503,
      lastError: 'The receiver answered 503.',
    });
    expect((done.data.nextAttemptAt as Date).getTime()).toBe(
      NOW.getTime() + 60_000,
    );
  });

  it('waits longer after each failed try', async () => {
    const { db } = await run(
      ({ transport }) => transport.post.mockResolvedValue({ status: 500 }),
      dueRow({ attempts: 2 }),
    );
    const done = settled(db);
    expect((done.data.nextAttemptAt as Date).getTime()).toBe(
      NOW.getTime() + 30 * 60_000,
    );
  });

  it('ends as FAILED on the last try', async () => {
    const { db } = await run(
      ({ transport }) => transport.post.mockResolvedValue({ status: 500 }),
      dueRow({ attempts: WEBHOOK_MAX_ATTEMPTS - 1 }),
    );
    expect(settled(db).data).toMatchObject({
      status: 'FAILED',
      lastStatusCode: 500,
    });
  });

  it('records a transport error with its own sentence and no status code', async () => {
    const { db } = await run(({ transport }) => {
      transport.post.mockRejectedValue(
        new TransportError('The receiver did not answer in time.'),
      );
    });
    expect(settled(db).data).toMatchObject({
      status: 'PENDING',
      lastStatusCode: null,
      lastError: 'The receiver did not answer in time.',
    });
  });

  it('records an unexpected error as a generic sentence, never its message', async () => {
    const { db } = await run(({ transport }) => {
      transport.post.mockRejectedValue(
        new TypeError('secret detail https://x'),
      );
    });
    expect(settled(db).data.lastError).toBe('The delivery could not be sent.');
  });

  it('fails at once, without sending, when the stored address is no longer allowed', async () => {
    const { db, transport } = await run(
      () => undefined,
      dueRow({
        integration: {
          id: 'i1',
          targetUrl: 'https://127.0.0.1/x',
          secretCipher: 's',
        },
      }),
    );
    expect(transport.post).not.toHaveBeenCalled();
    expect(settled(db).data.lastError).toBe('The address is not allowed.');
  });

  it('fails for good when the signing secret cannot be read, telling the owner to replace it', async () => {
    const { db, transport } = await run(({ secrets }) => {
      secrets.open.mockImplementation(() => {
        throw new Error('bad tag');
      });
    });
    expect(transport.post).not.toHaveBeenCalled();
    expect(settled(db).data).toMatchObject({
      status: 'FAILED',
      lastError: 'The signing secret could not be read. Replace it.',
    });
  });
});
