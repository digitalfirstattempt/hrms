import { randomBytes } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  blindIndex,
  encryptField,
  parseKeyRing,
} from '../employees/identity/identity-crypto.js';
import {
  filledFields,
  VendorIdentityService,
} from './vendor-identity.service.js';

const KEY_A = randomBytes(32).toString('base64');
const KEY_B = randomBytes(32).toString('base64');
const AGENCY = '00000000-0000-4000-8000-000000000001';
const VENDOR = '00000000-0000-4000-8000-0000000000a1';
const OTHER = '00000000-0000-4000-8000-0000000000a2';
const owner = { agencyId: AGENCY, id: VENDOR, role: 'BOSS' as const };
const accounts = { agencyId: AGENCY, id: OTHER, role: 'ACCOUNTS' as const };
const tl = { agencyId: AGENCY, id: OTHER, role: 'TL' as const };

const ringA = parseKeyRing(`1:${KEY_A}`, '1');
const cipher = (
  column: string,
  plain: string,
  vendorId = VENDOR,
  ring = ringA,
) => encryptField(ring, plain, `vendor_identities.${column}.${vendorId}`);

type Row = Record<string, unknown>;
const emptyRow = (over: Row = {}): Row => ({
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
  updatedAt: new Date('2026-10-29T10:00:00Z'),
  ...over,
});

function setup(
  stored: Row | null = null,
  opts: { keys?: string; writeKey?: string } = {},
) {
  const identity = {
    findUnique: vi.fn().mockResolvedValue(stored),
    findFirst: vi.fn().mockResolvedValue(null),
    findMany: vi.fn().mockResolvedValue([]),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    upsert: vi
      .fn()
      .mockImplementation(({ create }: { create: Row }) =>
        Promise.resolve(emptyRow({ ...stored, ...create })),
      ),
  };
  const events = {
    create: vi.fn().mockResolvedValue({}),
    createMany: vi.fn().mockResolvedValue({ count: 0 }),
  };
  const steps = { updateMany: vi.fn().mockResolvedValue({ count: 0 }) };
  const queryRaw = vi
    .fn()
    .mockResolvedValue([{ verificationStatus: 'PENDING' }]);
  const vendor = {
    findFirst: vi.fn().mockResolvedValue({ id: VENDOR, vendorType: 'AGENCY' }),
  };
  const tx = {
    $queryRaw: queryRaw,
    vendorIdentity: identity,
    vendorIdentityEvent: events,
    vendorVerificationStep: steps,
  };
  const prisma = {
    vendor,
    vendorIdentity: identity,
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const values: Record<string, string> = {
    FIELD_ENCRYPTION_KEYS: opts.keys ?? `1:${KEY_A}`,
    FIELD_ENCRYPTION_KEY_ID: opts.writeKey ?? '1',
  };
  const config = {
    getOrThrow: (k: string) => values[k],
  } as unknown as ConfigService;
  const service = new VendorIdentityService(
    prisma as unknown as PrismaService,
    config,
  );
  return { service, identity, events, steps, queryRaw, vendor };
}

describe('filledFields', () => {
  it('is empty without a row', () => {
    expect(filledFields(null).size).toBe(0);
  });

  it('lists secret and plain fields that hold something', () => {
    const filled = filledFields(
      emptyRow({ panCipher: 'x', bankName: 'HDFC' }) as never,
    );
    expect([...filled].sort()).toEqual(['BANK_NAME', 'PAN']);
  });
});

describe('VendorIdentityService', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  describe('read', () => {
    it('is a 404 outside scope', async () => {
      const { service, vendor } = setup();
      vendor.findFirst.mockResolvedValue(null);
      await expect(service.read(tl, VENDOR)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('answers nulls when nothing is stored', async () => {
      const { service } = setup(null);
      const out = await service.read(owner, VENDOR);
      expect(out).toMatchObject({
        aadhaar: null,
        pan: null,
        gstin: null,
        duplicates: [],
        updatedAt: null,
      });
    });

    it('masks every secret to its last four characters', async () => {
      const { service } = setup(
        emptyRow({
          aadhaarCipher: cipher('aadhaarCipher', '123412341234'),
          panCipher: cipher('panCipher', 'ABCDE1234F'),
          companyPanCipher: cipher('companyPanCipher', 'AAACD1234E'),
          bankAccountCipher: cipher('bankAccountCipher', '9876543210'),
          gstinCipher: cipher('gstinCipher', '29ABCDE1234F1Z5'),
          panBlind: 'b',
          companyPanBlind: 'b',
          bankAccountBlind: 'b',
          ifsc: 'HDFC0001234',
        }),
      );
      const out = await service.read(owner, VENDOR);
      expect(out.aadhaar).toBe('XXXX XXXX 1234');
      expect(out.pan).toBe('XXXXXX234F');
      expect(out.companyPan).toBe('XXXXXX234E');
      expect(out.bankAccount).toBe('XXXXXX3210');
      expect(out.gstin).toBe('XXXXXXXXXXXF1Z5');
      expect(out.ifsc).toBe('HDFC0001234');
    });

    it('reports which fields another vendor also holds', async () => {
      const { service, identity } = setup(
        emptyRow({
          panCipher: cipher('panCipher', 'ABCDE1234F'),
          panBlind: 'b',
          bankAccountCipher: cipher('bankAccountCipher', '9876543210'),
          bankAccountBlind: 'b',
        }),
      );
      identity.findFirst
        .mockResolvedValueOnce({ id: 'dup' })
        .mockResolvedValueOnce(null);
      const out = await service.read(owner, VENDOR);
      expect(out.duplicates).toEqual(['PAN']);
    });

    it('fills a missing blind index for old rows, paging through them', async () => {
      const old = emptyRow({
        id: 'r1',
        vendorId: OTHER,
        panCipher: cipher('panCipher', 'ABCDE1234F', OTHER),
        bankAccountCipher: cipher('bankAccountCipher', '12345', OTHER),
        companyPanCipher: 'garbage',
        companyPanBlind: null,
        bankAccountBlind: 'already',
      });
      const rows = Array.from({ length: 100 }, (_, i) => ({
        ...old,
        id: `r${i}`,
      }));
      const { service, identity } = setup(
        emptyRow({
          panCipher: cipher('panCipher', 'ABCDE1234F'),
          panBlind: 'b',
        }),
      );
      identity.findMany
        .mockResolvedValueOnce(rows)
        .mockResolvedValueOnce([{ ...old, id: 'z' }]);
      await service.read(owner, VENDOR);
      expect(identity.findMany).toHaveBeenCalledTimes(2);
      const second = identity.findMany.mock.calls[1]?.[0] as {
        where: { id: { gt: string } };
      };
      expect(second.where.id).toEqual({ gt: 'r99' });
      // PAN indexed (101 rows); the garbage company PAN is logged, not thrown
      expect(identity.updateMany).toHaveBeenCalledTimes(101);
      expect(Logger.prototype.error).toHaveBeenCalled();
    });

    it('answers 500 with a fixed sentence for an unreadable value', async () => {
      const { service } = setup(
        emptyRow({ panCipher: 'garbage', panBlind: 'b' }),
      );
      await expect(service.read(owner, VENDOR)).rejects.toBeInstanceOf(
        InternalServerErrorException,
      );
    });
  });

  describe('update', () => {
    it('is a 404 outside scope', async () => {
      const { service, vendor } = setup();
      vendor.findFirst.mockResolvedValue(null);
      await expect(
        service.update(tl, VENDOR, { pan: 'ABCDE1234F' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('is a 404 when the vendor was archived under the lock', async () => {
      const { service, queryRaw } = setup();
      queryRaw.mockResolvedValue([]);
      await expect(
        service.update(owner, VENDOR, { pan: 'ABCDE1234F' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it.each(['APPROVED', 'REJECTED'])(
      'refuses changes once the review is %s',
      async (status) => {
        const { service, queryRaw } = setup();
        queryRaw.mockResolvedValue([{ verificationStatus: status }]);
        await expect(
          service.update(owner, VENDOR, { pan: 'ABCDE1234F' }),
        ).rejects.toBeInstanceOf(ConflictException);
      },
    );

    it('encrypts a new value with its blind index, logs it and resets the steps that use it', async () => {
      const { service, identity, events, steps } = setup(null);
      steps.updateMany.mockResolvedValue({ count: 1 });
      await service.update(owner, VENDOR, {
        companyPan: 'AAACD1234E',
        bankName: 'HDFC',
      });
      const arg = identity.upsert.mock.calls[0]?.[0] as {
        create: Record<string, string>;
      };
      expect(arg.create.companyPanCipher).toMatch(/^1\./);
      expect(arg.create.companyPanCipher).not.toContain('AAACD1234E');
      expect(arg.create.companyPanBlind).toBe(
        blindIndex(ringA, 'AAACD1234E', `vendor_identities.PAN.${AGENCY}`),
      );
      expect(arg.create.bankName).toBe('HDFC');
      const logged = events.createMany.mock.calls[0]?.[0] as {
        data: { field: string; kind: string }[];
      };
      expect(logged.data.map((d) => d.field).sort()).toEqual([
        'BANK_NAME',
        'COMPANY_PAN',
      ]);
      expect(steps.updateMany).toHaveBeenCalled();
    });

    it('puts only the tax step of an agency back when its GSTIN changes', async () => {
      const { service, steps } = setup(null);
      await service.update(owner, VENDOR, { gstin: '29ABCDE1234F1Z5' });
      const arg = steps.updateMany.mock.calls[0]?.[0] as {
        where: { step: { in: string[] } };
      };
      expect(arg.where.step.in).toEqual(['TAX']);
    });

    it('writes nothing when every value equals what is stored', async () => {
      const { service, identity, events } = setup(
        emptyRow({
          panCipher: cipher('panCipher', 'ABCDE1234F'),
          panBlind: 'b',
          bankName: 'HDFC',
        }),
      );
      await service.update(owner, VENDOR, {
        pan: 'ABCDE1234F',
        bankName: 'HDFC',
        aadhaar: null,
      });
      expect(identity.upsert).not.toHaveBeenCalled();
      expect(events.createMany).not.toHaveBeenCalled();
    });

    it('clears a stored secret and its blind index', async () => {
      const { service, identity } = setup(
        emptyRow({
          panCipher: cipher('panCipher', 'ABCDE1234F'),
          panBlind: 'b',
        }),
      );
      await service.update(owner, VENDOR, { pan: null });
      const arg = identity.upsert.mock.calls[0]?.[0] as {
        update: Record<string, null>;
      };
      expect(arg.update.panCipher).toBeNull();
      expect(arg.update.panBlind).toBeNull();
    });

    it('treats a stored value that no longer decrypts as different', async () => {
      const { service, identity } = setup(
        emptyRow({ panCipher: 'garbage', panBlind: 'b' }),
      );
      // the response masks the new value, so only the compare is exercised on the old one
      await service.update(owner, VENDOR, { pan: 'ABCDE1234F' });
      expect(identity.upsert).toHaveBeenCalled();
    });
  });

  describe('reveal', () => {
    it('refuses Aadhaar to a role that cannot write verification', async () => {
      const { service, vendor } = setup();
      await expect(
        service.reveal(accounts, VENDOR, 'AADHAAR'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(vendor.findFirst).not.toHaveBeenCalled();
    });

    it('is a 404 outside scope', async () => {
      const { service, vendor } = setup();
      vendor.findFirst.mockResolvedValue(null);
      await expect(service.reveal(owner, VENDOR, 'PAN')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('is a 404 when nothing is stored', async () => {
      const { service } = setup(null);
      await expect(service.reveal(owner, VENDOR, 'PAN')).rejects.toThrow(
        /Nothing is stored/,
      );
    });

    it('returns the plain value and logs the reveal', async () => {
      const { service, events } = setup(
        emptyRow({ panCipher: cipher('panCipher', 'ABCDE1234F') }),
      );
      const out = await service.reveal(accounts, VENDOR, 'PAN');
      expect(out).toEqual({ field: 'PAN', value: 'ABCDE1234F' });
      expect(events.create).toHaveBeenCalledWith({
        data: {
          vendorId: VENDOR,
          field: 'PAN',
          kind: 'REVEALED',
          actorId: accounts.id,
        },
      });
    });

    it('answers 500 for a value that cannot be read, without logging a reveal', async () => {
      const { service, events } = setup(emptyRow({ panCipher: 'garbage' }));
      await expect(service.reveal(owner, VENDOR, 'PAN')).rejects.toBeInstanceOf(
        InternalServerErrorException,
      );
      expect(events.create).not.toHaveBeenCalled();
    });
  });

  describe('filled', () => {
    it('reads the fields on file', async () => {
      const { service } = setup(emptyRow({ ifsc: 'HDFC0001234' }));
      const out = await service.filled(
        {
          vendorIdentity: {
            findUnique: vi.fn().mockResolvedValue(emptyRow({ ifsc: 'X' })),
          },
        } as never,
        VENDOR,
      );
      expect([...out]).toEqual(['IFSC']);
      expect(service).toBeDefined();
    });
  });

  describe('rotateKeys', () => {
    const KEYS = `1:${KEY_A},2:${KEY_B}`;
    const ringBoth = parseKeyRing(KEYS, '2');
    const rotRow = (over: Row = {}): Row => ({
      id: 'r1',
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
      updatedAt: new Date('2026-10-29T10:00:00Z'),
      ...over,
    });

    it('re-encrypts values on an older key and indexes them on the new one', async () => {
      const { service, identity } = setup(null, {
        keys: KEYS,
        writeKey: '2',
      });
      identity.findMany.mockResolvedValue([
        rotRow({
          panCipher: cipher('panCipher', 'ABCDE1234F'),
          panBlind: blindIndex(
            ringA,
            'ABCDE1234F',
            `vendor_identities.PAN.${AGENCY}`,
          ),
        }),
      ]);
      const report = await service.rotateKeys();
      expect(report).toMatchObject({
        writeKeyId: '2',
        rotated: 1,
        skipped: 0,
        failed: 0,
        rowsByKeyId: { '2': 1 },
      });
      const arg = identity.updateMany.mock.calls[0]?.[0] as {
        data: { panCipher: string; panBlind: string };
      };
      expect(arg.data.panCipher).toMatch(/^2\./);
      expect(arg.data.panBlind).toBe(
        blindIndex(ringBoth, 'ABCDE1234F', `vendor_identities.PAN.${AGENCY}`),
      );
    });

    it('leaves a value already on the writing key and counts the row', async () => {
      const { service, identity } = setup(null, { keys: KEYS, writeKey: '2' });
      const onNew = encryptField(
        ringBoth,
        'ABCDE1234F',
        `vendor_identities.panCipher.${VENDOR}`,
      );
      identity.findMany.mockResolvedValue([
        rotRow({
          panCipher: onNew,
          panBlind: blindIndex(
            ringBoth,
            'ABCDE1234F',
            `vendor_identities.PAN.${AGENCY}`,
          ),
        }),
      ]);
      const report = await service.rotateKeys();
      expect(report.rotated).toBe(0);
      expect(report.failed).toBe(0);
      for (const call of identity.updateMany.mock.calls) {
        const data = (call[0] as { data: Record<string, unknown> }).data;
        expect(data).not.toHaveProperty('panCipher');
      }
      expect(report.rowsByKeyId).toEqual({ '2': 1 });
    });

    it('counts a value it cannot decrypt as failed and keeps its key', async () => {
      const { service, identity } = setup(null, { keys: KEYS, writeKey: '2' });
      identity.findMany.mockResolvedValue([
        rotRow({ panCipher: '1.aa.bb.cc', gstinCipher: 'plain' }),
      ]);
      const report = await service.rotateKeys();
      expect(report.failed).toBe(2);
      expect(report.rowsByKeyId).toEqual({ '1': 1 });
    });

    it('counts a row changed meanwhile as skipped', async () => {
      const { service, identity } = setup(null, { keys: KEYS, writeKey: '2' });
      identity.findMany.mockResolvedValue([
        rotRow({ panCipher: cipher('panCipher', 'ABCDE1234F') }),
      ]);
      identity.updateMany.mockResolvedValue({ count: 0 });
      const report = await service.rotateKeys();
      expect(report).toMatchObject({ rotated: 0, skipped: 1 });
      expect(report.rowsByKeyId).toEqual({ '1': 1 });
    });

    it('pages by the batch size', async () => {
      const { service, identity } = setup(null, { keys: KEYS, writeKey: '2' });
      identity.findMany
        .mockResolvedValueOnce([rotRow({ id: 'a' }), rotRow({ id: 'b' })])
        .mockResolvedValueOnce([rotRow({ id: 'c' })]);
      await service.rotateKeys(2);
      const second = identity.findMany.mock.calls[1]?.[0] as {
        where: { id: { gt: string } };
      };
      expect(second.where.id).toEqual({ gt: 'b' });
    });
  });
});
