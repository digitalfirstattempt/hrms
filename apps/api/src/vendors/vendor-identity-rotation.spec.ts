import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  blindIndex,
  encryptField,
  parseKeyRing,
} from '../employees/identity/identity-crypto.js';
import { VendorIdentityService } from './vendor-identity.service.js';

// T-1673: a blind index is `keyId.hex`, so rotation must read its key id with
// `blindIndexKeyIdOf`, not the four-part `keyIdOf` of a cipher value.

const KEY_OLD = randomBytes(32).toString('base64');
const KEY_NEW = randomBytes(32).toString('base64');
const KEYS = `1:${KEY_OLD},2:${KEY_NEW}`;
const AGENCY = '00000000-0000-4000-8000-000000000001';
const VENDOR = '00000000-0000-4000-8000-0000000000a1';
const PAN = 'ABCDE1234F';
const ACCOUNT = '123456789012';

const ringOld = parseKeyRing(KEYS, '1');
const ringNew = parseKeyRing(KEYS, '2');
const cipher = (ring: typeof ringNew, column: string, plain: string) =>
  encryptField(ring, plain, `vendor_identities.${column}.${VENDOR}`);
const blind = (ring: typeof ringNew, kind: string, plain: string) =>
  blindIndex(ring, plain, `vendor_identities.${kind}.${AGENCY}`);

const row = (ring: typeof ringNew) => ({
  id: 'r1',
  vendorId: VENDOR,
  aadhaarCipher: null,
  panCipher: cipher(ring, 'panCipher', PAN),
  companyPanCipher: cipher(ring, 'companyPanCipher', PAN),
  bankAccountCipher: cipher(ring, 'bankAccountCipher', ACCOUNT),
  gstinCipher: null,
  panBlind: blind(ring, 'PAN', PAN),
  companyPanBlind: blind(ring, 'PAN', PAN),
  bankAccountBlind: blind(ring, 'BANK_ACCOUNT', ACCOUNT),
  vendor: { agencyId: AGENCY },
  updatedAt: new Date('2026-10-29T10:00:00Z'),
});

function setup(rows: unknown[]) {
  const vendorIdentity = {
    findMany: vi.fn().mockResolvedValue(rows),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  };
  const values: Record<string, string> = {
    FIELD_ENCRYPTION_KEYS: KEYS,
    FIELD_ENCRYPTION_KEY_ID: '2',
  };
  const config = {
    getOrThrow: (k: string) => values[k],
  } as unknown as ConfigService;
  const service = new VendorIdentityService(
    { vendorIdentity } as unknown as PrismaService,
    config,
  );
  return { service, vendorIdentity };
}

describe('VendorIdentityService.rotateKeys blind indexes', () => {
  it('leaves a row whose values and blind indexes are on the writing key', async () => {
    const { service, vendorIdentity } = setup([row(ringNew)]);
    const report = await service.rotateKeys();
    expect(vendorIdentity.updateMany).not.toHaveBeenCalled();
    expect(report).toMatchObject({
      writeKeyId: '2',
      rotated: 0,
      skipped: 0,
      failed: 0,
      rowsByKeyId: { '2': 1 },
    });
  });

  it('rewrites the values and blind indexes of a row on an older key', async () => {
    const { service, vendorIdentity } = setup([row(ringOld)]);
    const report = await service.rotateKeys();
    expect(vendorIdentity.updateMany).toHaveBeenCalledTimes(1);
    const { data } = vendorIdentity.updateMany.mock.calls[0]?.[0] as {
      data: Record<string, string>;
    };
    expect(data.panCipher).toMatch(/^2\./);
    expect(data.panBlind).toBe(blind(ringNew, 'PAN', PAN));
    expect(data.companyPanBlind).toBe(blind(ringNew, 'PAN', PAN));
    expect(data.bankAccountBlind).toBe(blind(ringNew, 'BANK_ACCOUNT', ACCOUNT));
    expect(report).toMatchObject({ rotated: 3, rowsByKeyId: { '2': 1 } });
  });

  it('rewrites only an old blind index when the values are already on the writing key', async () => {
    const stale = { ...row(ringNew), panBlind: blind(ringOld, 'PAN', PAN) };
    const { service, vendorIdentity } = setup([stale]);
    const report = await service.rotateKeys();
    const { data } = vendorIdentity.updateMany.mock.calls[0]?.[0] as {
      data: Record<string, unknown>;
    };
    expect(Object.keys(data).sort()).toEqual(['panBlind', 'updatedAt']);
    expect(data.panBlind).toBe(blind(ringNew, 'PAN', PAN));
    expect(report.rotated).toBe(0);
  });
});

describe('VendorIdentityService.rotateKeys report', () => {
  const withId = (id: string, ring: typeof ringNew) => ({ ...row(ring), id });

  it('continues after a full page from its last id and stops on a short page', async () => {
    const { service, vendorIdentity } = setup([]);
    vendorIdentity.findMany
      .mockResolvedValueOnce([withId('r1', ringNew), withId('r2', ringNew)])
      .mockResolvedValueOnce([withId('r3', ringNew)]);
    const report = await service.rotateKeys(2);
    expect(vendorIdentity.findMany).toHaveBeenCalledTimes(2);
    expect(vendorIdentity.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: {},
      orderBy: { id: 'asc' },
      take: 2,
    });
    expect(vendorIdentity.findMany.mock.calls[1]?.[0]).toMatchObject({
      where: { id: { gt: 'r2' } },
      take: 2,
    });
    expect(report.rowsByKeyId).toEqual({ '2': 3 });
  });

  it('stops after one query when the first page is empty', async () => {
    const { service, vendorIdentity } = setup([]);
    const report = await service.rotateKeys(2);
    expect(vendorIdentity.findMany).toHaveBeenCalledTimes(1);
    expect(report).toMatchObject({ rotated: 0, skipped: 0, failed: 0 });
  });

  it('guards the rewrite on the ciphers it read, so a concurrent edit is not overwritten', async () => {
    const old = row(ringOld);
    const { service, vendorIdentity } = setup([old]);
    await service.rotateKeys();
    expect(vendorIdentity.updateMany.mock.calls[0]?.[0]).toMatchObject({
      where: {
        id: 'r1',
        aadhaarCipher: null,
        panCipher: old.panCipher,
        companyPanCipher: old.companyPanCipher,
        bankAccountCipher: old.bankAccountCipher,
        gstinCipher: null,
      },
    });
  });

  it('counts a lost optimistic update as skipped and keeps the old key id of the row', async () => {
    const { service, vendorIdentity } = setup([row(ringOld)]);
    vendorIdentity.updateMany.mockResolvedValue({ count: 0 });
    const report = await service.rotateKeys();
    expect(report).toMatchObject({
      rotated: 0,
      skipped: 1,
      failed: 0,
      rowsByKeyId: { '1': 1 },
    });
  });

  it('counts an undecryptable value as failed, leaves it on its key and logs the field and vendor, not the value', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const bad = {
      ...row(ringOld),
      panCipher: encryptField(
        ringOld,
        PAN,
        'vendor_identities.panCipher.other',
      ),
    };
    const { service, vendorIdentity } = setup([bad]);
    const report = await service.rotateKeys();
    expect(report.failed).toBe(1);
    const written = vendorIdentity.updateMany.mock.calls[0]?.[0] as {
      data: Record<string, unknown>;
    };
    const data = written.data;
    expect(data).not.toHaveProperty('panCipher');
    expect(data).toHaveProperty('bankAccountCipher');
    expect(report.rowsByKeyId['1']).toBe(1);
    const logged = error.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain('PAN');
    expect(logged).toContain(VENDOR);
    expect(logged).not.toContain(PAN);
    error.mockRestore();
  });

  it('reports a value on the writing key that cannot be read when it rebuilds its blind index', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    // Stored on the writing key, but sealed for another vendor, with an out-of-date blind index.
    const stuck = {
      ...row(ringNew),
      panCipher: encryptField(
        ringNew,
        PAN,
        'vendor_identities.panCipher.other',
      ),
      panBlind: blind(ringOld, 'PAN', PAN),
    };
    const { service } = setup([stuck]);
    const report = await service.rotateKeys();
    expect(report.failed).toBe(1);
    const logged = error.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain(VENDOR);
    expect(logged).not.toContain(PAN);
    error.mockRestore();
  });

  it('counts one failed value once even when both its cipher and its blind index cannot be rebuilt', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const bad = {
      ...row(ringOld),
      panCipher: encryptField(
        ringOld,
        PAN,
        'vendor_identities.panCipher.other',
      ),
    };
    const { service } = setup([bad]);
    const report = await service.rotateKeys();
    expect(report.failed).toBe(1);
    error.mockRestore();
  });
});
