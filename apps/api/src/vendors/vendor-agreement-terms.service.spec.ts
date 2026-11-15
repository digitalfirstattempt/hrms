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

describe('acceptForVendor keeps the audit trail (T-1717, D-1710)', () => {
  it('adds a row for the new version and never touches the earlier acceptance', async () => {
    const create = vi.fn(() => Promise.resolve({}));
    const tx = {
      $executeRaw: vi.fn(() => Promise.resolve(1)),
      vendorAgreementTerm: {
        findFirst: vi.fn(() =>
          Promise.resolve({ version: 2, body: 'Two', createdAt: new Date() }),
        ),
      },
      vendorAgreementAcceptance: {
        findUnique: vi.fn(() => Promise.resolve(null)),
        // Newest first, as the gate asks: version 2 now sits above the retained version 1.
        findFirst: vi.fn(() => Promise.resolve({ version: 2 })),
        create,
        update: vi.fn(),
        updateMany: vi.fn(),
        delete: vi.fn(),
        deleteMany: vi.fn(),
      },
    };
    const prisma = {
      vendor: { findFirst: vi.fn(() => Promise.resolve({ id: 'v' })) },
      $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
    } as unknown as PrismaService;
    const service = new VendorAgreementTermsService(prisma);
    const status = await service.acceptForVendor(operator, 'v', 2);
    expect(status.accepted).toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({ vendorId: 'v', version: 2 }),
    });
    const acceptance = tx.vendorAgreementAcceptance;
    expect(acceptance.update).not.toHaveBeenCalled();
    expect(acceptance.updateMany).not.toHaveBeenCalled();
    expect(acceptance.delete).not.toHaveBeenCalled();
    expect(acceptance.deleteMany).not.toHaveBeenCalled();
  });
});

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
