import {
  BadRequestException,
  ConflictException,
  HttpException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  INTEGRATIONS_MAX,
  WEBHOOK_MAX_PENDING,
  WEBHOOK_PING,
} from '@fa/shared';
import { IntegrationsService } from './integrations.service.js';
import { parseTargetUrl } from './webhook-target.js';

vi.mock('./webhook-target.js', () => ({ parseTargetUrl: vi.fn() }));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = { id: 'owner-1', agencyId: AGENCY };
const ID = 'integ-1';
const NOT_FOUND = 'Integration not found.';
const created = new Date('2026-12-01T05:00:00Z');

const row = (over: Record<string, unknown> = {}) => ({
  id: ID,
  name: 'Deepa hook',
  targetUrl: 'https://hooks.example.test/in',
  events: ['candidate.created'],
  secretHint: '…abcd',
  active: true,
  archivedAt: null,
  createdAt: created,
  createdBy: { name: 'Deepa Owner', agency: { name: 'Deepa Staffing' } },
  ...over,
});
const delivery = (over: Record<string, unknown> = {}) => ({
  id: 'del-1',
  event: 'candidate.created',
  status: 'FAILED',
  attempts: 3,
  nextAttemptAt: new Date('2026-12-02T00:00:00Z'),
  lastStatusCode: 500,
  lastError: 'HTTP 500',
  deliveredAt: null,
  createdAt: created,
  ...over,
});

function setup() {
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    integration: {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue(row()),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirst: vi.fn().mockResolvedValue({ id: ID }),
    },
    webhookDelivery: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
    integrationChange: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    $transaction: vi.fn((arg: unknown) =>
      Array.isArray(arg)
        ? Promise.all(arg)
        : (arg as (t: typeof tx) => unknown)(tx),
    ),
    integration: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn().mockResolvedValue(row()),
    },
    webhookDelivery: {
      groupBy: vi.fn().mockResolvedValue([]),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({ id: 'del-1' }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(delivery()),
      findFirst: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    integrationChange: { findMany: vi.fn(), count: vi.fn() },
  };
  const secrets = {
    generate: vi.fn().mockReturnValue('whsec_new'),
    seal: vi.fn().mockReturnValue({ cipher: 'cipher-1', hint: '…w' }),
  };
  const deliveries = { sendNow: vi.fn().mockResolvedValue(undefined) };
  const service = new IntegrationsService(
    prisma as never,
    secrets as never,
    deliveries as never,
  );
  return { service, prisma, tx, secrets, deliveries };
}

const createDto = (over: object = {}) =>
  ({
    name: 'Deepa hook',
    targetUrl: 'https://hooks.example.test/in',
    events: ['candidate.created'],
    ...over,
  }) as never;

beforeEach(() => {
  vi.mocked(parseTargetUrl)
    .mockReset()
    .mockReturnValue({ ok: true } as never);
});

describe('IntegrationsService.list', () => {
  const q = (over: object = {}) => ({ page: 2, pageSize: 5, ...over }) as never;

  it('shows live integrations of the agency by default, one where for list and count', async () => {
    const { service, prisma } = setup();
    prisma.integration.count.mockResolvedValue(6);
    const page = await service.list(ME, q());
    const where = { createdBy: { agencyId: AGENCY }, archivedAt: null };
    expect(prisma.integration.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where,
        skip: 5,
        take: 5,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      }),
    );
    expect(prisma.integration.count).toHaveBeenCalledWith({ where });
    expect(page).toMatchObject({ total: 6, page: 2, pageSize: 5 });
  });

  it('shows archived ones when asked and searches the name case-insensitively', async () => {
    const { service, prisma } = setup();
    await service.list(ME, q({ archived: true, q: 'hook' }));
    const where = {
      createdBy: { agencyId: AGENCY },
      archivedAt: { not: null },
      name: { contains: 'hook', mode: 'insensitive' },
    };
    expect(prisma.integration.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where }),
    );
    expect(prisma.integration.count).toHaveBeenCalledWith({ where });
  });

  it('adds pending and failed counts per row, zero when none', async () => {
    const { service, prisma } = setup();
    prisma.integration.findMany.mockResolvedValue([
      row(),
      row({ id: 'integ-2' }),
    ]);
    prisma.webhookDelivery.groupBy.mockResolvedValue([
      { integrationId: ID, status: 'PENDING', _count: { _all: 4 } },
      { integrationId: ID, status: 'FAILED', _count: { _all: 1 } },
    ]);
    const page = await service.list(ME, q());
    expect(prisma.webhookDelivery.groupBy).toHaveBeenCalledWith({
      by: ['integrationId', 'status'],
      where: {
        integrationId: { in: [ID, 'integ-2'] },
        status: { in: ['PENDING', 'FAILED'] },
      },
      _count: { _all: true },
    });
    expect(page.items[0]).toMatchObject({ pendingCount: 4, failedCount: 1 });
    expect(page.items[1]).toMatchObject({ pendingCount: 0, failedCount: 0 });
  });

  it('asks for the counts of no integration on an empty page', async () => {
    const { service, prisma } = setup();
    const page = await service.list(ME, q({ page: 9999 }));
    expect(page.items).toEqual([]);
    expect(
      prisma.webhookDelivery.groupBy.mock.calls[0][0].where.integrationId,
    ).toEqual({ in: [] });
  });

  it('keeps only known events and maps archivedAt', async () => {
    const { service, prisma } = setup();
    prisma.integration.findMany.mockResolvedValue([
      row({
        events: ['invoice.issued', 'bogus.event'],
        archivedAt: new Date('2026-12-03T00:00:00Z'),
      }),
    ]);
    const page = await service.list(ME, q());
    expect(page.items[0].events).toEqual(['invoice.issued']);
    expect(page.items[0].archivedAt).toBe('2026-12-03T00:00:00.000Z');
    expect(page.items[0]).not.toHaveProperty('secretCipher');
  });
});

describe('IntegrationsService.create', () => {
  it('refuses a bad target URL before opening a transaction', async () => {
    const { service, prisma, secrets } = setup();
    vi.mocked(parseTargetUrl).mockReturnValue({
      ok: false,
      message: 'That address is not allowed.',
    } as never);
    const error = await service
      .create(ME, createDto())
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as Error).message).toBe('That address is not allowed.');
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(secrets.generate).not.toHaveBeenCalled();
  });

  it('refuses at the cap with a 422 and writes nothing', async () => {
    const { service, tx } = setup();
    tx.integration.count.mockResolvedValue(INTEGRATIONS_MAX);
    const error = await service
      .create(ME, createDto())
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect((error as Error).message).toBe(
      `You can have at most ${INTEGRATIONS_MAX} integrations. Archive one you no longer use first.`,
    );
    expect(tx.integration.create).not.toHaveBeenCalled();
    expect(tx.integrationChange.create).not.toHaveBeenCalled();
  });

  it('takes a per-agency lock before it counts, so parallel creates cannot pass the cap together', async () => {
    const { service, tx } = setup();
    const order: string[] = [];
    tx.$executeRaw.mockImplementation(
      (strings: TemplateStringsArray, ...values: unknown[]) => {
        order.push(`lock:${strings.join('?')}:${values.join(',')}`);
        return Promise.resolve(1);
      },
    );
    tx.integration.count.mockImplementation(() => {
      order.push('count');
      return Promise.resolve(0);
    });
    await service.create(ME, createDto());
    expect(order[0]).toContain('pg_advisory_xact_lock');
    expect(order[0]).toContain(AGENCY);
    expect(order[1]).toBe('count');
  });

  it('one below the cap writes the sealed secret, a CREATED change and returns the secret once', async () => {
    const { service, tx, secrets } = setup();
    tx.integration.count.mockResolvedValue(INTEGRATIONS_MAX - 1);
    const result = await service.create(ME, createDto());
    expect(tx.integration.count).toHaveBeenCalledWith({
      where: { archivedAt: null, createdBy: { agencyId: AGENCY } },
    });
    const { data, select } = tx.integration.create.mock.calls[0][0];
    expect(data).toEqual({
      id: expect.any(String),
      name: 'Deepa hook',
      targetUrl: 'https://hooks.example.test/in',
      events: ['candidate.created'],
      secretCipher: 'cipher-1',
      secretHint: '…w',
      createdById: ME.id,
    });
    expect(secrets.seal).toHaveBeenCalledWith(data.id, 'whsec_new');
    expect(select).not.toHaveProperty('secretCipher');
    expect(tx.integrationChange.create).toHaveBeenCalledWith({
      data: { integrationId: data.id, kind: 'CREATED', changedById: ME.id },
    });
    expect(result).toMatchObject({
      secret: 'whsec_new',
      pendingCount: 0,
      failedCount: 0,
    });
  });
});

describe('IntegrationsService.update', () => {
  it('skips the URL check when targetUrl is absent', async () => {
    const { service } = setup();
    await service.update(ME, ID, { name: 'New' } as never);
    expect(parseTargetUrl).not.toHaveBeenCalled();
  });

  it('refuses a bad targetUrl before the transaction', async () => {
    const { service, prisma } = setup();
    vi.mocked(parseTargetUrl).mockReturnValue({
      ok: false,
      message: 'Use https.',
    } as never);
    await expect(
      service.update(ME, ID, { targetUrl: 'http://x' } as never),
    ).rejects.toThrow('Use https.');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['name', { name: 'New' }],
    ['targetUrl', { targetUrl: 'https://b.example.test' }],
    ['events', { events: ['invoice.issued'] }],
  ])('writes only %s when only that was sent', async (_, dto) => {
    const { service, tx } = setup();
    await service.update(ME, ID, dto as never);
    expect(tx.integration.updateMany).toHaveBeenCalledWith({
      where: { id: ID, archivedAt: null, createdBy: { agencyId: AGENCY } },
      data: dto,
    });
    expect(tx.integrationChange.create).toHaveBeenCalledWith({
      data: { integrationId: ID, kind: 'UPDATED', changedById: ME.id },
    });
  });

  it('gives 404 and logs nothing for an archived or foreign integration', async () => {
    const { service, tx, prisma } = setup();
    tx.integration.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.update(ME, ID, { name: 'New' } as never),
    ).rejects.toThrow(NOT_FOUND);
    expect(tx.integrationChange.create).not.toHaveBeenCalled();
    expect(prisma.integration.findFirst).not.toHaveBeenCalled();
  });

  it('returns the re-read integration', async () => {
    const { service, prisma } = setup();
    prisma.integration.findFirst.mockResolvedValue(row({ name: 'New' }));
    await expect(
      service.update(ME, ID, { name: 'New' } as never),
    ).resolves.toMatchObject({ name: 'New' });
    expect(prisma.integration.findFirst).toHaveBeenCalledWith({
      where: { id: ID, createdBy: { agencyId: AGENCY } },
      select: expect.any(Object),
    });
  });
});

describe('IntegrationsService.setActive', () => {
  it.each([
    [false, 'PAUSED', true],
    [true, 'RESUMED', false],
  ])('active=%s logs %s', async (active, kind, was) => {
    const { service, tx } = setup();
    await service.setActive(ME, ID, active);
    expect(tx.integration.updateMany).toHaveBeenCalledWith({
      where: {
        id: ID,
        archivedAt: null,
        active: was,
        createdBy: { agencyId: AGENCY },
      },
      data: { active },
    });
    expect(tx.integrationChange.create).toHaveBeenCalledWith({
      data: { integrationId: ID, kind, changedById: ME.id },
    });
  });

  it('writes no log for a repeat step on an integration that exists, and returns it', async () => {
    const { service, tx } = setup();
    tx.integration.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.setActive(ME, ID, false)).resolves.toMatchObject({
      id: ID,
    });
    expect(tx.integrationChange.create).not.toHaveBeenCalled();
    expect(tx.integration.findFirst).toHaveBeenCalledWith({
      where: { id: ID, archivedAt: null, createdBy: { agencyId: AGENCY } },
      select: { id: true },
    });
  });

  it('gives 404 when nothing was changed and it does not exist', async () => {
    const { service, tx } = setup();
    tx.integration.updateMany.mockResolvedValue({ count: 0 });
    tx.integration.findFirst.mockResolvedValue(null);
    await expect(service.setActive(ME, ID, true)).rejects.toThrow(NOT_FOUND);
    expect(tx.integrationChange.create).not.toHaveBeenCalled();
  });
});

describe('IntegrationsService.archive', () => {
  it('archives, fails the waiting deliveries with a sentence and logs ARCHIVED', async () => {
    const { service, tx } = setup();
    await service.archive(ME, ID);
    const call = tx.integration.updateMany.mock.calls[0][0];
    expect(call.where).toEqual({
      id: ID,
      archivedAt: null,
      createdBy: { agencyId: AGENCY },
    });
    expect(call.data.active).toBe(false);
    expect(call.data.archivedAt).toBeInstanceOf(Date);
    expect(tx.webhookDelivery.updateMany).toHaveBeenCalledWith({
      where: { integrationId: ID, status: 'PENDING' },
      data: { status: 'FAILED', lastError: 'The integration was archived.' },
    });
    expect(tx.integrationChange.create).toHaveBeenCalledWith({
      data: { integrationId: ID, kind: 'ARCHIVED', changedById: ME.id },
    });
  });

  it('gives 404 and leaves the deliveries alone for an archived or foreign integration', async () => {
    const { service, tx } = setup();
    tx.integration.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.archive(ME, ID)).rejects.toThrow(NOT_FOUND);
    expect(tx.webhookDelivery.updateMany).not.toHaveBeenCalled();
    expect(tx.integrationChange.create).not.toHaveBeenCalled();
  });
});

describe('IntegrationsService.rotateSecret', () => {
  it('stores a new sealed secret, logs SECRET_ROTATED and returns the secret once', async () => {
    const { service, tx, secrets } = setup();
    const result = await service.rotateSecret(ME, ID);
    expect(secrets.seal).toHaveBeenCalledWith(ID, 'whsec_new');
    expect(tx.integration.updateMany).toHaveBeenCalledWith({
      where: { id: ID, archivedAt: null, createdBy: { agencyId: AGENCY } },
      data: { secretCipher: 'cipher-1', secretHint: '…w' },
    });
    expect(tx.integrationChange.create).toHaveBeenCalledWith({
      data: { integrationId: ID, kind: 'SECRET_ROTATED', changedById: ME.id },
    });
    expect(result.secret).toBe('whsec_new');
  });

  it('gives 404 and logs nothing for an archived or foreign integration', async () => {
    const { service, tx } = setup();
    tx.integration.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.rotateSecret(ME, ID)).rejects.toThrow(NOT_FOUND);
    expect(tx.integrationChange.create).not.toHaveBeenCalled();
  });
});

describe('IntegrationsService.sendTest', () => {
  it('gives 404 for an unknown, archived or foreign integration', async () => {
    const { service, prisma, deliveries } = setup();
    prisma.integration.findFirst.mockResolvedValue(null);
    await expect(service.sendTest(ME, ID)).rejects.toThrow(NOT_FOUND);
    expect(prisma.integration.findFirst).toHaveBeenCalledWith({
      where: { id: ID, archivedAt: null, createdBy: { agencyId: AGENCY } },
      select: {
        active: true,
        createdBy: { select: { agency: { select: { name: true } } } },
      },
    });
    expect(deliveries.sendNow).not.toHaveBeenCalled();
  });

  it('gives 409 while paused and creates no delivery', async () => {
    const { service, prisma } = setup();
    prisma.integration.findFirst.mockResolvedValue({ active: false });
    const error = await service.sendTest(ME, ID).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as Error).message).toBe(
      'This integration is paused. Resume it to send a test.',
    );
    expect(prisma.webhookDelivery.create).not.toHaveBeenCalled();
  });

  it('gives 409 when the pending cap is reached and creates no delivery', async () => {
    const { service, prisma, deliveries } = setup();
    prisma.webhookDelivery.count.mockImplementation(
      (a: { where: { status?: string } }) =>
        Promise.resolve(a.where.status === 'PENDING' ? WEBHOOK_MAX_PENDING : 0),
    );
    const error = await service.sendTest(ME, ID).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect(prisma.webhookDelivery.count).toHaveBeenCalledWith({
      where: { integrationId: ID, status: 'PENDING' },
    });
    expect(prisma.webhookDelivery.create).not.toHaveBeenCalled();
    expect(deliveries.sendNow).not.toHaveBeenCalled();
  });

  it('allows a test one below the pending cap', async () => {
    const { service, prisma } = setup();
    prisma.webhookDelivery.count.mockImplementation(
      (a: { where: { status?: string } }) =>
        Promise.resolve(
          a.where.status === 'PENDING' ? WEBHOOK_MAX_PENDING - 1 : 0,
        ),
    );
    await service.sendTest(ME, ID);
    expect(prisma.webhookDelivery.create).toHaveBeenCalledTimes(1);
  });

  it('gives 429 when a ping was made in the last 10 seconds', async () => {
    const { service, prisma, deliveries } = setup();
    prisma.webhookDelivery.count.mockImplementation(
      (a: { where: { event?: string } }) =>
        Promise.resolve(a.where.event === WEBHOOK_PING ? 1 : 0),
    );
    const before = Date.now();
    const error = await service.sendTest(ME, ID).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(429);
    const where = prisma.webhookDelivery.count.mock.calls
      .map((c: unknown[]) => (c[0] as { where: Record<string, unknown> }).where)
      .find((w: Record<string, unknown>) => w.event === WEBHOOK_PING);
    expect(where).toMatchObject({ integrationId: ID, event: WEBHOOK_PING });
    const gte = (where?.createdAt as { gte: Date }).gte.getTime();
    expect(before - gte).toBeGreaterThanOrEqual(9_000);
    expect(before - gte).toBeLessThanOrEqual(11_000);
    expect(prisma.webhookDelivery.create).not.toHaveBeenCalled();
    expect(deliveries.sendNow).not.toHaveBeenCalled();
  });

  it('creates a webhook.ping due now, sends it and returns the re-read delivery', async () => {
    const { service, prisma, deliveries } = setup();
    prisma.integration.findFirst.mockResolvedValue({
      active: true,
      createdBy: { agency: { name: 'Deepa Staffing' } },
    });
    prisma.webhookDelivery.findUniqueOrThrow.mockResolvedValue(
      delivery({
        status: 'SENT',
        deliveredAt: new Date('2026-12-06T00:00:00Z'),
      }),
    );
    const before = Date.now();
    const result = await service.sendTest(ME, ID);
    const data = prisma.webhookDelivery.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      integrationId: ID,
      event: WEBHOOK_PING,
      payload: { message: 'This is a test from Deepa Staffing.' },
    });
    expect(data.nextAttemptAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(deliveries.sendNow).toHaveBeenCalledWith('del-1');
    expect(result).toMatchObject({
      id: 'del-1',
      status: 'SENT',
      deliveredAt: '2026-12-06T00:00:00.000Z',
    });
  });
});

describe('IntegrationsService.listDeliveries and listChanges', () => {
  const q = (over: object = {}) =>
    ({ page: 1, pageSize: 10, ...over }) as never;

  it('gives 404 for another agency’s integration before it queries any delivery', async () => {
    const { service, prisma } = setup();
    prisma.integration.findFirst.mockResolvedValue(null);
    await expect(service.listDeliveries(ME, ID, q())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.webhookDelivery.findMany).not.toHaveBeenCalled();
  });

  it('lists deliveries of the integration, with the status filter only when given', async () => {
    const { service, prisma } = setup();
    prisma.webhookDelivery.findMany.mockResolvedValue([
      delivery(),
      delivery({ id: 'del-2', status: 'PENDING', lastError: null }),
    ]);
    prisma.webhookDelivery.count.mockResolvedValue(2);
    const page = await service.listDeliveries(ME, ID, q());
    expect(prisma.webhookDelivery.count).toHaveBeenLastCalledWith({
      where: { integrationId: ID },
    });
    expect(page.items[0]).toMatchObject({
      id: 'del-1',
      nextAttemptAt: '2026-12-02T00:00:00.000Z',
      deliveredAt: null,
      createdAt: created.toISOString(),
    });
    await service.listDeliveries(ME, ID, q({ status: 'FAILED' }));
    expect(prisma.webhookDelivery.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { integrationId: ID, status: 'FAILED' },
      }),
    );
  });

  it('listChanges gives 404 for another agency’s integration and no read of changes', async () => {
    const { service, prisma } = setup();
    prisma.integration.findFirst.mockResolvedValue(null);
    await expect(service.listChanges(ME, ID, q())).rejects.toThrow(NOT_FOUND);
    expect(prisma.integrationChange.findMany).not.toHaveBeenCalled();
  });

  it('listChanges maps the author name and ISO time', async () => {
    const { service, prisma } = setup();
    prisma.integrationChange.findMany.mockResolvedValue([
      {
        id: 'chg-1',
        kind: 'PAUSED',
        createdAt: new Date('2026-12-04T00:00:00Z'),
        changedBy: { name: 'Deepa Owner' },
      },
    ]);
    prisma.integrationChange.count.mockResolvedValue(1);
    await expect(service.listChanges(ME, ID, q())).resolves.toEqual({
      items: [
        {
          id: 'chg-1',
          kind: 'PAUSED',
          changedByName: 'Deepa Owner',
          createdAt: '2026-12-04T00:00:00.000Z',
        },
      ],
      total: 1,
      page: 1,
      pageSize: 10,
    });
    expect(prisma.integrationChange.count).toHaveBeenCalledWith({
      where: { integrationId: ID },
    });
  });

  it('read keeps an archived integration readable and counts a missing status as 0', async () => {
    const { service, prisma } = setup();
    prisma.integration.findFirst.mockResolvedValue(
      row({ archivedAt: new Date('2026-12-05T00:00:00Z') }),
    );
    prisma.webhookDelivery.groupBy.mockResolvedValue([
      { status: 'FAILED', _count: { _all: 2 } },
    ]);
    prisma.integrationChange.findMany.mockResolvedValue([]);
    prisma.integrationChange.count.mockResolvedValue(0);
    await service.listChanges(ME, ID, q());
    expect(prisma.integration.findFirst).toHaveBeenCalledWith({
      where: { id: ID, createdBy: { agencyId: AGENCY } },
      select: expect.any(Object),
    });
    expect(prisma.webhookDelivery.groupBy).toHaveBeenCalledWith({
      by: ['status'],
      where: { integrationId: ID, status: { in: ['PENDING', 'FAILED'] } },
      _count: { _all: true },
    });
  });
});

describe('IntegrationsService.retryDelivery', () => {
  it('puts a FAILED delivery of a live integration back in the queue with fresh tries', async () => {
    const { service, prisma } = setup();
    prisma.webhookDelivery.findUniqueOrThrow.mockResolvedValue(
      delivery({ status: 'PENDING', attempts: 0, lastError: null }),
    );
    const result = await service.retryDelivery(ME, ID, 'del-1');
    const call = prisma.webhookDelivery.updateMany.mock.calls[0][0];
    expect(call.where).toEqual({
      id: 'del-1',
      integrationId: ID,
      status: 'FAILED',
      integration: { archivedAt: null, createdBy: { agencyId: AGENCY } },
    });
    expect(call.data).toMatchObject({
      status: 'PENDING',
      attempts: 0,
      lastError: null,
    });
    expect(call.data.nextAttemptAt).toBeInstanceOf(Date);
    expect(result).toMatchObject({ status: 'PENDING', attempts: 0 });
  });

  it('gives 404 for an unknown delivery or another agency’s, looked up under the agency', async () => {
    const { service, prisma } = setup();
    prisma.webhookDelivery.updateMany.mockResolvedValue({ count: 0 });
    prisma.webhookDelivery.findFirst.mockResolvedValue(null);
    await expect(service.retryDelivery(ME, ID, 'del-1')).rejects.toThrow(
      'Delivery not found.',
    );
    expect(prisma.webhookDelivery.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'del-1',
        integrationId: ID,
        integration: { createdBy: { agencyId: AGENCY } },
      },
      select: expect.any(Object),
    });
  });

  it('gives 409 for a delivery that is not failed (pending or sent)', async () => {
    const { service, prisma } = setup();
    prisma.webhookDelivery.updateMany.mockResolvedValue({ count: 0 });
    prisma.webhookDelivery.findFirst.mockResolvedValue({
      id: 'del-1',
      integration: { archivedAt: null },
    });
    const error = await service
      .retryDelivery(ME, ID, 'del-1')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as Error).message).toBe(
      'Only a failed delivery can be retried.',
    );
  });

  it('says the integration is archived, not that the delivery is not failed', async () => {
    const { service, prisma } = setup();
    prisma.webhookDelivery.updateMany.mockResolvedValue({ count: 0 });
    prisma.webhookDelivery.findFirst.mockResolvedValue({
      id: 'del-1',
      integration: { archivedAt: new Date('2026-12-05T00:00:00Z') },
    });
    const error = await service
      .retryDelivery(ME, ID, 'del-1')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as Error).message).toBe(
      'This integration is archived. Its deliveries cannot be retried.',
    );
  });
});

describe('IntegrationsService edge cases (T-872)', () => {
  it('update that names no field writes no UPDATED step, but still checks the integration exists', async () => {
    const { service, tx } = setup();
    await expect(service.update(ME, ID, {} as never)).resolves.toMatchObject({
      id: ID,
    });
    expect(tx.integration.updateMany).toHaveBeenCalledWith({
      where: { id: ID, archivedAt: null, createdBy: { agencyId: AGENCY } },
      data: {},
    });
    expect(tx.integrationChange.create).not.toHaveBeenCalled();
    expect(parseTargetUrl).not.toHaveBeenCalled();
  });

  it('update that names no field gives 404 for an archived or foreign integration', async () => {
    const { service, tx } = setup();
    tx.integration.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.update(ME, ID, {} as never)).rejects.toThrow(
      NOT_FOUND,
    );
    expect(tx.integrationChange.create).not.toHaveBeenCalled();
  });

  it('update with events sent as an empty list stores an empty list and logs the step', async () => {
    const { service, tx, prisma } = setup();
    prisma.integration.findFirst.mockResolvedValue(row({ events: [] }));
    const result = await service.update(ME, ID, { events: [] } as never);
    expect(tx.integration.updateMany.mock.calls[0][0].data).toEqual({
      events: [],
    });
    expect(tx.integrationChange.create).toHaveBeenCalledTimes(1);
    expect(result.events).toEqual([]);
  });

  it('list with an empty search text adds no name clause', async () => {
    const { service, prisma } = setup();
    await service.list(ME, { page: 1, pageSize: 5, q: '' } as never);
    expect(prisma.integration.findMany.mock.calls[0][0].where).toEqual({
      createdBy: { agencyId: AGENCY },
      archivedAt: null,
    });
  });

  it('shows an empty event list when every stored event is unknown', async () => {
    const { service, prisma } = setup();
    prisma.integration.findMany.mockResolvedValue([
      row({ events: ['retired.event', 'other.retired'] }),
    ]);
    prisma.integration.count.mockResolvedValue(1);
    const page = await service.list(ME, { page: 1, pageSize: 5 } as never);
    expect(page.items[0].events).toEqual([]);
  });

  it('setActive on an archived integration gives 404 with no step written', async () => {
    const { service, tx } = setup();
    tx.integration.updateMany.mockResolvedValue({ count: 0 });
    tx.integration.findFirst.mockResolvedValue(null);
    await expect(service.setActive(ME, ID, false)).rejects.toThrow(NOT_FOUND);
    expect(tx.integration.updateMany.mock.calls[0][0].where).toMatchObject({
      archivedAt: null,
    });
    expect(tx.integrationChange.create).not.toHaveBeenCalled();
  });

  it('sendTest passes on the error of a failing send, with the ping row already queued', async () => {
    const { service, prisma, deliveries } = setup();
    prisma.integration.findFirst.mockResolvedValue({
      active: true,
      createdBy: { agency: { name: 'Deepa Staffing' } },
    });
    const failure = new Error('send failed');
    deliveries.sendNow.mockRejectedValue(failure);
    await expect(service.sendTest(ME, ID)).rejects.toBe(failure);
    expect(prisma.webhookDelivery.create).toHaveBeenCalledTimes(1);
    expect(prisma.webhookDelivery.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('retryDelivery of a delivery that belongs to another integration of the same agency gives 404', async () => {
    const { service, prisma } = setup();
    prisma.webhookDelivery.updateMany.mockResolvedValue({ count: 0 });
    prisma.webhookDelivery.findFirst.mockResolvedValue(null);
    await expect(
      service.retryDelivery(ME, 'other-integration', 'del-1'),
    ).rejects.toThrow('Delivery not found.');
    expect(prisma.webhookDelivery.updateMany.mock.calls[0][0].where).toEqual({
      id: 'del-1',
      integrationId: 'other-integration',
      status: 'FAILED',
      integration: { archivedAt: null, createdBy: { agencyId: AGENCY } },
    });
    expect(prisma.webhookDelivery.findFirst.mock.calls[0][0].where).toEqual({
      id: 'del-1',
      integrationId: 'other-integration',
      integration: { createdBy: { agencyId: AGENCY } },
    });
    expect(prisma.webhookDelivery.findUniqueOrThrow).not.toHaveBeenCalled();
  });
});
