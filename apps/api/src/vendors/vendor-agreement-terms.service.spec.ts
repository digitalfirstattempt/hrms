import { ConflictException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { VENDOR_AGREEMENT_DEFAULT_VERSION } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { VendorAgreementTermsService } from './vendor-agreement-terms.service.js';
import type { FileStorageService } from '../common/file-storage.service.js';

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
  return { service: new VendorAgreementTermsService(prisma, {} as FileStorageService), create };
}

const operator = {
  id: 'u',
  role: 'BOSS',
  agencyId: 'a',
  platformAdmin: false,
} as const;

const portalMain = {
  id: 'v',
  userId: 'vu',
  isMain: true,
  contactName: 'Deepa',
  email: 'deepa@vendor.test',
} as const;

function buildAcceptance(opts: { version: number; existing?: boolean }) {
  const create = vi.fn(() => Promise.resolve({}));
  const tx = {
    $executeRaw: vi.fn(() => Promise.resolve(1)),
    vendorAgreementTerm: {
      findFirst: vi.fn(() =>
        Promise.resolve({
          version: opts.version,
          body: 'Two',
          createdAt: new Date(),
        }),
      ),
    },
    vendorAgreementAcceptance: {
      findUnique: vi.fn(() =>
        Promise.resolve(opts.existing ? { id: 'a' } : null),
      ),
      findFirst: vi.fn(() => Promise.resolve({ version: opts.version })),
      create,
      update: vi.fn(),
      updateMany: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
    },
  };
  const prisma = {
    $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
  } as unknown as PrismaService;
  return { service: new VendorAgreementTermsService(prisma, {} as FileStorageService), tx, create };
}

describe('acceptAsVendor (T-1718, D-1718)', () => {
  it('records the vendor login, its name and the time, and never touches an earlier acceptance', async () => {
    const { service, tx, create } = buildAcceptance({ version: 2 });
    const now = new Date('2026-11-15T10:00:00Z');
    const status = await service.acceptAsVendor(portalMain, 2, now);
    expect(status.accepted).toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({
      data: {
        vendorId: 'v',
        version: 2,
        bodySnapshot: 'Two',
        acceptanceMethod: 'VENDOR_PORTAL',
        acceptedByVendorUserId: 'vu',
        acceptedByName: 'Deepa <deepa@vendor.test>',
        acceptedAt: now,
      },
    });
    const acceptance = tx.vendorAgreementAcceptance;
    expect(acceptance.update).not.toHaveBeenCalled();
    expect(acceptance.updateMany).not.toHaveBeenCalled();
    expect(acceptance.delete).not.toHaveBeenCalled();
    expect(acceptance.deleteMany).not.toHaveBeenCalled();
  });

  it('is a no-op when the vendor already accepted that version', async () => {
    const { service, create } = buildAcceptance({ version: 2, existing: true });
    await service.acceptAsVendor(portalMain, 2);
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a version that is no longer in force', async () => {
    const { service, create } = buildAcceptance({ version: 3 });
    await expect(service.acceptAsVendor(portalMain, 2)).rejects.toThrow(
      ConflictException,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a recruiter seat', async () => {
    const { service, create } = buildAcceptance({ version: 2 });
    await expect(
      service.acceptAsVendor({ ...portalMain, isMain: false }, 2),
    ).rejects.toThrow(ForbiddenException);
    expect(create).not.toHaveBeenCalled();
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
