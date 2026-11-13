import { randomBytes } from 'node:crypto';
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
    expect(data.bankAccountBlind).toBe(
      blind(ringNew, 'BANK_ACCOUNT', ACCOUNT),
    );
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
