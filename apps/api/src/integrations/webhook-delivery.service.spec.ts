import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  WEBHOOK_MAX_ATTEMPTS,
  WEBHOOK_MAX_PENDING,
  WEBHOOK_RETRY_MINUTES,
} from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { IntegrationSecret } from './integration-secret.js';
import { WebhookDeliveryService } from './webhook-delivery.service.js';
import { signWebhook } from './webhook-signature.js';
import { TransportError, type WebhookTransport } from './webhook-transport.js';

const AGENCY = 'agency-1';
const NOW = new Date('2026-12-05T10:00:00Z');
const MIN = 60_000;
const INTERRUPTED =
  'The server stopped during the last try. It may not have gone out.';

type Row = {
  id: string;
  event: string;
  payload: { name: string };
  attempts: number;
  nextAttemptAt: Date;
  createdAt: Date;
  integration: { id: string; targetUrl: string; secretCipher: string };
};

const row = (over: Partial<Row> = {}): Row => ({
  id: 'd1',
  event: 'candidate.created',
  payload: { name: 'Deepa' },
  attempts: 0,
  nextAttemptAt: new Date('2026-12-05T09:59:00Z'),
  createdAt: new Date('2026-12-05T09:58:00Z'),
  integration: {
    id: 'i1',
    targetUrl: 'https://hooks.example.com/a',
    secretCipher: 'cipher',
  },
  ...over,
});

function setup() {
  const webhookDelivery = {
    groupBy: vi.fn().mockResolvedValue([]),
    createMany: vi.fn().mockResolvedValue({ count: 0 }),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
  };
  const integration = { findMany: vi.fn().mockResolvedValue([]) };
  const prisma = { webhookDelivery, integration } as unknown as PrismaService;
  const secrets = {
    open: vi.fn().mockReturnValue('whsec_test'),
  } as unknown as IntegrationSecret;
  const post = vi.fn().mockResolvedValue({ status: 200 });
  const transport = { post } as unknown as WebhookTransport;
  const service = new WebhookDeliveryService(prisma, secrets, transport);
  return { service, webhookDelivery, integration, secrets, post };
}

let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  error = vi
    .spyOn(Logger.prototype, 'error')
    .mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('WebhookDeliveryService.emit', () => {
  it('queues one PENDING row per live subscribed integration of the event agency', async () => {
    const { service, integration, webhookDelivery } = setup();
    integration.findMany.mockResolvedValue([{ id: 'i1' }, { id: 'i2' }]);
    await service.emit('candidate.created', { name: 'Deepa' }, AGENCY);
    expect(integration.findMany).toHaveBeenCalledWith({
      where: {
        active: true,
        archivedAt: null,
        events: { has: 'candidate.created' },
        createdBy: { agencyId: AGENCY },
      },
      select: { id: true },
    });
    expect(webhookDelivery.groupBy).toHaveBeenCalledWith({
      by: ['integrationId'],
      where: { integrationId: { in: ['i1', 'i2'] }, status: 'PENDING' },
      _count: { _all: true },
    });
    const data = webhookDelivery.createMany.mock.calls[0]?.[0].data;
    expect(data).toHaveLength(2);
    expect(data[0]).toMatchObject({
      integrationId: 'i1',
      event: 'candidate.created',
      payload: { name: 'Deepa' },
    });
    expect(data[1]).toMatchObject({ integrationId: 'i2' });
    expect(data[0].nextAttemptAt).toBeInstanceOf(Date);
  });

  it('writes nothing for an event nobody subscribed to, and still calls the listeners', async () => {
    const { service, webhookDelivery } = setup();
    const listener = vi.fn().mockResolvedValue(undefined);
    service.listen(listener);
    await service.emit('invoice.issued', { n: 1 }, AGENCY);
    expect(webhookDelivery.groupBy).not.toHaveBeenCalled();
    expect(webhookDelivery.createMany).not.toHaveBeenCalled();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith('invoice.issued', { n: 1 }, AGENCY);
  });

  it('skips an integration at the pending cap and warns; one below the cap still queues', async () => {
    const { service, integration, webhookDelivery } = setup();
    integration.findMany.mockResolvedValue([{ id: 'i1' }, { id: 'i2' }]);
    webhookDelivery.groupBy.mockResolvedValue([
      { integrationId: 'i1', _count: { _all: WEBHOOK_MAX_PENDING } },
      { integrationId: 'i2', _count: { _all: WEBHOOK_MAX_PENDING - 1 } },
    ]);
    await service.emit('candidate.created', {}, AGENCY);
    const data = webhookDelivery.createMany.mock.calls[0]?.[0].data as {
      integrationId: string;
    }[];
    expect(data.map((d) => d.integrationId)).toEqual(['i2']);
    expect(warn).toHaveBeenCalledWith(
      'Webhook queue full for 1 integration(s); dropped candidate.created.',
    );
  });

  it('does not warn when no integration is full', async () => {
    const { service, integration } = setup();
    integration.findMany.mockResolvedValue([{ id: 'i1' }]);
    await service.emit('candidate.created', {}, AGENCY);
    expect(warn).not.toHaveBeenCalled();
  });

  it('logs a queue failure by error name only and never throws; listeners still run', async () => {
    const { service, integration } = setup();
    integration.findMany.mockRejectedValue(
      new TypeError('secret query args here'),
    );
    const listener = vi.fn().mockResolvedValue(undefined);
    service.listen(listener);
    await expect(
      service.emit('candidate.created', {}, AGENCY),
    ).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith(
      'Could not queue candidate.created: TypeError',
    );
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('names a non-Error queue failure as unknown', async () => {
    const { service, integration } = setup();
    integration.findMany.mockRejectedValue('boom');
    await service.emit('candidate.created', {}, AGENCY);
    expect(error).toHaveBeenCalledWith(
      'Could not queue candidate.created: unknown error',
    );
  });

  it('logs a throwing listener by name and runs the next one', async () => {
    const { service } = setup();
    const first = vi.fn().mockRejectedValue(new Error('private detail'));
    const second = vi.fn().mockResolvedValue(undefined);
    service.listen(first);
    service.listen(second);
    await expect(
      service.emit('candidate.created', {}, AGENCY),
    ).resolves.toBeUndefined();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      'A listener failed on candidate.created: Error',
    );
  });

  it('runs the listeners after the rows are queued', async () => {
    const { service, integration, webhookDelivery } = setup();
    integration.findMany.mockResolvedValue([{ id: 'i1' }]);
    const order: string[] = [];
    webhookDelivery.createMany.mockImplementation(() => {
      order.push('queued');
      return Promise.resolve({ count: 1 });
    });
    service.listen(() => {
      order.push('listener');
      return Promise.resolve();
    });
    await service.emit('candidate.created', {}, AGENCY);
    expect(order).toEqual(['queued', 'listener']);
  });
});

describe('WebhookDeliveryService.runDue', () => {
  it('closes exhausted PENDING rows as FAILED before it reads what is due', async () => {
    const { service, webhookDelivery } = setup();
    const order: string[] = [];
    webhookDelivery.updateMany.mockImplementation(() => {
      order.push('close');
      return Promise.resolve({ count: 1 });
    });
    webhookDelivery.findMany.mockImplementation(() => {
      order.push('read');
      return Promise.resolve([]);
    });
    await service.runDue(NOW);
    expect(order).toEqual(['close', 'read']);
    expect(webhookDelivery.updateMany).toHaveBeenCalledWith({
      where: {
        status: 'PENDING',
        attempts: { gte: WEBHOOK_MAX_ATTEMPTS },
        nextAttemptAt: { lte: NOW },
      },
      data: { status: 'FAILED', lastError: INTERRUPTED },
    });
  });

  it('reads only due, unexhausted rows of live integrations, oldest first, at most 20', async () => {
    const { service, webhookDelivery, post } = setup();
    await expect(service.runDue(NOW)).resolves.toBe(0);
    expect(post).not.toHaveBeenCalled();
    const arg = webhookDelivery.findMany.mock.calls[0]?.[0];
    expect(arg.where).toEqual({
      status: 'PENDING',
      attempts: { lt: WEBHOOK_MAX_ATTEMPTS },
      nextAttemptAt: { lte: NOW },
      integration: { active: true, archivedAt: null },
    });
    expect(arg.orderBy).toEqual([{ nextAttemptAt: 'asc' }, { id: 'asc' }]);
    expect(arg.take).toBe(20);
  });

  it('claims with a guarded update on id, status, try count and due time', async () => {
    const { service, webhookDelivery } = setup();
    const due = row();
    webhookDelivery.findMany.mockResolvedValue([due]);
    await service.runDue(NOW);
    // call 0 closes exhausted rows, call 1 is the claim
    expect(webhookDelivery.updateMany.mock.calls[1]?.[0]).toEqual({
      where: {
        id: 'd1',
        status: 'PENDING',
        attempts: 0,
        nextAttemptAt: due.nextAttemptAt,
        AND: { attempts: { lt: WEBHOOK_MAX_ATTEMPTS } },
      },
      data: {
        attempts: { increment: 1 },
        nextAttemptAt: new Date(NOW.getTime() + 2 * MIN),
      },
    });
  });

  it('does not count or send a claim that lost the race', async () => {
    const { service, webhookDelivery, post } = setup();
    webhookDelivery.findMany.mockResolvedValue([row()]);
    webhookDelivery.updateMany
      .mockResolvedValueOnce({ count: 0 }) // close exhausted
      .mockResolvedValueOnce({ count: 0 }); // claim lost
    await expect(service.runDue(NOW)).resolves.toBe(0);
    expect(post).not.toHaveBeenCalled();
    expect(webhookDelivery.updateMany).toHaveBeenCalledTimes(2);
  });

  it('counts only the rows it tried and survives one row crashing', async () => {
    const { service, webhookDelivery, post } = setup();
    webhookDelivery.findMany.mockResolvedValue([
      row({ id: 'd1' }),
      row({ id: 'd2' }),
    ]);
    // The first row's outcome cannot be saved: its attempt rejects, the second still goes out.
    webhookDelivery.updateMany.mockImplementation(
      (args: { where: { id?: string }; data: { status?: string } }) =>
        args.where.id === 'd1' && args.data.status === 'DELIVERED'
          ? Promise.reject(new RangeError('db down'))
          : Promise.resolve({ count: 1 }),
    );
    post.mockResolvedValue({ status: 200 });
    await expect(service.runDue(NOW)).resolves.toBe(1);
    expect(post).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledWith('Webhook try crashed: RangeError');
  });
});

describe('WebhookDeliveryService delivery outcomes', () => {
  /** The write that ends the claimed try (call 0 closes exhausted rows, call 1 claims, call 2 finishes). */
  const finishCall = (
    webhookDelivery: ReturnType<typeof setup>['webhookDelivery'],
  ) => webhookDelivery.updateMany.mock.calls[2]?.[0];

  it.each([200, 204, 299])('marks a %s answer DELIVERED', async (status) => {
    const { service, webhookDelivery, post } = setup();
    webhookDelivery.findMany.mockResolvedValue([row({ attempts: 1 })]);
    post.mockResolvedValue({ status });
    await service.runDue(NOW);
    const call = finishCall(webhookDelivery);
    expect(call.where).toEqual({ id: 'd1', status: 'PENDING', attempts: 2 });
    expect(call.data).toMatchObject({
      status: 'DELIVERED',
      lastStatusCode: status,
      lastError: null,
    });
    expect(call.data.deliveredAt).toBeInstanceOf(Date);
  });

  it.each([199, 300, 301, 404])(
    'treats a %s answer as a failed try, not DELIVERED',
    async (status) => {
      const { service, webhookDelivery, post } = setup();
      webhookDelivery.findMany.mockResolvedValue([row()]);
      post.mockResolvedValue({ status });
      await service.runDue(NOW);
      const call = finishCall(webhookDelivery);
      expect(call.data.status).toBe('PENDING');
      expect(call.data.lastStatusCode).toBe(status);
      expect(call.data.lastError).toBe(`The receiver answered ${status}.`);
    },
  );

  it('retries a non-2xx answer after the first wait', async () => {
    const { service, webhookDelivery, post } = setup();
    webhookDelivery.findMany.mockResolvedValue([row({ attempts: 0 })]);
    post.mockResolvedValue({ status: 500 });
    await service.runDue(NOW);
    const call = finishCall(webhookDelivery);
    expect(call.where).toEqual({ id: 'd1', status: 'PENDING', attempts: 1 });
    expect(call.data).toEqual({
      status: 'PENDING',
      lastStatusCode: 500,
      lastError: 'The receiver answered 500.',
      nextAttemptAt: new Date(
        NOW.getTime() + (WEBHOOK_RETRY_MINUTES[0] ?? 0) * MIN,
      ),
    });
  });

  it.each([0, 1, 2, 3])(
    'waits the scheduled minutes before retry after claimed try %i',
    async (previous) => {
      const { service, webhookDelivery, post } = setup();
      webhookDelivery.findMany.mockResolvedValue([row({ attempts: previous })]);
      post.mockResolvedValue({ status: 503 });
      await service.runDue(NOW);
      const call = finishCall(webhookDelivery);
      expect(call.data.status).toBe('PENDING');
      expect(call.data.nextAttemptAt).toEqual(
        new Date(NOW.getTime() + (WEBHOOK_RETRY_MINUTES[previous] ?? 0) * MIN),
      );
    },
  );

  it('ends the fifth failed try as FAILED with no new due time', async () => {
    const { service, webhookDelivery, post } = setup();
    webhookDelivery.findMany.mockResolvedValue([
      row({ attempts: WEBHOOK_MAX_ATTEMPTS - 1 }),
    ]);
    post.mockResolvedValue({ status: 502 });
    await service.runDue(NOW);
    const call = finishCall(webhookDelivery);
    expect(call.where.attempts).toBe(WEBHOOK_MAX_ATTEMPTS);
    expect(call.data).toEqual({
      status: 'FAILED',
      lastStatusCode: 502,
      lastError: 'The receiver answered 502.',
    });
  });

  it('refuses a stored address that is no longer allowed without calling the transport', async () => {
    const { service, webhookDelivery, post } = setup();
    webhookDelivery.findMany.mockResolvedValue([
      row({
        integration: {
          id: 'i1',
          targetUrl: 'http://x.test/hook',
          secretCipher: 'c',
        },
      }),
    ]);
    await service.runDue(NOW);
    expect(post).not.toHaveBeenCalled();
    const call = finishCall(webhookDelivery);
    expect(call.data).toMatchObject({
      status: 'PENDING',
      lastStatusCode: null,
      lastError: 'The address is not allowed.',
    });
  });

  it('fails at once, with no retry, when the signing secret cannot be read', async () => {
    const { service, webhookDelivery, post, secrets } = setup();
    (secrets.open as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error('bad key');
    });
    webhookDelivery.findMany.mockResolvedValue([row()]);
    await service.runDue(NOW);
    expect(post).not.toHaveBeenCalled();
    expect(finishCall(webhookDelivery).data).toEqual({
      status: 'FAILED',
      lastStatusCode: null,
      lastError: 'The signing secret could not be read. Replace it.',
    });
  });

  it('keeps a transport error sentence and retries', async () => {
    const { service, webhookDelivery, post } = setup();
    webhookDelivery.findMany.mockResolvedValue([row()]);
    post.mockRejectedValue(new TransportError('The receiver did not answer.'));
    await service.runDue(NOW);
    expect(finishCall(webhookDelivery).data).toMatchObject({
      status: 'PENDING',
      lastStatusCode: null,
      lastError: 'The receiver did not answer.',
    });
  });

  it('turns an unknown send error into the generic line, logs only its name, and retries', async () => {
    const { service, webhookDelivery, post } = setup();
    webhookDelivery.findMany.mockResolvedValue([row()]);
    post.mockRejectedValue(new TypeError('https://private.example/?token=1'));
    await service.runDue(NOW);
    expect(finishCall(webhookDelivery).data).toMatchObject({
      status: 'PENDING',
      lastStatusCode: null,
      lastError: 'The delivery could not be sent.',
    });
    expect(error).toHaveBeenCalledWith('Webhook try failed: TypeError');
  });

  it('names a non-Error send failure as unknown', async () => {
    const { service, webhookDelivery, post } = setup();
    webhookDelivery.findMany.mockResolvedValue([row()]);
    post.mockRejectedValue('weird');
    await service.runDue(NOW);
    expect(error).toHaveBeenCalledWith('Webhook try failed: unknown error');
  });

  it('signs and shapes the request exactly', async () => {
    const { service, webhookDelivery, post } = setup();
    webhookDelivery.findMany.mockResolvedValue([row()]);
    await service.runDue(NOW);
    const [url, headers, body] = post.mock.calls[0] as [
      URL,
      Record<string, string>,
      string,
    ];
    expect(url.href).toBe('https://hooks.example.com/a');
    const timestamp = String(Math.floor(NOW.getTime() / 1000));
    expect(JSON.parse(body)).toEqual({
      id: 'd1',
      event: 'candidate.created',
      createdAt: '2026-12-05T09:58:00.000Z',
      data: { name: 'Deepa' },
    });
    expect(headers).toEqual({
      'Content-Type': 'application/json',
      'User-Agent': 'FirstAttempt-Webhooks/1',
      'X-FA-Event': 'candidate.created',
      'X-FA-Delivery': 'd1',
      'X-FA-Timestamp': timestamp,
      'X-FA-Signature': signWebhook('whsec_test', timestamp, body),
    });
  });

  it('opens the secret with the integration id and cipher', async () => {
    const { service, webhookDelivery, secrets } = setup();
    webhookDelivery.findMany.mockResolvedValue([row()]);
    await service.runDue(NOW);
    expect(secrets.open).toHaveBeenCalledWith('i1', 'cipher');
  });

  it('does not schedule a second send when saving a delivered answer fails', async () => {
    const { service, webhookDelivery, post } = setup();
    webhookDelivery.findMany.mockResolvedValue([row()]);
    post.mockResolvedValue({ status: 200 });
    webhookDelivery.updateMany.mockImplementation(
      (args: { data: { status?: string } }) =>
        args.data.status === 'DELIVERED'
          ? Promise.reject(new RangeError('db down'))
          : Promise.resolve({ count: 1 }),
    );
    await service.runDue(NOW);
    expect(post).toHaveBeenCalledTimes(1);
    // No write that schedules a retry (a PENDING outcome with a new due time) was attempted for a delivered answer.
    const retries = webhookDelivery.updateMany.mock.calls.filter(
      (c) => (c[0] as { data: { status?: string } }).data.status === 'PENDING',
    );
    expect(retries).toHaveLength(0);
    expect(error).toHaveBeenCalledWith('Webhook try crashed: RangeError');
  });

  it('guards the outcome on the try count the claim made, not the row it read', async () => {
    const { service, webhookDelivery } = setup();
    webhookDelivery.findMany.mockResolvedValue([row({ attempts: 2 })]);
    await service.runDue(NOW);
    expect(finishCall(webhookDelivery).where).toEqual({
      id: 'd1',
      status: 'PENDING',
      attempts: 3,
    });
  });
});

describe('WebhookDeliveryService.sendNow', () => {
  it('does nothing for a delivery that is not pending or not there', async () => {
    const { service, webhookDelivery, post } = setup();
    await expect(service.sendNow('d9')).resolves.toBeUndefined();
    expect(webhookDelivery.findFirst).toHaveBeenCalledWith({
      where: { id: 'd9', status: 'PENDING' },
      select: expect.any(Object),
    });
    expect(webhookDelivery.updateMany).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it('claims and sends the one pending delivery', async () => {
    const { service, webhookDelivery, post } = setup();
    webhookDelivery.findFirst.mockResolvedValue(row());
    await service.sendNow('d1');
    expect(post).toHaveBeenCalledTimes(1);
    expect(webhookDelivery.updateMany.mock.calls[0]?.[0].where).toMatchObject({
      id: 'd1',
      status: 'PENDING',
    });
    expect(webhookDelivery.updateMany.mock.calls[1]?.[0].data).toMatchObject({
      status: 'DELIVERED',
    });
  });
});

describe('WebhookDeliveryService extra branches', () => {
  it('logs a non-Error listener failure as unknown and still runs the next listener', async () => {
    const { service } = setup();
    const first = vi.fn().mockRejectedValue('boom');
    const second = vi.fn().mockResolvedValue(undefined);
    service.listen(first);
    service.listen(second);
    await expect(
      service.emit('candidate.created', {}, AGENCY),
    ).resolves.toBeUndefined();
    expect(second).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      'A listener failed on candidate.created: unknown error',
    );
  });

  it('scopes the queue to the agency of the event, not another agency', async () => {
    const { service, integration } = setup();
    await service.emit('invoice.issued', {}, 'agency-2');
    expect(integration.findMany).toHaveBeenCalledWith({
      where: {
        active: true,
        archivedAt: null,
        events: { has: 'invoice.issued' },
        createdBy: { agencyId: 'agency-2' },
      },
      select: { id: true },
    });
  });

  it('writes no rows (and sends no empty createMany) when every integration is at the cap', async () => {
    const { service, integration, webhookDelivery } = setup();
    integration.findMany.mockResolvedValue([{ id: 'i1' }]);
    webhookDelivery.groupBy.mockResolvedValue([
      { integrationId: 'i1', _count: { _all: WEBHOOK_MAX_PENDING } },
    ]);
    await service.emit('candidate.created', {}, AGENCY);
    expect(warn).toHaveBeenCalledWith(
      'Webhook queue full for 1 integration(s); dropped candidate.created.',
    );
    expect(webhookDelivery.createMany).not.toHaveBeenCalled();
  });

  it('logs a non-Error crash of one row as unknown and counts the other', async () => {
    const { service, webhookDelivery, post } = setup();
    webhookDelivery.findMany.mockResolvedValue([
      row({ id: 'd1' }),
      row({ id: 'd2' }),
    ]);
    webhookDelivery.updateMany.mockImplementation(
      (args: { where: { id?: string }; data: { status?: string } }) =>
        args.where.id === 'd1' && args.data.status === 'DELIVERED'
          ? Promise.reject('db down')
          : Promise.resolve({ count: 1 }),
    );
    post.mockResolvedValue({ status: 200 });
    await expect(service.runDue(NOW)).resolves.toBe(1);
    expect(error).toHaveBeenCalledWith('Webhook try crashed: unknown error');
  });

  it('sendNow sends nothing when the claim is lost to a concurrent tick', async () => {
    const { service, webhookDelivery, post } = setup();
    webhookDelivery.findFirst.mockResolvedValue(row());
    webhookDelivery.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.sendNow('d1')).resolves.toBeUndefined();
    expect(post).not.toHaveBeenCalled();
    expect(webhookDelivery.updateMany).toHaveBeenCalledTimes(1);
  });

  it('an outcome write that matches no row (retry pressed meanwhile) does not throw or write again', async () => {
    const { service, webhookDelivery, post } = setup();
    webhookDelivery.findMany.mockResolvedValue([row()]);
    post.mockResolvedValue({ status: 200 });
    webhookDelivery.updateMany
      .mockResolvedValueOnce({ count: 0 }) // close exhausted
      .mockResolvedValueOnce({ count: 1 }) // claim
      .mockResolvedValueOnce({ count: 0 }); // finish matches nothing
    await expect(service.runDue(NOW)).resolves.toBe(1);
    expect(webhookDelivery.updateMany).toHaveBeenCalledTimes(3);
    expect(error).not.toHaveBeenCalled();
  });

  it('runDue without an argument uses the real clock', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(NOW);
      const { service, webhookDelivery } = setup();
      await service.runDue();
      expect(webhookDelivery.updateMany.mock.calls[0]?.[0].where).toEqual({
        status: 'PENDING',
        attempts: { gte: WEBHOOK_MAX_ATTEMPTS },
        nextAttemptAt: { lte: NOW },
      });
      expect(
        webhookDelivery.findMany.mock.calls[0]?.[0].where.nextAttemptAt,
      ).toEqual({
        lte: NOW,
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
