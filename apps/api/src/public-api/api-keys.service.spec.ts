import {
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { API_KEYS_MAX, API_KEY_PREFIX } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ApiKeysService, hashApiKey } from './api-keys.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const KEY_ID = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const caller = { id: ME, agencyId: AGENCY };

const row = (over: Record<string, unknown> = {}) => ({
  id: KEY_ID,
  name: 'Careers site',
  keyPrefix: 'fak_abcdef',
  lastUsedAt: null,
  revokedAt: null,
  createdAt: new Date('2026-12-01T05:30:00.000Z'),
  createdBy: { name: 'Deepa' },
  ...over,
});

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: AGENCY }]),
    apiKey: {
      count: vi.fn().mockResolvedValue(0),
      create: vi
        .fn()
        .mockImplementation(({ data }: { data: { id: string } }) =>
          Promise.resolve(row({ id: data.id })),
        ),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirstOrThrow: vi
        .fn()
        .mockResolvedValue(
          row({ revokedAt: new Date('2026-12-06T10:00:00.000Z') }),
        ),
    },
    apiKeyChange: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    apiKey: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: typeof tx) => Promise<unknown>)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  const service = new ApiKeysService(prisma as unknown as PrismaService);
  return { service, prisma, tx };
}

describe('ApiKeysService.list', () => {
  it('scopes findMany and count to the caller agency and pages the result', async () => {
    const { service, prisma } = setup();
    prisma.apiKey.findMany.mockResolvedValue([row()]);
    prisma.apiKey.count.mockResolvedValue(11);
    const res = await service.list(caller, { page: 2, pageSize: 5 });
    const where = { agencyId: AGENCY };
    const call = prisma.apiKey.findMany.mock.calls[0]![0];
    expect(call.where).toEqual(where);
    expect(call.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'asc' }]);
    expect(call.skip).toBe(5);
    expect(call.take).toBe(5);
    expect(prisma.apiKey.count).toHaveBeenCalledWith({ where });
    expect(res).toMatchObject({ total: 11, page: 2, pageSize: 5 });
    expect(res.items).toHaveLength(1);
  });

  it('returns no items for a page past the end and keeps the total', async () => {
    const { service, prisma } = setup();
    prisma.apiKey.count.mockResolvedValue(3);
    const res = await service.list(caller, { page: 9, pageSize: 20 });
    expect(res.items).toEqual([]);
    expect(res.total).toBe(3);
    expect(prisma.apiKey.findMany.mock.calls[0]![0].skip).toBe(160);
  });

  it('maps a never-used, unrevoked key to nulls and a used one to ISO strings', async () => {
    const { service, prisma } = setup();
    prisma.apiKey.findMany.mockResolvedValue([
      row(),
      row({
        id: 'b',
        lastUsedAt: new Date('2026-12-05T01:00:00.000Z'),
        revokedAt: new Date('2026-12-06T02:00:00.000Z'),
      }),
    ]);
    const res = await service.list(caller, { page: 1, pageSize: 20 });
    expect(res.items[0]).toMatchObject({
      lastUsedAt: null,
      revokedAt: null,
      createdByName: 'Deepa',
      createdAt: '2026-12-01T05:30:00.000Z',
    });
    expect(res.items[1]).toMatchObject({
      lastUsedAt: '2026-12-05T01:00:00.000Z',
      revokedAt: '2026-12-06T02:00:00.000Z',
    });
  });

  it('never selects or returns the key hash', async () => {
    const { service, prisma } = setup();
    prisma.apiKey.findMany.mockResolvedValue([{ ...row(), keyHash: 'secret' }]);
    const res = await service.list(caller, { page: 1, pageSize: 20 });
    expect(prisma.apiKey.findMany.mock.calls[0]![0].select).not.toHaveProperty(
      'keyHash',
    );
    expect(res.items[0]).not.toHaveProperty('keyHash');
    expect(res.items[0]).toHaveProperty('keyPrefix');
  });
});

describe('ApiKeysService.create', () => {
  it('is a 422 at the live-key cap and creates nothing', async () => {
    const { service, tx } = setup();
    tx.apiKey.count.mockResolvedValue(API_KEYS_MAX);
    const err = await service
      .create(caller, { name: 'Careers site' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnprocessableEntityException);
    expect((err as Error).message).toBe(
      `You can have at most ${API_KEYS_MAX} live API keys. Revoke one you no longer use first.`,
    );
    expect(tx.apiKey.create).not.toHaveBeenCalled();
    expect(tx.apiKeyChange.create).not.toHaveBeenCalled();
  });

  it('allows a key one below the cap', async () => {
    const { service, tx } = setup();
    tx.apiKey.count.mockResolvedValue(API_KEYS_MAX - 1);
    await service.create(caller, { name: 'Careers site' });
    expect(tx.apiKey.create).toHaveBeenCalledTimes(1);
  });

  it('counts only live keys of the caller agency', async () => {
    const { service, tx } = setup();
    await service.create(caller, { name: 'Careers site' });
    expect(tx.apiKey.count).toHaveBeenCalledWith({
      where: { agencyId: AGENCY, revokedAt: null },
    });
  });

  it('locks the agency row before it counts', async () => {
    const { service, tx } = setup();
    await service.create(caller, { name: 'Careers site' });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    const call = tx.$queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(call[0].join('?')).toContain('FROM "agencies"');
    expect(call[0].join('?')).toContain('FOR UPDATE');
    expect(call[1]).toBe(AGENCY);
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.apiKey.count.mock.invocationCallOrder[0]!,
    );
  });

  it('returns the key once, stores only its hash and prefix, and logs a CREATED change', async () => {
    const { service, tx } = setup();
    const res = await service.create(caller, { name: 'Careers site' });
    expect(res.key.startsWith(API_KEY_PREFIX)).toBe(true);
    const data = tx.apiKey.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({
      agencyId: AGENCY,
      name: 'Careers site',
      createdById: ME,
      keyHash: hashApiKey(res.key),
      keyPrefix: res.key.slice(0, API_KEY_PREFIX.length + 6),
    });
    expect(JSON.stringify(data)).not.toContain(res.key);
    expect(tx.apiKeyChange.create).toHaveBeenCalledWith({
      data: { apiKeyId: data.id, kind: 'CREATED', changedById: ME },
    });
  });

  it('makes a different key every time', async () => {
    const { service } = setup();
    const a = await service.create(caller, { name: 'A' });
    const b = await service.create(caller, { name: 'B' });
    expect(a.key).not.toBe(b.key);
  });
});

describe('ApiKeysService.revoke', () => {
  it('is a 404 for a key outside the agency or already revoked, with no change row', async () => {
    const { service, tx } = setup();
    tx.apiKey.updateMany.mockResolvedValue({ count: 0 });
    const err = await service.revoke(caller, KEY_ID).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect((err as Error).message).toBe('API key not found.');
    expect(tx.apiKeyChange.create).not.toHaveBeenCalled();
    expect(tx.apiKey.findFirstOrThrow).not.toHaveBeenCalled();
  });

  it('revokes a live key of the caller agency, logs it and returns the re-read row', async () => {
    const { service, tx } = setup();
    const res = await service.revoke(caller, KEY_ID);
    expect(tx.apiKey.updateMany).toHaveBeenCalledWith({
      where: { id: KEY_ID, agencyId: AGENCY, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(tx.apiKeyChange.create).toHaveBeenCalledWith({
      data: { apiKeyId: KEY_ID, kind: 'REVOKED', changedById: ME },
    });
    expect(tx.apiKey.findFirstOrThrow).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: KEY_ID, agencyId: AGENCY } }),
    );
    expect(res.revokedAt).toBe('2026-12-06T10:00:00.000Z');
  });

  it('answers 404 on a second revoke of the same key', async () => {
    const { service, tx } = setup();
    await service.revoke(caller, KEY_ID);
    tx.apiKey.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.revoke(caller, KEY_ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
