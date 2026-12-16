import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';
import { IS_PUBLIC } from '../auth/public.decorator.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ApiKeyGuard, type PublicApiRequest } from './api-key.guard.js';
import { PublicApiController } from './public-api.controller.js';

function build(findUniqueOrThrow = vi.fn().mockResolvedValue({ name: 'Acme' })) {
  const prisma = { agency: { findUniqueOrThrow } };
  return {
    findUniqueOrThrow,
    controller: new PublicApiController(prisma as unknown as PrismaService),
  };
}

describe('PublicApiController', () => {
  it('is public (no session), behind the API key guard, with no role gate', () => {
    expect(Reflect.getMetadata(IS_PUBLIC, PublicApiController)).toBe(true);
    expect(Reflect.getMetadata(GUARDS_METADATA, PublicApiController)).toEqual([
      ApiKeyGuard,
    ]);
    expect(Reflect.getMetadata(ROLES_KEY, PublicApiController)).toBeUndefined();
  });

  it('serves only GET public/v1/ping', () => {
    const names = Object.getOwnPropertyNames(PublicApiController.prototype).filter(
      (n) => n !== 'constructor',
    );
    expect(names).toEqual(['ping']);
    const ping = PublicApiController.prototype.ping;
    expect(Reflect.getMetadata('method', ping)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata('path', ping)).toBe('v1/ping');
    expect(Reflect.getMetadata('path', PublicApiController)).toBe('public');
  });

  it("names the key's agency, read by the id the guard set", async () => {
    const { controller, findUniqueOrThrow } = build();
    const out = await controller.ping({ apiAgencyId: 'agency-1' } as PublicApiRequest);
    expect(findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: 'agency-1' },
      select: { name: true },
    });
    expect(out).toEqual({ ok: true, agency: 'Acme' });
  });

  it('lets a missing agency row fail, never answers ok for it', async () => {
    const { controller } = build(vi.fn().mockRejectedValue(new Error('gone')));
    await expect(
      controller.ping({ apiAgencyId: 'agency-2' } as PublicApiRequest),
    ).rejects.toThrow('gone');
  });
});
