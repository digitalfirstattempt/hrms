import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { VENDOR_AGREEMENT_DEFAULT_VERSION } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { VendorAgreementTermsService } from './vendor-agreement-terms.service.js';

function build(latest: { version: number; body: string } | null) {
  const create = vi.fn(
    ({ data }: { data: { version: number; body: string } }) =>
      Promise.resolve({ ...data, createdAt: new Date('2026-11-13T00:00:00Z') }),
  );
  const tx = {
    $executeRaw: vi.fn(() => Promise.resolve(1)),
    vendorAgreementTerm: {
      findFirst: vi.fn(() =>
        Promise.resolve(latest && { ...latest, createdAt: new Date() }),
      ),
      create,
    },
  };
  const prisma = {
    ...tx,
    $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
  } as unknown as PrismaService;
  return { service: new VendorAgreementTermsService(prisma), create };
}

const operator = {
  id: 'u',
  role: 'BOSS',
  agencyId: 'a',
  platformAdmin: false,
} as const;

describe('VendorAgreementTermsService', () => {
  it('reads the shipped version while nothing is published', async () => {
    const { service } = build(null);
    expect((await service.current()).version).toBe(
      VENDOR_AGREEMENT_DEFAULT_VERSION,
    );
  });

  it('reads the highest published version', async () => {
    const { service } = build({ version: 4, body: 'Four' });
    expect(await service.current()).toMatchObject({ version: 4, body: 'Four' });
  });

  it('refuses a caller who is not a platform admin', async () => {
    const { service, create } = build(null);
    await expect(
      service.publish(operator, { body: 'x' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(create).not.toHaveBeenCalled();
  });
});
