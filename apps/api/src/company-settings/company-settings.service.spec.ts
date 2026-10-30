import type { PrismaService } from '../prisma/prisma.service.js';
import { CompanySettingsService } from './company-settings.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';

function service(prisma: object) {
  return new CompanySettingsService(prisma as unknown as PrismaService);
}

describe('CompanySettingsService', () => {
  it('answers nulls until the Owner sets the GSTIN and state', async () => {
    const prisma = {
      companySettings: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    await expect(service(prisma).get()).resolves.toEqual({
      gstin: null,
      state: null,
      legalName: null,
      address: null,
      bankHolder: null,
      bankName: null,
      bankBranch: null,
      bankAccountNumber: null,
      bankIfsc: null,
      sacCode: null,
      terms: null,
      signatoryName: null,
      signatoryTitle: null,
      updatedAt: null,
    });
  });

  it('answers the stored values with an ISO timestamp', async () => {
    const prisma = {
      companySettings: {
        findFirst: vi.fn().mockResolvedValue({
          gstin: '27AAPFU0939F1ZV',
          state: 'Maharashtra',
          updatedAt: new Date('2026-10-13T06:00:00Z'),
        }),
      },
    };
    await expect(service(prisma).get()).resolves.toEqual({
      gstin: '27AAPFU0939F1ZV',
      state: 'Maharashtra',
      updatedAt: '2026-10-13T06:00:00.000Z',
    });
  });

  it('upserts the one row on the singleton key, stamped with the caller', async () => {
    const upsert = vi.fn().mockResolvedValue({
      gstin: '27AAPFU0939F1ZV',
      state: 'Maharashtra',
      updatedAt: new Date('2026-10-13T06:00:00Z'),
    });
    await service({ companySettings: { upsert } }).update(
      { id: ME, role: 'BOSS' },
      { gstin: '27AAPFU0939F1ZV', state: 'Maharashtra' },
    );
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { singleton: true },
        create: expect.objectContaining({ updatedById: ME }),
        update: expect.objectContaining({ updatedById: ME }),
      }),
    );
  });

  it('leaves a statutory field the body omits alone and clears one sent null (T-518, D-098)', async () => {
    const upsert = vi.fn().mockResolvedValue({
      gstin: '27AAPFU0939F1ZV',
      state: 'Maharashtra',
      updatedAt: new Date('2026-10-13T06:00:00Z'),
    });
    await service({ companySettings: { upsert } }).update(
      { id: ME, role: 'BOSS' },
      {
        gstin: '27AAPFU0939F1ZV',
        state: 'Maharashtra',
        legalName: 'Deepa Staffing Private Limited',
        terms: null,
      },
    );
    const args = upsert.mock.calls[0]?.[0] as {
      update: Record<string, unknown>;
    };
    expect(args.update.legalName).toBe('Deepa Staffing Private Limited');
    expect(args.update.terms).toBeNull();
    // `undefined` is what Prisma reads as "do not touch this column".
    expect(args.update.bankName).toBeUndefined();
    expect(args.update.sacCode).toBeUndefined();
  });
});
