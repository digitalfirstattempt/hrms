import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  AgencyRestrictedException,
  AgencySuspendedException,
  type AgencyAccessService,
} from '../subscriptions/agency-access.js';
import { ApiKeyGuard, type PublicApiRequest } from './api-key.guard.js';
import { hashApiKey } from './api-keys.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const KEY_ID = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const NOW = new Date('2026-12-06T10:00:00.000Z');
const MIN = 60_000;
const REFUSED = 'Send a live API key as `Authorization: Bearer <key>`.';

type KeyRow = {
  id: string;
  agencyId: string;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
};
const liveRow = (over: Partial<KeyRow> = {}): KeyRow => ({
  id: KEY_ID,
  agencyId: AGENCY,
  revokedAt: null,
  lastUsedAt: null,
  ...over,
});

function setup(
  opts: {
    headers?: Record<string, string>;
    method?: string;
    row?: KeyRow | null;
    state?: 'ACTIVE' | 'RESTRICTED' | 'SUSPENDED';
    notice?: string | null;
    consume?: () => Promise<void>;
  } = {},
) {
  const request = {
    headers: opts.headers ?? {},
    method: opts.method ?? 'GET',
  } as unknown as PublicApiRequest;
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  const prisma = {
    apiKey: {
      findUnique: vi
        .fn()
        .mockResolvedValue(opts.row === undefined ? liveRow() : opts.row),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const access = {
    of: vi.fn().mockResolvedValue({
      state: opts.state ?? 'ACTIVE',
      notice: opts.notice ?? null,
    }),
  };
  const limits = {
    consume: vi.fn(opts.consume ?? (() => Promise.resolve())),
  };
  const guard = new ApiKeyGuard(
    prisma as unknown as PrismaService,
    access as unknown as AgencyAccessService,
    limits as unknown as LimitsService,
  );
  return { guard, context, request, prisma, access, limits };
}

describe('ApiKeyGuard', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  describe('reading the key', () => {
    it('is a 401 with no Authorization and no X-API-Key, and looks nothing up', async () => {
      const { guard, context, prisma, limits } = setup();
      const err = await guard.canActivate(context).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(UnauthorizedException);
      expect((err as UnauthorizedException).message).toBe(REFUSED);
      expect(prisma.apiKey.findUnique).not.toHaveBeenCalled();
      expect(limits.consume).not.toHaveBeenCalled();
    });

    it('falls back to X-API-Key when Authorization is not a Bearer', async () => {
      const { guard, context, prisma } = setup({
        headers: { authorization: 'Basic abc', 'x-api-key': 'k1' },
      });
      await expect(guard.canActivate(context)).resolves.toBe(true);
      expect(prisma.apiKey.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { keyHash: hashApiKey('k1') } }),
      );
    });

    it('accepts Bearer in any case', async () => {
      const { guard, context, prisma } = setup({
        headers: { authorization: 'bearer k1' },
      });
      await expect(guard.canActivate(context)).resolves.toBe(true);
      expect(prisma.apiKey.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { keyHash: hashApiKey('k1') } }),
      );
    });

    it('does not take a Bearer header with two tokens', async () => {
      const { guard, context, prisma } = setup({
        headers: { authorization: 'Bearer k1 extra' },
      });
      await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(prisma.apiKey.findUnique).not.toHaveBeenCalled();
    });

    it('treats an empty X-API-Key as no key', async () => {
      const { guard, context, prisma } = setup({
        headers: { 'x-api-key': '' },
      });
      await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(prisma.apiKey.findUnique).not.toHaveBeenCalled();
    });

    it('looks the key up by its SHA-256 hash with the exact select', async () => {
      const { guard, context, prisma } = setup({
        headers: { authorization: 'Bearer k1' },
      });
      await guard.canActivate(context);
      expect(prisma.apiKey.findUnique).toHaveBeenCalledWith({
        where: { keyHash: hashApiKey('k1') },
        select: { id: true, agencyId: true, revokedAt: true, lastUsedAt: true },
      });
      expect(hashApiKey('k1')).toMatch(/^[0-9a-f]{64}$/);
    });
  });

  describe('refusals', () => {
    it.each([
      ['an unknown key', null],
      ['a revoked key', liveRow({ revokedAt: new Date('2026-12-01') })],
    ])('is a 401 for %s and is not counted', async (_name, row) => {
      const { guard, context, access, limits, request } = setup({
        headers: { authorization: 'Bearer k1' },
        row,
      });
      const err = await guard.canActivate(context).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(UnauthorizedException);
      expect((err as UnauthorizedException).message).toBe(REFUSED);
      expect(access.of).not.toHaveBeenCalled();
      expect(limits.consume).not.toHaveBeenCalled();
      expect(request.apiAgencyId).toBeUndefined();
    });

    it('refuses a suspended agency, flagging a platform suspension', async () => {
      const platform = setup({
        headers: { authorization: 'Bearer k1' },
        state: 'SUSPENDED',
        notice: 'SUSPENDED_BY_PLATFORM',
      });
      const err = await platform.guard
        .canActivate(platform.context)
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AgencySuspendedException);
      expect(err).toEqual(new AgencySuspendedException(true));
      expect(platform.access.of).toHaveBeenCalledWith(AGENCY);
      expect(platform.limits.consume).not.toHaveBeenCalled();

      const own = setup({
        headers: { authorization: 'Bearer k1' },
        state: 'SUSPENDED',
        notice: 'PLAN_ENDED',
      });
      const err2 = await own.guard
        .canActivate(own.context)
        .catch((e: unknown) => e);
      expect(err2).toEqual(new AgencySuspendedException(false));
      expect(own.limits.consume).not.toHaveBeenCalled();
    });

    it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
      'refuses a %s on a restricted agency before counting it',
      async (method) => {
        const { guard, context, limits, prisma } = setup({
          headers: { authorization: 'Bearer k1' },
          state: 'RESTRICTED',
          method,
        });
        await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
          AgencyRestrictedException,
        );
        expect(limits.consume).not.toHaveBeenCalled();
        expect(prisma.apiKey.updateMany).not.toHaveBeenCalled();
      },
    );

    it.each(['GET', 'HEAD'])(
      'lets a %s through on a restricted agency and counts it',
      async (method) => {
        const { guard, context, limits } = setup({
          headers: { authorization: 'Bearer k1' },
          state: 'RESTRICTED',
          method,
        });
        await expect(guard.canActivate(context)).resolves.toBe(true);
        expect(limits.consume).toHaveBeenCalledWith(AGENCY, 'API_CALLS');
      },
    );

    it('allows a write on an active agency and counts it', async () => {
      const { guard, context, limits } = setup({
        headers: { authorization: 'Bearer k1' },
        method: 'POST',
      });
      await expect(guard.canActivate(context)).resolves.toBe(true);
      expect(limits.consume).toHaveBeenCalledWith(AGENCY, 'API_CALLS');
    });

    it('lets a quota refusal propagate and leaves the agency unset', async () => {
      const quota = new Error('quota');
      const { guard, context, request, prisma } = setup({
        headers: { authorization: 'Bearer k1' },
        consume: () => Promise.reject(quota),
      });
      await expect(guard.canActivate(context)).rejects.toBe(quota);
      expect(request.apiAgencyId).toBeUndefined();
      expect(prisma.apiKey.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('last used', () => {
    it('writes lastUsedAt for a key never used', async () => {
      const { guard, context, prisma } = setup({
        headers: { authorization: 'Bearer k1' },
        row: liveRow({ lastUsedAt: null }),
      });
      await guard.canActivate(context);
      expect(prisma.apiKey.updateMany).toHaveBeenCalledWith({
        where: {
          id: KEY_ID,
          OR: [
            { lastUsedAt: null },
            { lastUsedAt: { lt: new Date(NOW.getTime() - 5 * MIN) } },
          ],
        },
        data: { lastUsedAt: NOW },
      });
    });

    it('writes nothing for a key used four minutes ago', async () => {
      const { guard, context, prisma } = setup({
        headers: { authorization: 'Bearer k1' },
        row: liveRow({ lastUsedAt: new Date(NOW.getTime() - 4 * MIN) }),
      });
      await guard.canActivate(context);
      expect(prisma.apiKey.updateMany).not.toHaveBeenCalled();
    });

    it('writes nothing at exactly five minutes, and writes one millisecond later', async () => {
      const exact = setup({
        headers: { authorization: 'Bearer k1' },
        row: liveRow({ lastUsedAt: new Date(NOW.getTime() - 5 * MIN) }),
      });
      await exact.guard.canActivate(exact.context);
      expect(exact.prisma.apiKey.updateMany).not.toHaveBeenCalled();

      const over = setup({
        headers: { authorization: 'Bearer k1' },
        row: liveRow({ lastUsedAt: new Date(NOW.getTime() - 5 * MIN - 1) }),
      });
      await over.guard.canActivate(over.context);
      expect(over.prisma.apiKey.updateMany).toHaveBeenCalledTimes(1);
    });

    it('still lets the call through when a racing write changes nothing', async () => {
      const { guard, context, prisma, request } = setup({
        headers: { authorization: 'Bearer k1' },
      });
      prisma.apiKey.updateMany.mockResolvedValue({ count: 0 });
      await expect(guard.canActivate(context)).resolves.toBe(true);
      expect(request.apiAgencyId).toBe(AGENCY);
    });
  });

  it('takes the agency from the key row, never from a header', async () => {
    const { guard, context, request } = setup({
      headers: { authorization: 'Bearer k1', 'x-agency-id': 'OTHER' },
    });
    await guard.canActivate(context);
    expect(request.apiAgencyId).toBe(AGENCY);
  });
});
