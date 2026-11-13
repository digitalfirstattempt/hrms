import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { INTEGRATIONS_MAX, WEBHOOK_PING } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { IntegrationsService } from './integrations.service.js';
import type { IntegrationSecret } from './integration-secret.js';
import type { WebhookDeliveryService } from './webhook-delivery.service.js';

const CALLER = {
  id: 'boss-1',
  agencyId: '00000000-0000-4000-8000-000000000001',
};
const AGENCY_WHERE = { agencyId: CALLER.agencyId };
const NOW = new Date('2026-11-13T06:00:00Z');

function row(over: Record<string, unknown> = {}) {
  return {
    id: 'i1',
    name: 'Deepa CRM',
    targetUrl: 'https://example.com/hook',
    events: ['candidate.created', 'not.an.event'],
    secretHint: 'abcd',
    active: true,
    archivedAt: null,
    createdAt: NOW,
    createdBy: { name: 'Deepa' },
    ...over,
  };
}

function delivery(over: Record<string, unknown> = {}) {
  return {
    id: 'd1',
    event: 'candidate.created',
    status: 'FAILED',
    attempts: 5,
    nextAttemptAt: NOW,
    lastStatusCode: 500,
    lastError: 'The receiver answered 500.',
    deliveredAt: null,
    createdAt: NOW,
    ...over,
  };
}

function setup() {
  const db = {
    $transaction: vi.fn(),
    integration: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn(),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    integrationChange: {
      create: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    webhookDelivery: {
      groupBy: vi.fn().mockResolvedValue([]),
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  db.$transaction.mockImplementation(
    async (arg: ((tx: typeof db) => unknown) | Promise<unknown>[]) =>
      typeof arg === 'function' ? arg(db) : Promise.all(arg),
  );
  const secrets = {
    generate: vi.fn().mockReturnValue('whsec_plain'),
    seal: vi.fn().mockReturnValue({ cipher: 'sealed', hint: 'lain' }),
  };
  const deliveries = { sendNow: vi.fn().mockResolvedValue(undefined) };
  const service = new IntegrationsService(
    db as unknown as PrismaService,
    secrets as unknown as IntegrationSecret,
    deliveries as unknown as WebhookDeliveryService,
  );
  return { db, secrets, deliveries, service };
}

type Ctx = ReturnType<typeof setup>;

/** Makes `read` (used after every write) answer with this integration. */
function readable(db: Ctx['db'], over: Record<string, unknown> = {}) {
  db.integration.findFirst.mockResolvedValue(row(over));
}

describe('IntegrationsService.list', () => {
  it('scopes to the agency, hides archived by default and counts waiting and failed deliveries', async () => {
    const { db, service } = setup();
    db.integration.findMany.mockResolvedValue([row(), row({ id: 'i2' })]);
    db.integration.count.mockResolvedValue(2);
    db.webhookDelivery.groupBy.mockResolvedValue([
      { integrationId: 'i1', status: 'PENDING', _count: { _all: 3 } },
      { integrationId: 'i1', status: 'FAILED', _count: { _all: 1 } },
    ]);
    const page = await service.list(CALLER, {
      page: 1,
      pageSize: 10,
      q: 'dee',
    } as never);
    const where = (
      db.integration.findMany.mock.calls[0]![0] as {
        where: Record<string, unknown>;
      }
    ).where;
    expect(where).toMatchObject({ createdBy: AGENCY_WHERE, archivedAt: null });
    expect(where.name).toEqual({ contains: 'dee', mode: 'insensitive' });
    expect(page.items[0]).toMatchObject({ pendingCount: 3, failedCount: 1 });
    expect(page.items[1]).toMatchObject({ pendingCount: 0, failedCount: 0 });
    expect(page.items[0]!.events).toEqual(['candidate.created']);
  });

  it('lists only archived ones when asked', async () => {
    const { db, service } = setup();
    await service.list(CALLER, {
      page: 1,
      pageSize: 10,
      archived: true,
    } as never);
    expect(
      (
        db.integration.findMany.mock.calls[0]![0] as {
          where: { archivedAt: unknown };
        }
      ).where.archivedAt,
    ).toEqual({ not: null });
  });
});

describe('IntegrationsService.create', () => {
  const dto = {
    name: 'Deepa CRM',
    targetUrl: 'https://example.com/hook',
    events: ['candidate.created'],
  } as never;

  it('refuses an address on the private network before it makes a secret', async () => {
    const { secrets, service } = setup();
    await expect(
      service.create(CALLER, {
        ...(dto as object),
        targetUrl: 'https://127.0.0.1/x',
      } as never),
    ).rejects.toThrow(BadRequestException);
    expect(secrets.generate).not.toHaveBeenCalled();
  });

  it('refuses a twenty-first live integration', async () => {
    const { db, service } = setup();
    db.integration.count.mockResolvedValue(INTEGRATIONS_MAX);
    await expect(service.create(CALLER, dto)).rejects.toThrow(
      UnprocessableEntityException,
    );
    expect(db.integration.create).not.toHaveBeenCalled();
  });

  it('stores only the sealed secret, logs it, and returns the plain secret once', async () => {
    const { db, secrets, service } = setup();
    db.integration.create.mockResolvedValue(row());
    const out = await service.create(CALLER, dto);
    expect(out.secret).toBe('whsec_plain');
    const data = (
      db.integration.create.mock.calls[0]![0] as {
        data: Record<string, unknown>;
      }
    ).data;
    expect(data).toMatchObject({
      secretCipher: 'sealed',
      secretHint: 'lain',
      createdById: 'boss-1',
    });
    expect(JSON.stringify(data)).not.toContain('whsec_plain');
    expect(secrets.seal).toHaveBeenCalledWith(data.id, 'whsec_plain');
    expect(db.integrationChange.create).toHaveBeenCalledWith({
      data: { integrationId: data.id, kind: 'CREATED', changedById: 'boss-1' },
    });
    expect(db.integration.count).toHaveBeenCalledWith({
      where: { archivedAt: null, createdBy: AGENCY_WHERE },
    });
  });
});

describe('IntegrationsService.update', () => {
  it('refuses a bad new address, and sends only the fields named', async () => {
    const { db, service } = setup();
    await expect(
      service.update(CALLER, 'i1', {
        targetUrl: 'http://example.com',
      } as never),
    ).rejects.toThrow(BadRequestException);
    readable(db);
    await service.update(CALLER, 'i1', { name: 'New' } as never);
    expect(db.integration.updateMany).toHaveBeenCalledWith({
      where: { id: 'i1', archivedAt: null, createdBy: AGENCY_WHERE },
      data: { name: 'New' },
    });
    expect(db.integrationChange.create).toHaveBeenCalledWith({
      data: { integrationId: 'i1', kind: 'UPDATED', changedById: 'boss-1' },
    });
  });

  it('writes all three fields when all are named, and is 404 for another agency or an archived one', async () => {
    const a = setup();
    readable(a.db);
    await a.service.update(CALLER, 'i1', {
      name: 'N',
      targetUrl: 'https://example.com/x',
      events: ['invoice.issued'],
    } as never);
    expect(
      (
        a.db.integration.updateMany.mock.calls[0]![0] as {
          data: Record<string, unknown>;
        }
      ).data,
    ).toEqual({
      name: 'N',
      targetUrl: 'https://example.com/x',
      events: ['invoice.issued'],
    });
    const b = setup();
    b.db.integration.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      b.service.update(CALLER, 'i1', { name: 'N' } as never),
    ).rejects.toThrow(NotFoundException);
    expect(b.db.integrationChange.create).not.toHaveBeenCalled();
  });
});

describe('IntegrationsService.setActive, archive and rotateSecret', () => {
  it('logs a pause and a resume', async () => {
    const a = setup();
    readable(a.db, { active: false });
    await a.service.setActive(CALLER, 'i1', false);
    expect(a.db.integrationChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: 'PAUSED' }),
    });
    const b = setup();
    readable(b.db);
    await b.service.setActive(CALLER, 'i1', true);
    expect(b.db.integrationChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: 'RESUMED' }),
    });
  });

  it('writes nothing when already in that state, and is 404 when there is no live integration', async () => {
    const same = setup();
    same.db.integration.updateMany.mockResolvedValue({ count: 0 });
    readable(same.db);
    await same.service.setActive(CALLER, 'i1', true);
    expect(same.db.integrationChange.create).not.toHaveBeenCalled();

    const gone = setup();
    gone.db.integration.updateMany.mockResolvedValue({ count: 0 });
    gone.db.integration.findFirst.mockResolvedValue(null);
    await expect(gone.service.setActive(CALLER, 'i1', true)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('archives, closes the waiting deliveries with a sentence and logs it', async () => {
    const { db, service } = setup();
    readable(db, { archivedAt: NOW, active: false });
    const out = await service.archive(CALLER, 'i1');
    expect(db.webhookDelivery.updateMany).toHaveBeenCalledWith({
      where: { integrationId: 'i1', status: 'PENDING' },
      data: { status: 'FAILED', lastError: 'The integration was archived.' },
    });
    expect(out.archivedAt).toBe(NOW.toISOString());
    expect(db.integrationChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: 'ARCHIVED' }),
    });
  });

  it('is 404 to archive one that is already archived', async () => {
    const { db, service } = setup();
    db.integration.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.archive(CALLER, 'i1')).rejects.toThrow(
      NotFoundException,
    );
    expect(db.webhookDelivery.updateMany).not.toHaveBeenCalled();
  });

  it('rotates the secret, shows the new one once and never stores it plain', async () => {
    const { db, secrets, service } = setup();
    readable(db);
    const out = await service.rotateSecret(CALLER, 'i1');
    expect(out.secret).toBe('whsec_plain');
    expect(secrets.seal).toHaveBeenCalledWith('i1', 'whsec_plain');
    expect(db.integration.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { secretCipher: 'sealed', secretHint: 'lain' },
      }),
    );
    expect(db.integrationChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: 'SECRET_ROTATED' }),
    });
  });

  it('is 404 to rotate a secret of an integration outside the agency', async () => {
    const { db, service } = setup();
    db.integration.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.rotateSecret(CALLER, 'i1')).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('IntegrationsService.sendTest', () => {
  it('is 404 for an unknown integration and 409 while paused', async () => {
    const a = setup();
    a.db.integration.findFirst.mockResolvedValue(null);
    await expect(a.service.sendTest(CALLER, 'i1')).rejects.toThrow(
      NotFoundException,
    );
    const b = setup();
    b.db.integration.findFirst.mockResolvedValue({ active: false });
    await expect(b.service.sendTest(CALLER, 'i1')).rejects.toThrow(
      ConflictException,
    );
    expect(b.db.webhookDelivery.create).not.toHaveBeenCalled();
  });

  it('queues a ping, sends it at once and answers its outcome', async () => {
    const { db, deliveries, service } = setup();
    db.integration.findFirst.mockResolvedValue({ active: true });
    db.webhookDelivery.create.mockResolvedValue({ id: 'd1' });
    db.webhookDelivery.findUniqueOrThrow.mockResolvedValue(
      delivery({
        status: 'DELIVERED',
        deliveredAt: NOW,
        lastError: null,
        lastStatusCode: 200,
      }),
    );
    const out = await service.sendTest(CALLER, 'i1');
    expect(db.webhookDelivery.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          integrationId: 'i1',
          event: WEBHOOK_PING,
        }),
      }),
    );
    expect(deliveries.sendNow).toHaveBeenCalledWith('d1');
    expect(out).toMatchObject({
      status: 'DELIVERED',
      deliveredAt: NOW.toISOString(),
    });
  });
});

describe('IntegrationsService deliveries and changes', () => {
  it('lists deliveries of a readable integration, optionally by status', async () => {
    const { db, service } = setup();
    readable(db);
    db.webhookDelivery.findMany.mockResolvedValue([delivery()]);
    db.webhookDelivery.count.mockResolvedValue(1);
    const page = await service.listDeliveries(CALLER, 'i1', {
      page: 1,
      pageSize: 10,
      status: 'FAILED',
    } as never);
    expect(page.items[0]).toMatchObject({
      status: 'FAILED',
      deliveredAt: null,
    });
    expect(db.webhookDelivery.count).toHaveBeenCalledWith({
      where: { integrationId: 'i1', status: 'FAILED' },
    });
    await service.listDeliveries(CALLER, 'i1', {
      page: 1,
      pageSize: 10,
    } as never);
    expect(db.webhookDelivery.count).toHaveBeenLastCalledWith({
      where: { integrationId: 'i1' },
    });
  });

  it('is 404 to list deliveries or changes of an integration outside the agency', async () => {
    const { db, service } = setup();
    db.integration.findFirst.mockResolvedValue(null);
    await expect(
      service.listDeliveries(CALLER, 'i1', { page: 1, pageSize: 10 } as never),
    ).rejects.toThrow(NotFoundException);
    await expect(
      service.listChanges(CALLER, 'i1', { page: 1, pageSize: 10 }),
    ).rejects.toThrow(NotFoundException);
  });

  it('lists the change log with the person who made each change', async () => {
    const { db, service } = setup();
    readable(db);
    db.integrationChange.findMany.mockResolvedValue([
      {
        id: 'c1',
        kind: 'CREATED',
        createdAt: NOW,
        changedBy: { name: 'Deepa' },
      },
    ]);
    db.integrationChange.count.mockResolvedValue(1);
    const page = await service.listChanges(CALLER, 'i1', {
      page: 1,
      pageSize: 10,
    });
    expect(page.items[0]).toEqual({
      id: 'c1',
      kind: 'CREATED',
      changedByName: 'Deepa',
      createdAt: NOW.toISOString(),
    });
  });

  it('retries only a failed delivery of a live integration of the agency', async () => {
    const { db, service } = setup();
    db.webhookDelivery.findUniqueOrThrow.mockResolvedValue(
      delivery({ status: 'PENDING', attempts: 0, lastError: null }),
    );
    const out = await service.retryDelivery(CALLER, 'i1', 'd1');
    expect(db.webhookDelivery.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'FAILED',
          integration: { archivedAt: null, createdBy: AGENCY_WHERE },
        }),
        data: expect.objectContaining({
          status: 'PENDING',
          attempts: 0,
          lastError: null,
        }),
      }),
    );
    expect(out.status).toBe('PENDING');
  });

  it('is 404 for an unknown delivery and 409 for one that is not failed', async () => {
    const a = setup();
    a.db.webhookDelivery.updateMany.mockResolvedValue({ count: 0 });
    a.db.webhookDelivery.findFirst.mockResolvedValue(null);
    await expect(a.service.retryDelivery(CALLER, 'i1', 'd1')).rejects.toThrow(
      /Delivery not found/,
    );
    const b = setup();
    b.db.webhookDelivery.updateMany.mockResolvedValue({ count: 0 });
    b.db.webhookDelivery.findFirst.mockResolvedValue({ id: 'd1' });
    await expect(b.service.retryDelivery(CALLER, 'i1', 'd1')).rejects.toThrow(
      /Only a failed delivery/,
    );
  });
});
