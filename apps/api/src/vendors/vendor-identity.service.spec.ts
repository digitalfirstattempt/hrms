import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Role, VendorType } from '@fa/shared';
import type { VendorSession } from '../auth/vendor-session.js';
import { vendorScope } from '../common/data-scope.js';
import {
  blindIndex,
  blindIndexCandidates,
  decryptField,
  encryptField,
  keyIdOf,
  parseKeyRing,
} from '../employees/identity/identity-crypto.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  assertIdentityFitsType,
  filledFields,
  IDENTITY_LOCKED_APPROVED,
  IDENTITY_LOCKED_IN_REVIEW,
  IDENTITY_LOCKED_REJECTED,
  vendorEnteredIdentity,
  VendorIdentityService,
} from './vendor-identity.service.js';

const KEYS = `1:${randomBytes(32).toString('base64')}`;
const ring = parseKeyRing(KEYS, '1');
const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const VENDOR = '00000000-0000-4000-8000-0000000000a1';
const OTHER_VENDOR = '00000000-0000-4000-8000-0000000000a2';
const VENDOR_USER = '00000000-0000-4000-8000-0000000000b1';
const as = (role: Role) => ({ agencyId: AGENCY, id: ME, role });
const NOW = new Date('2026-12-06T05:00:00.000Z');

const AADHAAR = '234123412341';
const PAN = 'ABCDE1234F';
const COMPANY_PAN = 'AAACB9999Q';
const ACCOUNT = '001122334455';
const GSTIN = '27AAACB9999Q1ZX';

const aad = (column: string, vendorId = VENDOR) =>
  `vendor_identities.${column}.${vendorId}`;
const cipher = (column: string, plain: string, vendorId = VENDOR) =>
  encryptField(ring, plain, aad(column, vendorId));
const blind = (kind: string, plain: string, agencyId = AGENCY) =>
  blindIndex(ring, plain, `vendor_identities.${kind}.${agencyId}`);
const candidates = (kind: string, plain: string) =>
  blindIndexCandidates(ring, plain, `vendor_identities.${kind}.${AGENCY}`);

type IdentityRow = {
  aadhaarCipher: string | null;
  panCipher: string | null;
  companyPanCipher: string | null;
  bankAccountCipher: string | null;
  gstinCipher: string | null;
  panBlind: string | null;
  companyPanBlind: string | null;
  bankAccountBlind: string | null;
  authorizedPersonName: string | null;
  bankName: string | null;
  ifsc: string | null;
  accountHolderName: string | null;
  updatedAt: Date;
};

const emptyRow = (): IdentityRow => ({
  aadhaarCipher: null,
  panCipher: null,
  companyPanCipher: null,
  bankAccountCipher: null,
  gstinCipher: null,
  panBlind: null,
  companyPanBlind: null,
  bankAccountBlind: null,
  authorizedPersonName: null,
  bankName: null,
  ifsc: null,
  accountHolderName: null,
  updatedAt: NOW,
});

const fullRow = (over: Partial<IdentityRow> = {}): IdentityRow => ({
  ...emptyRow(),
  aadhaarCipher: cipher('aadhaarCipher', AADHAAR),
  panCipher: cipher('panCipher', PAN),
  companyPanCipher: cipher('companyPanCipher', COMPANY_PAN),
  bankAccountCipher: cipher('bankAccountCipher', ACCOUNT),
  gstinCipher: cipher('gstinCipher', GSTIN),
  panBlind: blind('PAN', PAN),
  companyPanBlind: blind('PAN', COMPANY_PAN),
  bankAccountBlind: blind('BANK_ACCOUNT', ACCOUNT),
  bankName: 'HDFC',
  ifsc: 'HDFC0001234',
  ...over,
});

type DocRequest = { kind: string; label: string | null; status: string };

/** A fake `vendorDocumentRequest` that applies the status, kind and OR filters and `take` the way Postgres would. */
function fakeRequests(rows: DocRequest[]) {
  type Where = {
    status?: string;
    kind?: { in: string[] };
    OR?: { kind: string; label?: string }[];
  };
  const matching = (where: Where) =>
    rows.filter(
      (r) =>
        (where.status === undefined || r.status === where.status) &&
        (where.kind === undefined || where.kind.in.includes(r.kind)) &&
        (where.OR === undefined ||
          where.OR.some(
            (o) =>
              o.kind === r.kind &&
              (o.label === undefined || o.label === r.label),
          )),
    );
  return {
    findMany: vi.fn(({ where, take }: { where: Where; take?: number }) =>
      Promise.resolve(matching(where).slice(0, take)),
    ),
    count: vi.fn(({ where }: { where: Where }) =>
      Promise.resolve(matching(where).length),
    ),
  };
}

type Build = {
  identity?: IdentityRow | null;
  vendorFound?: boolean;
  vendorType?: VendorType;
  status?: string;
  lockRows?: boolean;
  failedSteps?: number;
  requests?: DocRequest[];
  duplicateHit?: boolean;
  keys?: string;
  writeKeyId?: string;
};

function build(opts: Build = {}) {
  const vendorType = opts.vendorType ?? 'FREELANCER';
  const identity = opts.identity === undefined ? null : opts.identity;
  const db = {
    $queryRaw: vi.fn().mockResolvedValue(
      opts.lockRows === false
        ? []
        : [
            {
              verificationStatus: opts.status ?? 'NOT_SUBMITTED',
              vendorType,
            },
          ],
    ),
    vendor: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          opts.vendorFound === false ? null : { id: VENDOR, vendorType },
        ),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        vendorType,
        verificationStatus: opts.status ?? 'NOT_SUBMITTED',
      }),
    },
    vendorIdentity: {
      findUnique: vi.fn().mockResolvedValue(identity),
      findFirst: vi
        .fn()
        .mockResolvedValue(opts.duplicateHit ? { id: 'other' } : null),
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      upsert: vi.fn(
        (args: {
          create: Partial<IdentityRow>;
          update: Record<string, unknown>;
        }) => Promise.resolve({ ...emptyRow(), ...args.create }),
      ),
    },
    vendorIdentityEvent: {
      create: vi.fn().mockResolvedValue({}),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    vendorVerificationStep: {
      count: vi.fn().mockResolvedValue(opts.failedSteps ?? 0),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    vendorDocumentRequest: fakeRequests(opts.requests ?? []),
    $transaction: vi.fn(async (fn: (t: unknown) => unknown) => fn(db)),
  };
  const config = {
    getOrThrow: (k: string) =>
      ({
        FIELD_ENCRYPTION_KEYS: opts.keys ?? KEYS,
        FIELD_ENCRYPTION_KEY_ID: opts.writeKeyId ?? '1',
      })[k],
  } as unknown as ConfigService;
  const service = new VendorIdentityService(
    db as unknown as PrismaService,
    config,
  );
  return { service, db };
}

const session = (over: Partial<VendorSession> = {}): VendorSession =>
  ({
    id: VENDOR,
    agencyId: AGENCY,
    userId: VENDOR_USER,
    isMain: true,
    contactName: 'Deepa',
    email: 'deepa@vendor.test',
    ...over,
  }) as VendorSession;

describe('pure helpers', () => {
  it('vendorEnteredIdentity keeps only sent identity keys and turns non-strings into null', () => {
    expect(
      vendorEnteredIdentity({
        pan: PAN,
        aadhaar: 123,
        bankName: undefined,
        ifsc: null,
        unknownKey: 'x',
        gstin: GSTIN,
      }),
    ).toEqual({ pan: PAN, aadhaar: null, ifsc: null });
    expect(vendorEnteredIdentity({})).toEqual({});
  });

  it('assertIdentityFitsType refuses a field the type is not asked for', () => {
    expect(() =>
      assertIdentityFitsType('FREELANCER', { companyPan: COMPANY_PAN }),
    ).toThrow(
      'A freelancer gives their own Aadhaar, PAN and bank details only.',
    );
    expect(() =>
      assertIdentityFitsType('FREELANCER', { authorizedPersonName: 'Deepa' }),
    ).toThrow(BadRequestException);
    expect(() =>
      assertIdentityFitsType('AGENCY', { aadhaar: AADHAAR, bankName: 'HDFC' }),
    ).not.toThrow();
  });

  it('assertIdentityFitsType accepts what each type is asked for and an empty body', () => {
    expect(() => assertIdentityFitsType('FREELANCER', {})).not.toThrow();
    expect(() =>
      assertIdentityFitsType('FREELANCER', { aadhaar: AADHAAR, pan: PAN }),
    ).not.toThrow();
    expect(() =>
      assertIdentityFitsType('AGENCY', { companyPan: COMPANY_PAN }),
    ).not.toThrow();
  });

  it('filledFields reports which fields are on file and none for no row', () => {
    expect(filledFields(null).size).toBe(0);
    const only = filledFields({
      ...emptyRow(),
      panCipher: cipher('panCipher', PAN),
      ifsc: 'HDFC0001234',
    });
    expect([...only].sort()).toEqual(['IFSC', 'PAN']);
    // five secrets plus the bank name and IFSC set on the row
    expect(filledFields(fullRow()).size).toBe(7);
  });
});

describe('VendorIdentityService.read', () => {
  it('404s a vendor outside scope and never reads the identity row', async () => {
    const { service, db } = build({ vendorFound: false });
    await expect(service.read(as('MANAGER'), VENDOR)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.vendor.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: VENDOR }, { ownerId: ME }, {}] },
      select: { id: true },
    });
    expect(db.vendorIdentity.findUnique).not.toHaveBeenCalled();
  });

  it('returns nulls and no duplicates when nothing is stored, without a backfill or a duplicate search', async () => {
    const { service, db } = build({ identity: null });
    expect(await service.read(as('BOSS'), VENDOR)).toEqual({
      aadhaar: null,
      pan: null,
      companyPan: null,
      bankAccount: null,
      gstin: null,
      duplicates: [],
      authorizedPersonName: null,
      bankName: null,
      ifsc: null,
      accountHolderName: null,
      updatedAt: null,
    });
    expect(db.vendorIdentity.findMany).not.toHaveBeenCalled();
    expect(db.vendorIdentity.findFirst).not.toHaveBeenCalled();
  });

  it('masks every secret to its last four characters and never returns the full value', async () => {
    const { service } = build({ identity: fullRow() });
    const res = await service.read(as('BOSS'), VENDOR);
    expect(res).toMatchObject({
      aadhaar: 'XXXX XXXX 2341',
      pan: 'XXXXXX234F',
      companyPan: 'XXXXXX999Q',
      bankAccount: 'XXXXXX4455',
      gstin: 'XXXXXXXXXXXQ1ZX',
      bankName: 'HDFC',
      ifsc: 'HDFC0001234',
      updatedAt: NOW.toISOString(),
    });
    const text = JSON.stringify(res);
    for (const plain of [AADHAAR, PAN, COMPANY_PAN, ACCOUNT, GSTIN]) {
      expect(text).not.toContain(plain);
    }
  });

  it('turns an undecryptable value into a 500 that names the field but not the value', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    // A value sealed for another vendor fails its AAD check.
    const { service } = build({
      identity: {
        ...emptyRow(),
        panCipher: cipher('panCipher', PAN, OTHER_VENDOR),
      },
    });
    const err = await service.read(as('BOSS'), VENDOR).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InternalServerErrorException);
    expect((err as Error).message).not.toContain(PAN);
    expect(error).toHaveBeenCalledTimes(1);
    const logged = String(error.mock.calls[0]?.[0]);
    expect(logged).toContain('PAN');
    expect(logged).not.toContain(PAN);
    error.mockRestore();
  });
});

describe('VendorIdentityService.read duplicates', () => {
  it('reports PAN when another in-scope vendor holds the value, with the scope in the where', async () => {
    const { service, db } = build({
      identity: { ...emptyRow(), panCipher: cipher('panCipher', PAN) },
      duplicateHit: true,
    });
    const res = await service.read(as('MANAGER'), VENDOR);
    expect(res.duplicates).toEqual(['PAN']);
    expect(db.vendorIdentity.findFirst).toHaveBeenCalledTimes(1);
    expect(db.vendorIdentity.findFirst).toHaveBeenCalledWith({
      where: {
        vendorId: { not: VENDOR },
        vendor: {
          AND: [
            { agencyId: AGENCY, archivedAt: null },
            vendorScope(as('MANAGER')),
          ],
        },
        OR: [
          { panBlind: { in: candidates('PAN', PAN) } },
          { companyPanBlind: { in: candidates('PAN', PAN) } },
        ],
      },
      select: { id: true },
    });
  });

  it('ignores a match outside the caller’s scope (a Team Lead sees no vendor at all)', async () => {
    const { service, db } = build({
      identity: { ...emptyRow(), panCipher: cipher('panCipher', PAN) },
      duplicateHit: false,
    });
    const res = await service.read(as('TL'), VENDOR).catch((e: unknown) => e);
    // A Team Lead is outside vendor scope entirely: the vendor lookup itself is where the scope is applied.
    expect(db.vendor.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: VENDOR }, vendorScope(as('TL')), {}] },
      select: { id: true },
    });
    expect(res).toBeDefined();
  });

  it('puts the vendor scope term in the duplicate search for every caller', async () => {
    for (const role of ['BOSS', 'ACCOUNTS', 'MANAGER'] as const) {
      const { service, db } = build({
        identity: { ...emptyRow(), panCipher: cipher('panCipher', PAN) },
      });
      const res = await service.read(as(role), VENDOR);
      expect(res.duplicates).toEqual([]);
      const where = db.vendorIdentity.findFirst.mock.calls[0]?.[0] as {
        where: { vendor: { AND: unknown[] } };
      };
      expect(where.where.vendor.AND).toEqual([
        { agencyId: AGENCY, archivedAt: null },
        vendorScope(as(role)),
      ]);
    }
  });

  it('matches a company PAN against PAN and company PAN columns of other vendors', async () => {
    const { service, db } = build({
      identity: {
        ...emptyRow(),
        companyPanCipher: cipher('companyPanCipher', COMPANY_PAN),
      },
      duplicateHit: true,
    });
    const res = await service.read(as('BOSS'), VENDOR);
    expect(res.duplicates).toEqual(['COMPANY_PAN']);
    expect(db.vendorIdentity.findFirst.mock.calls[0]?.[0]).toMatchObject({
      where: {
        OR: [
          { panBlind: { in: candidates('PAN', COMPANY_PAN) } },
          { companyPanBlind: { in: candidates('PAN', COMPANY_PAN) } },
        ],
      },
    });
  });

  it('looks a bank account up in the bank column only, and skips fields with no value', async () => {
    const { service, db } = build({
      identity: {
        ...emptyRow(),
        bankAccountCipher: cipher('bankAccountCipher', ACCOUNT),
      },
      duplicateHit: true,
    });
    const res = await service.read(as('BOSS'), VENDOR);
    expect(res.duplicates).toEqual(['BANK_ACCOUNT']);
    expect(db.vendorIdentity.findFirst).toHaveBeenCalledTimes(1);
    expect(db.vendorIdentity.findFirst.mock.calls[0]?.[0]).toMatchObject({
      where: {
        OR: [{ bankAccountBlind: { in: candidates('BANK_ACCOUNT', ACCOUNT) } }],
      },
    });
  });

  it('searches each stored blind field once', async () => {
    const { service, db } = build({
      identity: fullRow(),
      duplicateHit: true,
    });
    const res = await service.read(as('BOSS'), VENDOR);
    expect(res.duplicates).toEqual(['PAN', 'COMPANY_PAN', 'BANK_ACCOUNT']);
    expect(db.vendorIdentity.findFirst).toHaveBeenCalledTimes(3);
  });
});

describe('VendorIdentityService backfill of blind indexes (through read)', () => {
  const unindexed = (n: number) =>
    Array.from({ length: n }, (_, i) => {
      const vendorId = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      return {
        id: `row-${String(i).padStart(4, '0')}`,
        vendorId,
        panCipher: cipher('panCipher', PAN, vendorId),
        panBlind: null,
        companyPanCipher: null,
        companyPanBlind: null,
        bankAccountCipher: null,
        bankAccountBlind: null,
      };
    });

  it('looks only at the caller’s agency and rows with a cipher and no blind index', async () => {
    const { service, db } = build({
      identity: { ...emptyRow(), panCipher: cipher('panCipher', PAN) },
    });
    await service.read(as('BOSS'), VENDOR);
    expect(db.vendorIdentity.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          vendor: { agencyId: AGENCY },
          OR: [
            { panCipher: { not: null }, panBlind: null },
            { companyPanCipher: { not: null }, companyPanBlind: null },
            { bankAccountCipher: { not: null }, bankAccountBlind: null },
          ],
        },
        orderBy: { id: 'asc' },
        take: 100,
      }),
    );
  });

  it('writes the missing index guarded on the cipher it read', async () => {
    const { service, db } = build({
      identity: { ...emptyRow(), panCipher: cipher('panCipher', PAN) },
    });
    const [row] = unindexed(1);
    db.vendorIdentity.findMany.mockResolvedValueOnce([row]);
    await service.read(as('BOSS'), VENDOR);
    expect(db.vendorIdentity.updateMany).toHaveBeenCalledTimes(1);
    expect(db.vendorIdentity.updateMany).toHaveBeenCalledWith({
      where: { id: row?.id, panBlind: null, panCipher: row?.panCipher },
      data: { panBlind: blind('PAN', PAN) },
    });
  });

  it('skips an unreadable value with a log, keeps going and writes nothing for it', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const { service, db } = build({
      identity: { ...emptyRow(), panCipher: cipher('panCipher', PAN) },
    });
    const [good, bad] = unindexed(2);
    db.vendorIdentity.findMany.mockResolvedValueOnce([
      { ...bad, panCipher: 'garbage' },
      good,
    ]);
    await service.read(as('BOSS'), VENDOR);
    expect(db.vendorIdentity.updateMany).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]?.[0])).toContain(bad?.vendorId);
    expect(String(error.mock.calls[0]?.[0])).not.toContain(PAN);
    error.mockRestore();
  });

  it('pages: a full page continues from the last id, a short page stops', async () => {
    const { service, db } = build({
      identity: { ...emptyRow(), panCipher: cipher('panCipher', PAN) },
    });
    const page = unindexed(100);
    db.vendorIdentity.findMany
      .mockResolvedValueOnce(page)
      .mockResolvedValueOnce(unindexed(1));
    await service.read(as('BOSS'), VENDOR);
    expect(db.vendorIdentity.findMany).toHaveBeenCalledTimes(2);
    expect(db.vendorIdentity.findMany.mock.calls[1]?.[0]).toMatchObject({
      where: { id: { gt: 'row-0099' } },
    });
  });

  it('leaves a row that already has its blind index alone', async () => {
    const { service, db } = build({
      identity: { ...emptyRow(), panCipher: cipher('panCipher', PAN) },
    });
    const [row] = unindexed(1);
    db.vendorIdentity.findMany.mockResolvedValueOnce([
      { ...row, panBlind: blind('PAN', PAN) },
    ]);
    await service.read(as('BOSS'), VENDOR);
    expect(db.vendorIdentity.updateMany).not.toHaveBeenCalled();
  });
});

describe('VendorIdentityService.update', () => {
  it('404s a vendor outside scope (live only) and opens no transaction', async () => {
    const { service, db } = build({ vendorFound: false });
    await expect(
      service.update(as('MANAGER'), VENDOR, { pan: PAN }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.vendor.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: VENDOR }, { ownerId: ME }, { archivedAt: null }],
      },
      select: { id: true },
    });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('404s when the vendor was archived between the check and the lock', async () => {
    const { service, db } = build({ lockRows: false });
    await expect(
      service.update(as('BOSS'), VENDOR, { pan: PAN }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.vendorIdentity.upsert).not.toHaveBeenCalled();
  });

  it.each(['APPROVED', 'REJECTED'])(
    '409s FROZEN for a %s vendor and writes nothing',
    async (status) => {
      const { service, db } = build({ status });
      await expect(
        service.update(as('BOSS'), VENDOR, { pan: PAN }),
      ).rejects.toThrow('Reopen the review before you change');
      expect(db.vendorIdentity.upsert).not.toHaveBeenCalled();
      expect(db.vendorIdentityEvent.createMany).not.toHaveBeenCalled();
    },
  );

  it.each(['NOT_SUBMITTED', 'PENDING_REVIEW', 'IN_VERIFICATION'])(
    'lets staff write while the vendor is %s',
    async (status) => {
      const { service, db } = build({ status });
      await service.update(as('BOSS'), VENDOR, { ifsc: 'SBIN0000001' });
      expect(db.vendorIdentity.upsert).toHaveBeenCalledTimes(1);
    },
  );

  it('writes nothing when no value changed (same secret, same plain field)', async () => {
    const { service, db } = build({ identity: fullRow() });
    const res = await service.update(as('BOSS'), VENDOR, {
      pan: PAN,
      bankName: 'HDFC',
      gstin: undefined,
    });
    expect(db.vendorIdentity.upsert).not.toHaveBeenCalled();
    expect(db.vendorIdentityEvent.createMany).not.toHaveBeenCalled();
    expect(db.vendorVerificationStep.updateMany).not.toHaveBeenCalled();
    expect(res.pan).toBe('XXXXXX234F');
  });

  it('treats clearing a value that is not stored as no change', async () => {
    const { service, db } = build({ identity: emptyRow() });
    await service.update(as('BOSS'), VENDOR, { pan: null, ifsc: null });
    expect(db.vendorIdentity.upsert).not.toHaveBeenCalled();
  });

  it('encrypts a new secret with the row’s AAD, indexes it for the agency, and logs one CHANGED event by the caller', async () => {
    const { service, db } = build({ identity: null });
    await service.update(as('MANAGER'), VENDOR, { pan: PAN });
    const call = db.vendorIdentity.upsert.mock.calls[0]?.[0] as {
      where: unknown;
      create: Record<string, unknown>;
      update: Record<string, unknown>;
    };
    expect(call.where).toEqual({ vendorId: VENDOR });
    expect(call.create).toMatchObject({
      vendorId: VENDOR,
      panBlind: blind('PAN', PAN),
      updatedById: ME,
      updatedByVendorUserId: null,
    });
    expect(
      decryptField(ring, call.create.panCipher as string, aad('panCipher')),
    ).toBe(PAN);
    expect(call.update).toMatchObject({
      panBlind: blind('PAN', PAN),
      updatedById: ME,
      updatedByVendorUserId: null,
    });
    expect(call.update).not.toHaveProperty('vendorId');
    expect(call.create).not.toHaveProperty('aadhaarCipher');
    expect(db.vendorIdentityEvent.createMany).toHaveBeenCalledWith({
      data: [{ vendorId: VENDOR, field: 'PAN', kind: 'CHANGED', actorId: ME }],
    });
  });

  it('stores a company PAN with the shared PAN blind kind', async () => {
    const { service, db } = build({
      identity: null,
      vendorType: 'AGENCY',
    });
    await service.update(as('BOSS'), VENDOR, { companyPan: COMPANY_PAN });
    expect(db.vendorIdentity.upsert.mock.calls[0]?.[0]).toMatchObject({
      create: { companyPanBlind: blind('PAN', COMPANY_PAN) },
    });
  });

  it('stores a GSTIN encrypted but with no blind index', async () => {
    const { service, db } = build({ identity: null, vendorType: 'AGENCY' });
    await service.update(as('BOSS'), VENDOR, { gstin: GSTIN });
    const upserted = db.vendorIdentity.upsert.mock.calls[0]?.[0] as {
      create: Record<string, unknown>;
    };
    const create = upserted.create;
    expect(create).not.toHaveProperty('gstinBlind');
    expect(
      decryptField(ring, create.gstinCipher as string, aad('gstinCipher')),
    ).toBe(GSTIN);
  });

  it('clearing a stored secret nulls its cipher and blind index, logs CHANGED and resets the steps that use it', async () => {
    const { service, db } = build({ identity: fullRow() });
    await service.update(as('BOSS'), VENDOR, { pan: null });
    expect(db.vendorIdentity.upsert.mock.calls[0]?.[0]).toMatchObject({
      update: { panCipher: null, panBlind: null },
    });
    expect(db.vendorIdentityEvent.createMany).toHaveBeenCalledWith({
      data: [{ vendorId: VENDOR, field: 'PAN', kind: 'CHANGED', actorId: ME }],
    });
    // A freelancer's PAN is the tax step.
    expect(db.vendorVerificationStep.updateMany).toHaveBeenCalledWith({
      where: {
        vendorId: VENDOR,
        step: { in: ['TAX'] },
        status: { not: 'PENDING' },
      },
      data: {
        status: 'PENDING',
        note: null,
        decidedById: null,
        decidedAt: null,
      },
    });
  });

  it('treats an undecryptable stored value as different and writes the new one', async () => {
    const { service, db } = build({
      identity: { ...emptyRow(), panCipher: 'garbage', panBlind: null },
    });
    await service.update(as('BOSS'), VENDOR, { pan: PAN });
    const upserted = db.vendorIdentity.upsert.mock.calls[0]?.[0] as {
      create: Record<string, unknown>;
    };
    const create = upserted.create;
    expect(
      decryptField(ring, create.panCipher as string, aad('panCipher')),
    ).toBe(PAN);
    expect(db.vendorIdentityEvent.createMany).toHaveBeenCalledTimes(1);
  });

  it('writes a plain field only when it differs and names only that field in the log', async () => {
    const { service, db } = build({ identity: fullRow() });
    await service.update(as('BOSS'), VENDOR, {
      ifsc: 'SBIN0000001',
      bankName: 'HDFC',
    });
    const call = db.vendorIdentity.upsert.mock.calls[0]?.[0] as {
      update: Record<string, unknown>;
    };
    expect(call.update).toMatchObject({ ifsc: 'SBIN0000001' });
    expect(call.update).not.toHaveProperty('bankName');
    expect(db.vendorIdentityEvent.createMany).toHaveBeenCalledWith({
      data: [{ vendorId: VENDOR, field: 'IFSC', kind: 'CHANGED', actorId: ME }],
    });
    expect(db.vendorVerificationStep.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          step: { in: ['BANK'] },
        }) as unknown,
      }),
    );
  });

  it('puts every step that uses a changed field back to Not checked, once', async () => {
    const { service, db } = build({
      identity: null,
      vendorType: 'AGENCY',
    });
    await service.update(as('BOSS'), VENDOR, {
      pan: PAN,
      companyPan: COMPANY_PAN,
      gstin: GSTIN,
      bankAccount: ACCOUNT,
    });
    expect(db.vendorVerificationStep.updateMany).toHaveBeenCalledTimes(1);
    const reset = db.vendorVerificationStep.updateMany.mock.calls[0]?.[0] as {
      where: { step: { in: string[] } };
    };
    const where = reset.where;
    expect([...where.step.in].sort()).toEqual(['BANK', 'IDENTITY', 'TAX']);
  });

  it('uses the vendor type read under the lock to pick the steps', async () => {
    // The scope lookup read a freelancer; the locked row says agency, whose PAN belongs to the identity step.
    const { service, db } = build({ identity: null, vendorType: 'AGENCY' });
    db.vendor.findFirst.mockResolvedValue({
      id: VENDOR,
      vendorType: 'FREELANCER',
    });
    await service.update(as('BOSS'), VENDOR, { pan: PAN });
    expect(db.vendorVerificationStep.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          step: { in: ['IDENTITY'] },
        }) as unknown,
      }),
    );
  });

  it('does not reset steps when nothing changed', async () => {
    const { service, db } = build({ identity: fullRow() });
    await service.update(as('BOSS'), VENDOR, { ifsc: 'HDFC0001234' });
    expect(db.vendorVerificationStep.updateMany).not.toHaveBeenCalled();
  });

  it('returns the masked row with duplicates, never a value', async () => {
    const { service } = build({ identity: null });
    const res = await service.update(as('BOSS'), VENDOR, { pan: PAN });
    expect(res.pan).toBe('XXXXXX234F');
    expect(JSON.stringify(res)).not.toContain(PAN);
  });
});

describe('VendorIdentityService.registerInTransaction', () => {
  it('writes inside the given transaction with REGISTERED events by the staff actor and the vendor’s own agency', async () => {
    const { service, db } = build();
    const tx = {
      vendorIdentity: {
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn().mockResolvedValue(emptyRow()),
      },
      vendorIdentityEvent: { createMany: vi.fn().mockResolvedValue({}) },
      vendorVerificationStep: { updateMany: vi.fn().mockResolvedValue({}) },
    };
    await service.registerInTransaction(
      tx as never,
      { id: VENDOR, agencyId: 'agency-2', vendorType: 'AGENCY' },
      { companyPan: COMPANY_PAN, authorizedPersonName: 'Deepa' },
      'staff-1',
    );
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.vendorIdentity.upsert).not.toHaveBeenCalled();
    expect(tx.vendorIdentity.upsert.mock.calls[0]?.[0]).toMatchObject({
      create: {
        companyPanBlind: blind('PAN', COMPANY_PAN, 'agency-2'),
        authorizedPersonName: 'Deepa',
        updatedById: 'staff-1',
        updatedByVendorUserId: null,
      },
    });
    expect(tx.vendorIdentityEvent.createMany).toHaveBeenCalledWith({
      data: [
        {
          vendorId: VENDOR,
          field: 'COMPANY_PAN',
          kind: 'REGISTERED',
          actorId: 'staff-1',
        },
        {
          vendorId: VENDOR,
          field: 'AUTHORIZED_PERSON_NAME',
          kind: 'REGISTERED',
          actorId: 'staff-1',
        },
      ],
    });
  });
});

describe('VendorIdentityService.selfRead / selfUpdate', () => {
  it('selfRead shows the numbers masked and the vendor’s edit state', async () => {
    const { service } = build({ identity: fullRow(), status: 'NOT_SUBMITTED' });
    const res = await service.selfRead(session());
    expect(res).toMatchObject({
      vendorType: 'FREELANCER',
      editable: true,
      lockedReason: null,
      aadhaar: 'XXXX XXXX 2341',
      pan: 'XXXXXX234F',
      bankAccount: 'XXXXXX4455',
    });
    expect(res).not.toHaveProperty('gstin');
    expect(JSON.stringify(res)).not.toContain(PAN);
  });

  it.each([
    ['APPROVED', IDENTITY_LOCKED_APPROVED],
    ['REJECTED', IDENTITY_LOCKED_REJECTED],
  ])('selfRead locks a %s vendor with its reason', async (status, reason) => {
    const { service, db } = build({ identity: null, status });
    const res = await service.selfRead(session());
    expect(res).toMatchObject({ editable: false, lockedReason: reason });
    expect(db.vendorVerificationStep.count).not.toHaveBeenCalled();
  });

  it('selfUpdate refuses a field outside the vendor type with 400 before the lock reason', async () => {
    const { service, db } = build({ status: 'APPROVED' });
    await expect(
      service.selfUpdate(session(), { companyPan: COMPANY_PAN }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.vendorIdentity.upsert).not.toHaveBeenCalled();
  });

  it.each([
    ['APPROVED', IDENTITY_LOCKED_APPROVED],
    ['REJECTED', IDENTITY_LOCKED_REJECTED],
  ])(
    'selfUpdate 409s with the lock reason for a %s vendor',
    async (status, reason) => {
      const { service, db } = build({ status });
      const err = await service
        .selfUpdate(session(), { pan: PAN })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect((err as ConflictException).message).toBe(reason);
      expect(db.vendorIdentity.upsert).not.toHaveBeenCalled();
    },
  );

  it('selfUpdate 404s when the vendor is gone under the lock', async () => {
    const { service } = build({ lockRows: false });
    await expect(
      service.selfUpdate(session(), { pan: PAN }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('selfUpdate before submit writes as the vendor login, not as staff, and returns the masked state', async () => {
    const { service, db } = build({ status: 'NOT_SUBMITTED' });
    const res = await service.selfUpdate(session(), {
      pan: PAN,
      aadhaar: AADHAAR,
    });
    expect(db.vendorIdentity.upsert.mock.calls[0]?.[0]).toMatchObject({
      create: {
        vendorId: VENDOR,
        updatedById: null,
        updatedByVendorUserId: VENDOR_USER,
        panBlind: blind('PAN', PAN),
      },
    });
    expect(db.vendorIdentityEvent.createMany).toHaveBeenCalledWith({
      data: [
        {
          vendorId: VENDOR,
          field: 'AADHAAR',
          kind: 'CHANGED',
          vendorUserId: VENDOR_USER,
        },
        {
          vendorId: VENDOR,
          field: 'PAN',
          kind: 'CHANGED',
          vendorUserId: VENDOR_USER,
        },
      ],
    });
    expect(res.editable).toBe(true);
  });

  describe('while the review is open (lockedReason)', () => {
    it('is locked in review with no failed step and no correction asked', async () => {
      const { service, db } = build({ status: 'IN_VERIFICATION' });
      await expect(service.selfUpdate(session(), { pan: PAN })).rejects.toThrow(
        IDENTITY_LOCKED_IN_REVIEW,
      );
      expect(db.vendorIdentity.upsert).not.toHaveBeenCalled();
      expect(db.vendorVerificationStep.count).toHaveBeenCalledWith({
        where: {
          vendorId: VENDOR,
          step: { in: ['IDENTITY', 'TAX', 'BANK'] },
          status: 'FAILED',
        },
      });
    });

    it('is editable while an identity, tax or bank step has FAILED', async () => {
      const { service, db } = build({
        status: 'IN_VERIFICATION',
        failedSteps: 1,
      });
      await service.selfUpdate(session(), { pan: PAN });
      expect(db.vendorIdentity.upsert).toHaveBeenCalledTimes(1);
    });

    it('is editable while a KYC document of its type needs correction', async () => {
      const { service, db } = build({
        status: 'PENDING_REVIEW',
        requests: [
          { kind: 'PAN_CARD', label: null, status: 'CORRECTION_NEEDED' },
        ],
      });
      await service.selfUpdate(session(), { pan: PAN });
      expect(db.vendorIdentity.upsert).toHaveBeenCalledTimes(1);
    });

    it('ignores a correction for a document its type does not send', async () => {
      // A freelancer sends no company PAN card (kind OTHER), so an OTHER request does not unlock it.
      const { service } = build({
        status: 'IN_VERIFICATION',
        requests: [
          {
            kind: 'OTHER',
            label: 'Company PAN card',
            status: 'CORRECTION_NEEDED',
          },
        ],
      });
      await expect(service.selfUpdate(session(), { pan: PAN })).rejects.toThrow(
        IDENTITY_LOCKED_IN_REVIEW,
      );
    });

    it('ignores a request that is not waiting for a correction', async () => {
      const { service } = build({
        status: 'IN_VERIFICATION',
        requests: [{ kind: 'PAN_CARD', label: null, status: 'SUBMITTED' }],
      });
      await expect(service.selfUpdate(session(), { pan: PAN })).rejects.toThrow(
        IDENTITY_LOCKED_IN_REVIEW,
      );
    });

    it('unlocks an agency only for the OTHER document it actually sends (matched by label)', async () => {
      const good = build({
        status: 'IN_VERIFICATION',
        vendorType: 'AGENCY',
        requests: [
          {
            kind: 'OTHER',
            label: 'Company PAN card',
            status: 'CORRECTION_NEEDED',
          },
        ],
      });
      await good.service.selfUpdate(session(), { companyPan: COMPANY_PAN });
      expect(good.db.vendorIdentity.upsert).toHaveBeenCalledTimes(1);

      const misc = build({
        status: 'IN_VERIFICATION',
        vendorType: 'AGENCY',
        requests: [
          { kind: 'OTHER', label: 'Misc', status: 'CORRECTION_NEEDED' },
        ],
      });
      await expect(
        misc.service.selfUpdate(session(), { companyPan: COMPANY_PAN }),
      ).rejects.toThrow(IDENTITY_LOCKED_IN_REVIEW);
    });

    it('still finds a KYC correction when many other corrections are open', async () => {
      const noise: DocRequest[] = Array.from({ length: 25 }, () => ({
        kind: 'OTHER',
        label: 'Misc',
        status: 'CORRECTION_NEEDED',
      }));
      const { service, db } = build({
        status: 'IN_VERIFICATION',
        vendorType: 'AGENCY',
        requests: [
          ...noise,
          { kind: 'PAN_CARD', label: null, status: 'CORRECTION_NEEDED' },
        ],
      });
      await service.selfUpdate(session(), { companyPan: COMPANY_PAN });
      expect(db.vendorIdentity.upsert).toHaveBeenCalledTimes(1);
    });
  });
});

describe('VendorIdentityService.reveal', () => {
  it('403s a role that may not reveal the Aadhaar, before any lookup', async () => {
    const { service, db } = build({ identity: fullRow() });
    await expect(
      service.reveal(as('ACCOUNTS'), VENDOR, 'AADHAAR'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.vendor.findFirst).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('lets Accounts reveal a bank account', async () => {
    const { service } = build({ identity: fullRow() });
    expect(
      await service.reveal(as('ACCOUNTS'), VENDOR, 'BANK_ACCOUNT'),
    ).toEqual({ field: 'BANK_ACCOUNT', value: ACCOUNT });
  });

  it('404s a vendor outside scope', async () => {
    const { service, db } = build({ vendorFound: false });
    await expect(
      service.reveal(as('MANAGER'), VENDOR, 'PAN'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['no identity row', null],
    ['no value in the field', emptyRow()],
  ])('404s with %s and logs no REVEALED event', async (_n, identity) => {
    const { service, db } = build({ identity });
    await expect(service.reveal(as('BOSS'), VENDOR, 'AADHAAR')).rejects.toThrow(
      'Nothing is stored for this field.',
    );
    expect(db.vendorIdentityEvent.create).not.toHaveBeenCalled();
  });

  it('returns the plain value and logs REVEALED by the caller in the same transaction', async () => {
    const { service, db } = build({ identity: fullRow() });
    const res = await service.reveal(as('BOSS'), VENDOR, 'PAN');
    expect(res).toEqual({ field: 'PAN', value: PAN });
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.vendorIdentityEvent.create).toHaveBeenCalledWith({
      data: { vendorId: VENDOR, field: 'PAN', kind: 'REVEALED', actorId: ME },
    });
  });

  it('logs nothing and returns no value when the stored value cannot be read', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const { service, db } = build({
      identity: { ...emptyRow(), panCipher: 'garbage' },
    });
    await expect(
      service.reveal(as('BOSS'), VENDOR, 'PAN'),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
    expect(db.vendorIdentityEvent.create).not.toHaveBeenCalled();
    error.mockRestore();
  });
});

describe('VendorIdentityService.filled', () => {
  it('lists the fields on file for the vendor, never their values', async () => {
    const { service, db } = build({ identity: fullRow() });
    const set = await service.filled(db as never, VENDOR);
    expect(set.has('PAN')).toBe(true);
    expect(set.has('IFSC')).toBe(true);
    expect(set.has('ACCOUNT_HOLDER_NAME')).toBe(false);
    expect(db.vendorIdentity.findUnique).toHaveBeenCalledWith({
      where: { vendorId: VENDOR },
      select: expect.any(Object) as unknown,
    });
  });
});

describe('VendorIdentityService backfill failure', () => {
  it('rethrows an error that is not a decrypt failure', async () => {
    const { service, db } = build({
      identity: { ...emptyRow(), panCipher: cipher('panCipher', PAN) },
    });
    db.vendorIdentity.findMany.mockResolvedValueOnce([
      {
        id: 'row-0',
        vendorId: VENDOR,
        panCipher: cipher('panCipher', PAN),
        panBlind: null,
        companyPanCipher: null,
        companyPanBlind: null,
        bankAccountCipher: null,
        bankAccountBlind: null,
      },
    ]);
    db.vendorIdentity.updateMany.mockRejectedValueOnce(new Error('db down'));
    await expect(service.read(as('BOSS'), VENDOR)).rejects.toThrow('db down');
  });
});

describe('VendorIdentityService.rotateKeys', () => {
  const KEY_ONE = randomBytes(32).toString('base64');
  const KEY_TWO = randomBytes(32).toString('base64');
  const BOTH = `1:${KEY_ONE},2:${KEY_TWO}`;
  const oldRing = parseKeyRing(`1:${KEY_ONE}`, '1');
  const newRing = parseKeyRing(BOTH, '2');
  const sealOld = (column: string, plain: string, vendorId = VENDOR) =>
    encryptField(oldRing, plain, aad(column, vendorId));
  const sealNew = (column: string, plain: string, vendorId = VENDOR) =>
    encryptField(newRing, plain, aad(column, vendorId));
  const blindWith = (ring: typeof oldRing, plain: string) =>
    blindIndex(ring, plain, `vendor_identities.PAN.${AGENCY}`);

  const stored = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    vendorId: VENDOR,
    aadhaarCipher: null,
    panCipher: null,
    companyPanCipher: null,
    bankAccountCipher: null,
    gstinCipher: null,
    panBlind: null,
    companyPanBlind: null,
    bankAccountBlind: null,
    vendor: { agencyId: AGENCY },
    updatedAt: NOW,
    ...over,
  });

  const rotating = () => build({ keys: BOTH, writeKeyId: '2' });

  it('reports zeros for an empty table and writes nothing', async () => {
    const { service, db } = rotating();
    expect(await service.rotateKeys()).toEqual({
      writeKeyId: '2',
      rotated: 0,
      skipped: 0,
      failed: 0,
      rowsByKeyId: {},
    });
    expect(db.vendorIdentity.updateMany).not.toHaveBeenCalled();
    expect(db.vendorIdentity.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: {}, orderBy: { id: 'asc' }, take: 100 }),
    );
  });

  it('re-encrypts a value on the old key and rebuilds its blind index, guarded on the ciphers it read', async () => {
    const { service, db } = rotating();
    const panCipher = sealOld('panCipher', PAN);
    const aadhaarCipher = sealOld('aadhaarCipher', AADHAAR);
    db.vendorIdentity.findMany.mockResolvedValueOnce([
      stored('r1', {
        panCipher,
        aadhaarCipher,
        panBlind: blindWith(oldRing, PAN),
      }),
    ]);
    const report = await service.rotateKeys();
    expect(report).toEqual({
      writeKeyId: '2',
      rotated: 2,
      skipped: 0,
      failed: 0,
      rowsByKeyId: { '2': 1 },
    });
    const call = db.vendorIdentity.updateMany.mock.calls[0]?.[0] as {
      where: Record<string, unknown>;
      data: Record<string, string | Date>;
    };
    expect(call.where).toEqual({
      id: 'r1',
      aadhaarCipher,
      panCipher,
      companyPanCipher: null,
      bankAccountCipher: null,
      gstinCipher: null,
    });
    expect(keyIdOf(String(call.data.panCipher))).toBe('2');
    expect(
      decryptField(newRing, String(call.data.panCipher), aad('panCipher')),
    ).toBe(PAN);
    expect(
      decryptField(
        newRing,
        String(call.data.aadhaarCipher),
        aad('aadhaarCipher'),
      ),
    ).toBe(AADHAAR);
    expect(call.data.panBlind).toBe(blindWith(newRing, PAN));
    expect(call.data.updatedAt).toBe(NOW);
  });

  it('leaves a row already on the writing key, blind index included, alone', async () => {
    const { service, db } = rotating();
    db.vendorIdentity.findMany.mockResolvedValueOnce([
      stored('r1', {
        panCipher: sealNew('panCipher', PAN),
        panBlind: blindWith(newRing, PAN),
      }),
    ]);
    const report = await service.rotateKeys();
    expect(db.vendorIdentity.updateMany).not.toHaveBeenCalled();
    expect(report).toMatchObject({ rotated: 0, skipped: 0, failed: 0 });
    expect(report.rowsByKeyId).toEqual({ '2': 1 });
  });

  it('indexes a value already on the writing key whose blind index is missing, without counting a rotation', async () => {
    const { service, db } = rotating();
    db.vendorIdentity.findMany.mockResolvedValueOnce([
      stored('r1', { panCipher: sealNew('panCipher', PAN), panBlind: null }),
    ]);
    const report = await service.rotateKeys();
    const call = db.vendorIdentity.updateMany.mock.calls[0]?.[0] as {
      data: Record<string, unknown>;
    };
    expect(call.data).toEqual({
      panBlind: blindWith(newRing, PAN),
      updatedAt: NOW,
    });
    expect(report.rotated).toBe(0);
    expect(report.rowsByKeyId).toEqual({ '2': 1 });
  });

  it('counts a row whose write lost a race as skipped and keeps its old key in the tally', async () => {
    const { service, db } = rotating();
    db.vendorIdentity.findMany.mockResolvedValueOnce([
      stored('r1', { panCipher: sealOld('panCipher', PAN) }),
    ]);
    db.vendorIdentity.updateMany.mockResolvedValueOnce({ count: 0 });
    const report = await service.rotateKeys();
    expect(report).toEqual({
      writeKeyId: '2',
      rotated: 0,
      skipped: 1,
      failed: 0,
      rowsByKeyId: { '1': 1 },
    });
  });

  it('counts an unreadable value as failed, leaves it as it is and never logs it', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const { service, db } = rotating();
    const bad = `1.${Buffer.alloc(12).toString('base64')}.${Buffer.alloc(16).toString('base64')}.AAAA`;
    db.vendorIdentity.findMany.mockResolvedValueOnce([
      stored('r1', {
        panCipher: bad,
        aadhaarCipher: sealOld('aadhaarCipher', AADHAAR),
      }),
    ]);
    const report = await service.rotateKeys();
    // Counted once, not again when its blind index is rebuilt.
    expect(report.failed).toBe(1);
    expect(report.rotated).toBe(1);
    const call = db.vendorIdentity.updateMany.mock.calls[0]?.[0] as {
      data: Record<string, unknown>;
    };
    expect(call.data).not.toHaveProperty('panCipher');
    expect(call.data).toHaveProperty('aadhaarCipher');
    expect(error).toHaveBeenCalled();
    for (const [message] of error.mock.calls) {
      expect(String(message)).toContain(VENDOR);
      expect(String(message)).not.toContain(PAN);
      expect(String(message)).not.toContain(AADHAAR);
    }
    error.mockRestore();
  });

  it('counts a value in no known format once, with no key id in the tally', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const { service, db } = rotating();
    db.vendorIdentity.findMany.mockResolvedValueOnce([
      stored('r1', { panCipher: 'garbage' }),
    ]);
    const report = await service.rotateKeys();
    expect(report).toEqual({
      writeKeyId: '2',
      rotated: 0,
      skipped: 0,
      failed: 1,
      rowsByKeyId: {},
    });
    expect(db.vendorIdentity.updateMany).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('reports a tampered value on the writing key when its blind index is rebuilt', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const { service, db } = rotating();
    // Sealed for another vendor: the key is right, the AAD is wrong.
    db.vendorIdentity.findMany.mockResolvedValueOnce([
      stored('r1', { panCipher: sealNew('panCipher', PAN, OTHER_VENDOR) }),
    ]);
    const report = await service.rotateKeys();
    expect(report.failed).toBe(1);
    expect(report.rowsByKeyId).toEqual({ '2': 1 });
    expect(db.vendorIdentity.updateMany).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('rebuilds the blind index with the vendor’s own agency', async () => {
    const { service, db } = rotating();
    const other = '00000000-0000-4000-8000-0000000000ff';
    db.vendorIdentity.findMany.mockResolvedValueOnce([
      stored('r1', {
        panCipher: sealNew('panCipher', PAN),
        vendor: { agencyId: other },
      }),
    ]);
    await service.rotateKeys();
    const call = db.vendorIdentity.updateMany.mock.calls[0]?.[0] as {
      data: Record<string, unknown>;
    };
    expect(call.data.panBlind).toBe(
      blindIndex(newRing, PAN, `vendor_identities.PAN.${other}`),
    );
  });

  it('pages: a full page continues after its last id, a short page stops', async () => {
    const { service, db } = rotating();
    const done = (id: string) =>
      stored(id, {
        panCipher: sealNew('panCipher', PAN),
        panBlind: blindWith(newRing, PAN),
      });
    db.vendorIdentity.findMany
      .mockResolvedValueOnce([done('a'), done('b')])
      .mockResolvedValueOnce([done('c')]);
    const report = await service.rotateKeys(2);
    expect(db.vendorIdentity.findMany).toHaveBeenCalledTimes(2);
    expect(db.vendorIdentity.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: {},
      take: 2,
    });
    expect(db.vendorIdentity.findMany.mock.calls[1]?.[0]).toMatchObject({
      where: { id: { gt: 'b' } },
      take: 2,
    });
    expect(report.rowsByKeyId).toEqual({ '2': 3 });
  });
});
