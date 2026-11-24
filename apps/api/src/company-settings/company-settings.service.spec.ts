import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CompanySettingsService } from './company-settings.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const AGENCY = { agencyId: '00000000-0000-4000-8000-000000000001' };
const NOW = new Date('2026-11-03T06:00:00Z');

function service(
  prisma: { companySettings?: object; [key: string]: unknown },
  prefix = 'FA',
  rate = '18',
  staffingPrefix = 'SI',
) {
  const settings = {
    get: vi.fn((key: string) =>
      Promise.resolve(
        key === 'invoices.gstRatePercent'
          ? rate
          : key === 'invoices.staffingNumberPrefix'
            ? staffingPrefix
            : prefix,
      ),
    ),
  };
  // `update` runs in a transaction: the mock hands the same delegates to its callback.
  const db: Record<string, unknown> = {
    invoiceSeries: { findUnique: vi.fn().mockResolvedValue(null) },
    companySettingsChange: { create: vi.fn() },
    $executeRaw: vi.fn(),
    ...prisma,
    companySettings: {
      findUnique: vi.fn().mockResolvedValue(null),
      ...prisma.companySettings,
    },
  };
  db.$transaction = vi.fn((fn: (tx: unknown) => unknown) => fn(db));
  return new CompanySettingsService(
    db as unknown as PrismaService,
    settings as unknown as AppSettingsService,
  );
}

const STORED = {
  gstin: '27AAPFU0939F1ZV',
  state: 'Maharashtra',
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
  updatedAt: new Date('2026-10-13T06:00:00Z'),
};

describe('CompanySettingsService', () => {
  it('answers nulls, the shipped rate and prefix and everything missing until the Owner sets it up', async () => {
    const prisma = {
      companySettings: { findUnique: vi.fn().mockResolvedValue(null) },
    };
    const result = await service(prisma).get(AGENCY, NOW);
    expect(result).toMatchObject({
      gstin: null,
      state: null,
      stateCode: null,
      pan: null,
      gstRatePercent: 18,
      numberPrefix: 'FA',
      nextInvoiceNumber: 'FA/26-27/0001',
      updatedAt: null,
    });
    expect(result.missing).toEqual([
      'GSTIN',
      'state',
      'legal name',
      'address',
      'account holder',
      'bank name',
      'bank branch',
      'account number',
      'IFSC',
      'HSN/SAC code',
    ]);
  });

  it('works the state code, PAN, rate and next number out from the stored row (D-201, D-202)', async () => {
    const findUnique = vi.fn().mockResolvedValue({ lastSeq: 41 });
    const prisma = {
      companySettings: { findUnique: vi.fn().mockResolvedValue(STORED) },
      invoiceSeries: { findUnique },
    };
    const result = await service(prisma, 'AB1', '5').get(AGENCY, NOW);
    expect(result).toMatchObject({
      gstin: '27AAPFU0939F1ZV',
      stateCode: '27',
      pan: 'AAPFU0939F',
      gstRatePercent: 5,
      numberPrefix: 'AB1',
      nextInvoiceNumber: 'AB1/26-27/0042',
      updatedAt: '2026-10-13T06:00:00.000Z',
    });
    expect(findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          agencyId_financialYear_kind: {
            agencyId: AGENCY.agencyId,
            financialYear: '2026-27',
            kind: 'PLACEMENT',
          },
        },
      }),
    );
  });

  it('counts the next staffing number in its own series, apart from the placement one (T-2336)', async () => {
    const findUnique = vi.fn(
      (args: { where: { agencyId_financialYear_kind: { kind: string } } }) =>
        Promise.resolve(
          args.where.agencyId_financialYear_kind.kind === 'STAFFING'
            ? { lastSeq: 2 }
            : { lastSeq: 41 },
        ),
    );
    const prisma = {
      companySettings: { findUnique: vi.fn().mockResolvedValue(STORED) },
      invoiceSeries: { findUnique },
    };
    const result = await service(prisma, 'AB1', '5', 'ST').get(AGENCY, NOW);
    expect(result).toMatchObject({
      nextInvoiceNumber: 'AB1/26-27/0042',
      staffingNumberPrefix: 'ST',
      nextStaffingInvoiceNumber: 'ST/26-27/0003',
    });
  });

  it('numbers the next invoice in the new financial year from 1 April, India time', async () => {
    const prisma = {
      companySettings: { findUnique: vi.fn().mockResolvedValue(STORED) },
    };
    const result = await service(prisma).get(
      AGENCY,
      new Date('2027-03-31T19:00:00Z'),
    );
    expect(result.nextInvoiceNumber).toBe('FA/27-28/0001');
  });

  it('upserts the one row on the singleton key, stamped with the caller', async () => {
    const upsert = vi.fn().mockResolvedValue(STORED);
    await service({ companySettings: { upsert } }).update(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        role: 'BOSS',
      },
      { gstin: '27AAPFU0939F1ZV', state: 'Maharashtra' },
      NOW,
    );
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          agencyId_singleton: { agencyId: AGENCY.agencyId, singleton: true },
        },
        create: expect.objectContaining({
          agencyId: AGENCY.agencyId,
          updatedById: ME,
        }),
        update: expect.objectContaining({ updatedById: ME }),
      }),
    );
  });

  it('leaves a statutory field the body omits alone and clears one sent null (T-518, D-098)', async () => {
    const upsert = vi.fn().mockResolvedValue(STORED);
    await service({ companySettings: { upsert } }).update(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        role: 'BOSS',
      },
      {
        gstin: '27AAPFU0939F1ZV',
        state: 'Maharashtra',
        legalName: 'Deepa Staffing Private Limited',
        terms: null,
      },
      NOW,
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

  it('stores the state as the GSTIN names it, whatever the case typed (D-203)', async () => {
    const upsert = vi.fn().mockResolvedValue(STORED);
    await service({ companySettings: { upsert } }).update(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        role: 'BOSS',
      },
      { gstin: '27AAPFU0939F1ZV', state: 'maharashtra' },
      NOW,
    );
    const args = upsert.mock.calls[0]?.[0] as {
      update: Record<string, unknown>;
    };
    expect(args.update.state).toBe('Maharashtra');
  });

  it('writes one change row with the changed fields before and after, the account number masked (T-2210, D-22210)', async () => {
    const upsert = vi.fn().mockResolvedValue(STORED);
    const create = vi.fn();
    const findUnique = vi
      .fn()
      .mockResolvedValue({ ...STORED, bankAccountNumber: '000123456789' });
    await service({
      companySettings: { upsert, findUnique },
      companySettingsChange: { create },
    }).update(
      { ...AGENCY, id: ME, role: 'BOSS' },
      {
        gstin: '27AAPFU0939F1ZV',
        state: 'Maharashtra',
        legalName: 'Deepa Staffing Private Limited',
        bankAccountNumber: '000987654321',
      },
      NOW,
    );
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({
      data: {
        agencyId: AGENCY.agencyId,
        changedById: ME,
        changes: [
          {
            field: 'legalName',
            from: null,
            to: 'Deepa Staffing Private Limited',
          },
          { field: 'bankAccountNumber', from: '****6789', to: '****4321' },
        ],
      },
    });
  });

  it('writes no change row when nothing changed', async () => {
    const create = vi.fn();
    await service({
      companySettings: {
        upsert: vi.fn().mockResolvedValue(STORED),
        findUnique: vi.fn().mockResolvedValue(STORED),
      },
      companySettingsChange: { create },
    }).update(
      { ...AGENCY, id: ME, role: 'BOSS' },
      { gstin: '27AAPFU0939F1ZV', state: 'Maharashtra', terms: null },
      NOW,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a state the GSTIN does not name, on the state field (D-203)', async () => {
    const upsert = vi.fn();
    await expect(
      service({ companySettings: { upsert } }).update(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          role: 'BOSS',
        },
        { gstin: '27AAPFU0939F1ZV', state: 'Karnataka' },
        NOW,
      ),
    ).rejects.toMatchObject({
      response: {
        fields: { state: [expect.stringContaining('which is Maharashtra')] },
      },
    });
    expect(upsert).not.toHaveBeenCalled();
  });

  it('refuses a GSTIN whose state code is not a GST state, on the gstin field (D-203)', async () => {
    const upsert = vi.fn();
    await expect(
      service({ companySettings: { upsert } }).update(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          role: 'BOSS',
        },
        { gstin: '28AAPFU0939F1ZV', state: 'Maharashtra' },
        NOW,
      ),
    ).rejects.toMatchObject({
      response: {
        fields: { gstin: [expect.stringContaining('not a GST state code')] },
      },
    });
    expect(upsert).not.toHaveBeenCalled();
  });
});
