import { NotFoundException, UnauthorizedException, UnprocessableEntityException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { API_KEYS_MAX, API_KEY_PREFIX } from '@fa/shared';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AgencyRestrictedException, AgencySuspendedException, type AgencyAccessService } from '../subscriptions/agency-access.js';
import { ApiKeyGuard, type PublicApiRequest } from './api-key.guard.js';
import { ApiKeysService, hashApiKey } from './api-keys.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const caller = { id: 'owner', agencyId: AGENCY };
const NOW = new Date('2026-11-13T06:00:00Z');

function ctxOf(headers: Record<string, string>, method = 'GET') {
  const request = { headers, method } as unknown as PublicApiRequest;
  return { request, context: { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext };
}

describe('ApiKeyGuard', () => {
  function setup(row: Record<string, unknown> | null = { id: 'k1', agencyId: AGENCY, revokedAt: null, lastUsedAt: null }, state = 'ACTIVE', notice: string | null = null) {
    const prisma = { apiKey: { findUnique: vi.fn().mockResolvedValue(row), updateMany: vi.fn() } };
    const access = { of: vi.fn().mockResolvedValue({ state, notice }) };
    const limits = { consume: vi.fn() };
    const guard = new ApiKeyGuard(prisma as unknown as PrismaService, access as unknown as AgencyAccessService, limits as unknown as LimitsService);
    return { guard, prisma, access, limits };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('refuses a call with no key, a malformed Authorization header or an empty X-API-Key, without counting it', async () => {
    const { guard, limits, prisma } = setup();
    const bad: Record<string, string>[] = [{}, { authorization: 'Basic abc' }, { authorization: 'Bearer' }, { 'x-api-key': '' }];
    for (const headers of bad) {
      await expect(guard.canActivate(ctxOf(headers).context)).rejects.toBeInstanceOf(UnauthorizedException);
    }
    expect(prisma.apiKey.findUnique).not.toHaveBeenCalled();
    expect(limits.consume).not.toHaveBeenCalled();
  });

  it('finds the key by its hash only, and refuses an unknown or revoked key without counting it', async () => {
    const a = setup(null);
    await expect(a.guard.canActivate(ctxOf({ authorization: 'Bearer fa_live_x' }).context)).rejects.toThrow('live API key');
    expect(a.prisma.apiKey.findUnique.mock.calls[0][0].where).toEqual({ keyHash: hashApiKey('fa_live_x') });
    const b = setup({ id: 'k1', agencyId: AGENCY, revokedAt: NOW, lastUsedAt: null });
    await expect(b.guard.canActivate(ctxOf({ authorization: 'bearer fa_live_x' }).context)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(b.limits.consume).not.toHaveBeenCalled();
  });

  it('accepts the key as a bearer token (any case) or as X-API-Key, counts the call for the key agency and sets that agency on the request', async () => {
    const a = setup();
    const { request, context } = ctxOf({ authorization: 'BEARER fa_live_x' });
    expect(await a.guard.canActivate(context)).toBe(true);
    expect(request.apiAgencyId).toBe(AGENCY);
    expect(a.limits.consume).toHaveBeenCalledWith(AGENCY, 'API_CALLS');
    const b = setup();
    const direct = ctxOf({ 'x-api-key': 'fa_live_y' });
    await b.guard.canActivate(direct.context);
    expect(b.prisma.apiKey.findUnique.mock.calls[0][0].where.keyHash).toBe(hashApiKey('fa_live_y'));
  });

  it('refuses a suspended agency (saying whether the platform did it) and refuses writes, not reads, while restricted', async () => {
    const platform = setup(undefined, 'SUSPENDED', 'SUSPENDED_BY_PLATFORM');
    await expect(platform.guard.canActivate(ctxOf({ authorization: 'Bearer k' }).context)).rejects.toBeInstanceOf(AgencySuspendedException);
    const own = setup(undefined, 'SUSPENDED', null);
    await expect(own.guard.canActivate(ctxOf({ authorization: 'Bearer k' }).context)).rejects.toBeInstanceOf(AgencySuspendedException);
    expect(own.limits.consume).not.toHaveBeenCalled();
    const restricted = setup(undefined, 'RESTRICTED');
    await expect(restricted.guard.canActivate(ctxOf({ authorization: 'Bearer k' }, 'POST').context)).rejects.toBeInstanceOf(AgencyRestrictedException);
    await expect(restricted.guard.canActivate(ctxOf({ authorization: 'Bearer k' }, 'GET').context)).resolves.toBe(true);
    await expect(restricted.guard.canActivate(ctxOf({ authorization: 'Bearer k' }, 'HEAD').context)).resolves.toBe(true);
  });

  it('records last use at most once per five minutes per key', async () => {
    const never = setup();
    await never.guard.canActivate(ctxOf({ authorization: 'Bearer k' }).context);
    expect(never.prisma.apiKey.updateMany).toHaveBeenCalledOnce();
    expect(never.prisma.apiKey.updateMany.mock.calls[0][0].data).toEqual({ lastUsedAt: NOW });
    const recent = setup({ id: 'k1', agencyId: AGENCY, revokedAt: null, lastUsedAt: new Date(NOW.getTime() - 60_000) });
    await recent.guard.canActivate(ctxOf({ authorization: 'Bearer k' }).context);
    expect(recent.prisma.apiKey.updateMany).not.toHaveBeenCalled();
    const stale = setup({ id: 'k1', agencyId: AGENCY, revokedAt: null, lastUsedAt: new Date(NOW.getTime() - 6 * 60_000) });
    await stale.guard.canActivate(ctxOf({ authorization: 'Bearer k' }).context);
    expect(stale.prisma.apiKey.updateMany).toHaveBeenCalledOnce();
  });
});

describe('ApiKeysService', () => {
  const row = (over: Record<string, unknown> = {}) => ({ id: 'k1', name: 'Zapier', keyPrefix: 'fa_live_abcdef', lastUsedAt: null, revokedAt: null, createdAt: NOW, createdBy: { name: 'Deepa' }, ...over });

  function setup() {
    const tx = {
      $queryRaw: vi.fn(),
      apiKey: { count: vi.fn().mockResolvedValue(0), create: vi.fn().mockResolvedValue(row()), updateMany: vi.fn().mockResolvedValue({ count: 1 }), findFirstOrThrow: vi.fn().mockResolvedValue(row({ revokedAt: NOW })) },
      apiKeyChange: { create: vi.fn() },
    };
    const db = {
      $transaction: vi.fn(async (arg: unknown) => (typeof arg === 'function' ? (arg as (t: unknown) => unknown)(tx) : Promise.all(arg as Promise<unknown>[]))),
      apiKey: { findMany: vi.fn().mockResolvedValue([row({ lastUsedAt: NOW })]), count: vi.fn().mockResolvedValue(1) },
    };
    return { service: new ApiKeysService(db as unknown as PrismaService), db, tx };
  }

  it('lists only the caller agency keys, newest first, never a hash or a secret', async () => {
    const { service, db } = setup();
    const out = await service.list(caller, { page: 2, pageSize: 10 } as never);
    expect(db.apiKey.findMany.mock.calls[0][0].where).toEqual({ agencyId: AGENCY });
    expect(out.items[0]).toEqual({ id: 'k1', name: 'Zapier', keyPrefix: 'fa_live_abcdef', lastUsedAt: NOW.toISOString(), revokedAt: null, createdByName: 'Deepa', createdAt: NOW.toISOString() });
    expect(JSON.stringify(out)).not.toContain('keyHash');
  });

  it('creates a key shown once, stores only its hash and prefix, locks the agency and logs the creation', async () => {
    const { service, tx } = setup();
    const out = await service.create(caller, { name: 'Zapier' } as never);
    expect(out.key.startsWith(API_KEY_PREFIX)).toBe(true);
    const data = tx.apiKey.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ agencyId: AGENCY, name: 'Zapier', createdById: 'owner', keyHash: hashApiKey(out.key) });
    expect(data.keyPrefix).toBe(out.key.slice(0, API_KEY_PREFIX.length + 6));
    expect(JSON.stringify(data)).not.toContain(out.key);
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    expect(tx.apiKeyChange.create.mock.calls[0][0].data).toEqual({ apiKeyId: 'k1', kind: 'CREATED', changedById: 'owner' });
    const second = await service.create(caller, { name: 'Other' } as never);
    expect(second.key).not.toBe(out.key);
  });

  it('refuses a key past the cap of live keys, counting only the caller agency live ones', async () => {
    const { service, tx } = setup();
    tx.apiKey.count.mockResolvedValue(API_KEYS_MAX);
    await expect(service.create(caller, { name: 'x' } as never)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(tx.apiKey.count.mock.calls[0][0].where).toEqual({ agencyId: AGENCY, revokedAt: null });
    expect(tx.apiKey.create).not.toHaveBeenCalled();
  });

  it('revokes only a live key of the caller agency and logs it; a key of another agency or already revoked is the same 404', async () => {
    const { service, tx } = setup();
    const out = await service.revoke(caller, 'k1');
    expect(tx.apiKey.updateMany.mock.calls[0][0].where).toEqual({ id: 'k1', agencyId: AGENCY, revokedAt: null });
    expect(tx.apiKeyChange.create.mock.calls[0][0].data).toEqual({ apiKeyId: 'k1', kind: 'REVOKED', changedById: 'owner' });
    expect(out.revokedAt).toBe(NOW.toISOString());
    tx.apiKey.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.revoke(caller, 'k9')).rejects.toBeInstanceOf(NotFoundException);
  });
});
