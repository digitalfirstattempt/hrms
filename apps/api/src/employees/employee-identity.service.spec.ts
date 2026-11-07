import { randomBytes } from 'node:crypto';
import {
  ForbiddenException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../prisma/prisma.service.js';
import { EmployeeIdentityService } from './employee-identity.service.js';
import {
  decryptField,
  encryptField,
  keyIdOf,
  parseKeyRing,
} from './identity/identity-crypto.js';

const KEY = randomBytes(32).toString('base64');
const EMP = '00000000-0000-4000-8000-0000000000e1';
const owner = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '00000000-0000-4000-8000-000000000001',
  role: 'BOSS' as const,
};
const accounts = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '00000000-0000-4000-8000-000000000002',
  role: 'ACCOUNTS' as const,
};
const manager = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '00000000-0000-4000-8000-000000000003',
  role: 'MANAGER' as const,
};
const self = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: EMP,
  role: 'RECRUITER' as const,
};

const ring = parseKeyRing(`1:${KEY}`, '1');
const cipher = (column: string, plain: string) =>
  encryptField(ring, plain, `employee_identities.${column}.${EMP}`);

function setup(stored: Record<string, unknown> | null = null) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: EMP }]),
    employeeIdentity: {
      findUnique: vi.fn().mockResolvedValue(stored),
      upsert: vi.fn().mockImplementation(({ create }) =>
        Promise.resolve({
          aadhaarCipher: null,
          panCipher: null,
          bankAccountCipher: null,
          uanCipher: null,
          esicNumberCipher: null,
          bankName: null,
          ifsc: null,
          accountHolderName: null,
          ...create,
          updatedAt: new Date('2026-10-29T10:00:00Z'),
        }),
      ),
    },
    employeeIdentityEvent: {
      create: vi.fn().mockResolvedValue({}),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  };
  const prisma = {
    user: { findUnique: vi.fn().mockResolvedValue({ id: EMP }) },
    employeeIdentity: tx.employeeIdentity,
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const config = {
    getOrThrow: (key: string) =>
      ({ FIELD_ENCRYPTION_KEYS: `1:${KEY}`, FIELD_ENCRYPTION_KEY_ID: '1' })[
        key
      ],
  } as unknown as ConfigService;
  const service = new EmployeeIdentityService(
    prisma as unknown as PrismaService,
    config,
  );
  return { service, prisma, tx };
}

const row = (over: Record<string, unknown> = {}) => ({
  aadhaarCipher: cipher('aadhaarCipher', '234567890123'),
  panCipher: cipher('panCipher', 'ABCDE1234F'),
  bankAccountCipher: cipher('bankAccountCipher', '12345678901234'),
  uanCipher: cipher('uanCipher', '100123456789'),
  esicNumberCipher: cipher('esicNumberCipher', '1234567890'),
  bankName: 'Example Bank',
  ifsc: 'HDFC0001234',
  accountHolderName: 'Deepa',
  updatedAt: new Date('2026-10-29T10:00:00Z'),
  ...over,
});

describe('EmployeeIdentityService', () => {
  it('refuses to start on a key that is not 32 bytes', () => {
    const config = {
      getOrThrow: (key: string) =>
        ({
          FIELD_ENCRYPTION_KEYS: `1:${randomBytes(16).toString('base64')}`,
          FIELD_ENCRYPTION_KEY_ID: '1',
        })[key],
    } as unknown as ConfigService;
    expect(
      () => new EmployeeIdentityService({} as PrismaService, config),
    ).toThrow('32 bytes');
  });

  describe('read', () => {
    it('masks to the last four characters', async () => {
      const { service } = setup(row());
      await expect(service.read(owner, EMP)).resolves.toEqual({
        aadhaar: 'XXXX XXXX 0123',
        pan: 'XXXXXX234F',
        bankAccount: 'XXXXXX1234',
        uan: 'XXXXXXXX6789',
        esicNumber: 'XXXXXX7890',
        bankName: 'Example Bank',
        ifsc: 'HDFC0001234',
        accountHolderName: 'Deepa',
        updatedAt: '2026-10-29T10:00:00.000Z',
      });
    });

    it('answers all null when nothing is stored, and for a missing Aadhaar', async () => {
      const empty = setup(null);
      await expect(empty.service.read(accounts, EMP)).resolves.toMatchObject({
        aadhaar: null,
        pan: null,
        bankAccount: null,
        updatedAt: null,
      });
      const noAadhaar = setup(row({ aadhaarCipher: null }));
      await expect(noAadhaar.service.read(self, EMP)).resolves.toMatchObject({
        aadhaar: null,
        pan: 'XXXXXX234F',
      });
    });

    it('lets a person read their own and 403s others before any lookup', async () => {
      const { service, prisma } = setup(row());
      await expect(service.read(self, EMP)).resolves.toBeDefined();
      prisma.user.findUnique.mockClear();
      await expect(service.read(manager, EMP)).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
    });

    it('404s an unknown person for an allowed caller', async () => {
      const { service, prisma } = setup(row());
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(service.read(owner, EMP)).rejects.toThrow(NotFoundException);
    });

    it('answers a sentence, not the cipher, when a value cannot be decrypted', async () => {
      const { service } = setup(row({ panCipher: '1.AAAA.AAAA.AAAA' }));
      const error = await service.read(owner, EMP).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(InternalServerErrorException);
      expect(JSON.stringify((error as Error).message)).not.toContain('AAAA');
    });
  });

  describe('UAN and ESIC number (T-1180)', () => {
    it('encrypts them, logs CHANGED per field, masks them, and clears one with null', async () => {
      const { service, tx } = setup(null);
      const result = await service.update(owner, EMP, {
        uan: '100123456789',
        esicNumber: '12345678901234567',
      });
      expect(result).toMatchObject({
        uan: 'XXXXXXXX6789',
        esicNumber: 'XXXXXX4567',
      });
      const create = tx.employeeIdentity.upsert.mock.calls[0]?.[0].create;
      expect(create.uanCipher).toMatch(/^1\./);
      expect(JSON.stringify(create)).not.toContain('100123456789');
      expect(JSON.stringify(create)).not.toContain('12345678901234567');
      expect(tx.employeeIdentityEvent.createMany).toHaveBeenCalledWith({
        data: [
          { employeeId: EMP, field: 'UAN', kind: 'CHANGED', actorId: owner.id },
          {
            employeeId: EMP,
            field: 'ESIC_NUMBER',
            kind: 'CHANGED',
            actorId: owner.id,
          },
        ],
      });

      const cleared = setup(row());
      await cleared.service.update(owner, EMP, { uan: null });
      expect(
        cleared.tx.employeeIdentity.upsert.mock.calls[0]?.[0].update,
      ).toMatchObject({ uanCipher: null });
      const same = setup(row());
      await same.service.update(owner, EMP, { uan: '100123456789' });
      expect(same.tx.employeeIdentity.upsert).not.toHaveBeenCalled();
    });

    it('reveals one value and logs it', async () => {
      const { service, tx } = setup(row());
      await expect(service.reveal(owner, EMP, 'UAN')).resolves.toEqual({
        field: 'UAN',
        value: '100123456789',
      });
      expect(tx.employeeIdentityEvent.create).toHaveBeenCalledWith({
        data: {
          employeeId: EMP,
          field: 'UAN',
          kind: 'REVEALED',
          actorId: owner.id,
        },
      });
    });

    it('reveals both for several people in one transaction, one REVEALED row per value, and refuses other roles', async () => {
      const { service, tx } = setup(null);
      tx.employeeIdentity = {
        ...tx.employeeIdentity,
        findMany: vi.fn().mockResolvedValue([
          { ...row({ esicNumberCipher: null }), userId: EMP },
          {
            ...row({
              uanCipher: null,
              esicNumberCipher: encryptField(
                ring,
                '1234567890',
                'employee_identities.esicNumberCipher.00000000-0000-4000-8000-0000000000e2',
              ),
            }),
            userId: '00000000-0000-4000-8000-0000000000e2',
          },
        ]),
      } as typeof tx.employeeIdentity;
      const found = await service.revealStatutoryIds(accounts, [EMP]);
      expect(found.get(EMP)).toEqual({
        uan: '100123456789',
        esicNumber: null,
      });
      expect(found.get('00000000-0000-4000-8000-0000000000e2')).toEqual({
        uan: null,
        esicNumber: '1234567890',
      });
      expect(
        tx.employeeIdentityEvent.createMany.mock.calls[0]?.[0].data,
      ).toHaveLength(2);
      await expect(
        service.revealStatutoryIds(manager, [EMP]),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('update', () => {
    it('encrypts the secrets, logs one CHANGED per field, and returns them masked', async () => {
      const { service, tx } = setup(null);
      const result = await service.update(owner, EMP, {
        aadhaar: '234567890123',
        pan: 'ABCDE1234F',
        bankName: 'Example Bank',
      });
      expect(result).toMatchObject({
        aadhaar: 'XXXX XXXX 0123',
        pan: 'XXXXXX234F',
        bankName: 'Example Bank',
        bankAccount: null,
      });
      const create = tx.employeeIdentity.upsert.mock.calls[0]?.[0].create;
      expect(create.aadhaarCipher).toMatch(/^1\./);
      expect(JSON.stringify(create)).not.toContain('234567890123');
      expect(JSON.stringify(create)).not.toContain('ABCDE1234F');
      expect(tx.employeeIdentityEvent.createMany).toHaveBeenCalledWith({
        data: [
          {
            employeeId: EMP,
            field: 'AADHAAR',
            kind: 'CHANGED',
            actorId: owner.id,
          },
          { employeeId: EMP, field: 'PAN', kind: 'CHANGED', actorId: owner.id },
          {
            employeeId: EMP,
            field: 'BANK_NAME',
            kind: 'CHANGED',
            actorId: owner.id,
          },
        ],
      });
      expect(
        JSON.stringify(tx.employeeIdentityEvent.createMany.mock.calls),
      ).not.toContain('234567890123');
    });

    it('writes nothing, and no event, for a value that did not change', async () => {
      const { service, tx } = setup(row());
      await service.update(accounts, EMP, {
        aadhaar: '234567890123',
        bankName: 'Example Bank',
        pan: undefined,
      });
      expect(tx.employeeIdentity.upsert).not.toHaveBeenCalled();
      expect(tx.employeeIdentityEvent.createMany).not.toHaveBeenCalled();
    });

    it('clears a value with null and logs it; clearing nothing logs nothing', async () => {
      const { service, tx } = setup(row());
      const result = await service.update(owner, EMP, { aadhaar: null });
      expect(
        tx.employeeIdentity.upsert.mock.calls[0]?.[0].update,
      ).toMatchObject({ aadhaarCipher: null });
      expect(result.aadhaar).toBeNull();
      const none = setup(row({ aadhaarCipher: null }));
      await none.service.update(owner, EMP, { aadhaar: null });
      expect(none.tx.employeeIdentity.upsert).not.toHaveBeenCalled();
    });

    it('replaces a value that no longer decrypts', async () => {
      const { service, tx } = setup(row({ panCipher: '9.AAAA.AAAA.AAAA' }));
      await service.update(owner, EMP, { pan: 'ABCDE1234F' });
      expect(tx.employeeIdentity.upsert).toHaveBeenCalledOnce();
    });

    it('lets the Owner write their own, refuses Accounts their own and every other role', async () => {
      const ownOwner = setup(null);
      await expect(
        ownOwner.service.update({ ...owner }, owner.id, { bankName: 'X' }),
      ).resolves.toBeDefined();
      const { service, prisma } = setup(null);
      await expect(
        service.update(accounts, accounts.id, { bankName: 'X' }),
      ).rejects.toThrow("You can't change your own");
      await expect(
        service.update(manager, EMP, { bankName: 'X' }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.update(self, EMP, { bankName: 'X' }),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('404s an archived or unknown person', async () => {
      const { service, tx } = setup(null);
      tx.$queryRaw.mockResolvedValue([]);
      await expect(
        service.update(owner, EMP, { bankName: 'X' }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('reveal', () => {
    it('returns the plain value only after the REVEALED row is written', async () => {
      const { service, tx } = setup(row());
      const order: string[] = [];
      tx.employeeIdentityEvent.create.mockImplementation(() => {
        order.push('event');
        return Promise.resolve({});
      });
      const result = await service.reveal(owner, EMP, 'AADHAAR');
      order.push('returned');
      expect(result).toEqual({ field: 'AADHAAR', value: '234567890123' });
      expect(order).toEqual(['event', 'returned']);
      expect(tx.employeeIdentityEvent.create).toHaveBeenCalledWith({
        data: {
          employeeId: EMP,
          field: 'AADHAAR',
          kind: 'REVEALED',
          actorId: owner.id,
        },
      });
    });

    it('gives nothing when the log row cannot be written', async () => {
      const { service, tx } = setup(row());
      tx.employeeIdentityEvent.create.mockRejectedValue(new Error('db down'));
      await expect(service.reveal(owner, EMP, 'PAN')).rejects.toThrow(
        'db down',
      );
    });

    it('logs a person revealing their own, too', async () => {
      const { service, tx } = setup(row());
      await service.reveal(self, EMP, 'BANK_ACCOUNT');
      expect(tx.employeeIdentityEvent.create).toHaveBeenCalledOnce();
    });

    it('404s, with no event, when nothing is stored for the field', async () => {
      const { service, tx } = setup(row({ aadhaarCipher: null }));
      await expect(service.reveal(owner, EMP, 'AADHAAR')).rejects.toThrow(
        'Nothing is stored',
      );
      const empty = setup(null);
      await expect(empty.service.reveal(owner, EMP, 'PAN')).rejects.toThrow(
        NotFoundException,
      );
      expect(tx.employeeIdentityEvent.create).not.toHaveBeenCalled();
    });

    it('403s other roles before any lookup', async () => {
      const { service, prisma } = setup(row());
      await expect(service.reveal(manager, EMP, 'PAN')).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });
});

describe('EmployeeIdentityService.rotateKeys', () => {
  const OLD = randomBytes(32).toString('base64');
  const oldRing = parseKeyRing(`old:${OLD},1:${KEY}`, 'old');
  const SECRETS = {
    aadhaarCipher: '234567890123',
    panCipher: 'ABCDE1234F',
    bankAccountCipher: '12345678901234',
    uanCipher: '100123456789',
    esicNumberCipher: '1234567890',
  } as const;
  const UPDATED = new Date('2026-10-01T10:00:00Z');

  type Stored = {
    id: string;
    userId: string;
    aadhaarCipher: string | null;
    panCipher: string | null;
    bankAccountCipher: string | null;
    uanCipher: string | null;
    esicNumberCipher: string | null;
    updatedAt: Date;
  };

  /** A row whose three main values were written with `ring`; `over` replaces columns. */
  const stored = (
    n: number,
    ring: typeof oldRing,
    over: Partial<Stored> = {},
  ): Stored => {
    const userId = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const enc = (column: keyof typeof SECRETS) =>
      encryptField(
        ring,
        SECRETS[column],
        `employee_identities.${column}.${userId}`,
      );
    return {
      id: `row-${String(n).padStart(3, '0')}`,
      userId,
      aadhaarCipher: enc('aadhaarCipher'),
      panCipher: enc('panCipher'),
      bankAccountCipher: enc('bankAccountCipher'),
      uanCipher: null,
      esicNumberCipher: null,
      updatedAt: UPDATED,
      ...over,
    };
  };

  /** An in-memory `employee_identities` with the two calls `rotateKeys` makes. */
  function rotateSetup(rows: Stored[]) {
    const table = rows.map((r) => ({ ...r }));
    const findMany = vi.fn(
      ({ where, take }: { where: { id?: { gt: string } }; take: number }) =>
        Promise.resolve(
          table
            .filter((r) => !where.id || r.id > where.id.gt)
            .sort((a, b) => a.id.localeCompare(b.id))
            .slice(0, take)
            .map((r) => ({ ...r })),
        ),
    );
    const updateMany = vi.fn(
      ({
        where,
        data,
      }: {
        where: Omit<Stored, 'userId' | 'updatedAt'>;
        data: Partial<Stored>;
      }) => {
        const target = table.find(
          (r) =>
            r.id === where.id &&
            r.aadhaarCipher === where.aadhaarCipher &&
            r.panCipher === where.panCipher &&
            r.bankAccountCipher === where.bankAccountCipher &&
            r.uanCipher === where.uanCipher &&
            r.esicNumberCipher === where.esicNumberCipher,
        );
        if (target) Object.assign(target, data);
        return Promise.resolve({ count: target ? 1 : 0 });
      },
    );
    const prisma = { employeeIdentity: { findMany, updateMany } };
    const config = {
      getOrThrow: (key: string) =>
        ({
          FIELD_ENCRYPTION_KEYS: `old:${OLD},1:${KEY}`,
          FIELD_ENCRYPTION_KEY_ID: '1',
        })[key],
    } as unknown as ConfigService;
    const service = new EmployeeIdentityService(
      prisma as unknown as PrismaService,
      config,
    );
    return { service, table, findMany, updateMany };
  }

  const decrypts = (r: Stored) =>
    (Object.keys(SECRETS) as (keyof typeof SECRETS)[]).every(
      (column) =>
        r[column] === null ||
        decryptField(
          parseKeyRing(`old:${OLD},1:${KEY}`, '1'),
          r[column] ?? '',
          `employee_identities.${column}.${r.userId}`,
        ) === SECRETS[column],
    );

  it('re-encrypts old values with the writing key, batch by batch, and keeps updatedAt', async () => {
    const rows = [1, 2, 3, 4, 5].map((n) => stored(n, oldRing));
    const { service, table, findMany, updateMany } = rotateSetup(rows);

    const report = await service.rotateKeys(2);

    expect(report).toEqual({
      writeKeyId: '1',
      rotated: 15,
      skipped: 0,
      failed: 0,
      rowsByKeyId: { '1': 5 },
    });
    // 5 rows in batches of 2: 2, 2, 1, and the short batch ends the run.
    expect(findMany).toHaveBeenCalledTimes(3);
    expect(findMany.mock.calls.map(([args]) => args.where)).toEqual([
      {},
      { id: { gt: 'row-002' } },
      { id: { gt: 'row-004' } },
    ]);
    expect(updateMany).toHaveBeenCalledTimes(5);
    for (const r of table) {
      expect(keyIdOf(r.aadhaarCipher ?? '')).toBe('1');
      expect(keyIdOf(r.panCipher ?? '')).toBe('1');
      expect(keyIdOf(r.bankAccountCipher ?? '')).toBe('1');
      expect(r.updatedAt).toBe(UPDATED);
      expect(decrypts(r)).toBe(true);
    }
    expect(updateMany.mock.calls[0]?.[0].data.updatedAt).toBe(UPDATED);
  });

  it('reads one more, empty batch when the rows fill the last batch exactly', async () => {
    const { service, findMany } = rotateSetup(
      [1, 2, 3, 4].map((n) => stored(n, oldRing)),
    );
    await service.rotateKeys(2);
    expect(findMany).toHaveBeenCalledTimes(3);
  });

  it('is idempotent: a second run rotates nothing and writes nothing', async () => {
    const { service, table, updateMany } = rotateSetup(
      [1, 2, 3].map((n) => stored(n, oldRing)),
    );
    await service.rotateKeys(2);
    const after = table.map((r) => ({ ...r }));
    updateMany.mockClear();

    const again = await service.rotateKeys(2);

    expect(again).toEqual({
      writeKeyId: '1',
      rotated: 0,
      skipped: 0,
      failed: 0,
      rowsByKeyId: { '1': 3 },
    });
    expect(updateMany).not.toHaveBeenCalled();
    expect(table).toEqual(after);
  });

  it('touches only the old values of a mixed row and skips empty columns', async () => {
    const current = stored(1, ring);
    const mixed = stored(1, oldRing, {
      panCipher: current.panCipher,
      aadhaarCipher: null,
    });
    const { service, table, updateMany } = rotateSetup([mixed]);

    const report = await service.rotateKeys();

    expect(report.rotated).toBe(1);
    expect(report.rowsByKeyId).toEqual({ '1': 1 });
    expect(Object.keys(updateMany.mock.calls[0]?.[0].data ?? {})).toEqual([
      'bankAccountCipher',
      'updatedAt',
    ]);
    expect(table[0]?.aadhaarCipher).toBeNull();
    expect(table[0]?.panCipher).toBe(current.panCipher);
  });

  it('counts rows per key id: a value that does not decrypt stays, counted under its key', async () => {
    const lost = randomBytes(32).toString('base64');
    const gone = stored(2, parseKeyRing(`gone:${lost}`, 'gone'));
    const { service, table } = rotateSetup([
      stored(1, oldRing),
      { ...gone, aadhaarCipher: null, panCipher: null },
      stored(3, ring, { bankAccountCipher: 'not-a-cipher' }),
    ]);
    const errors = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    const report = await service.rotateKeys();

    expect(report).toEqual({
      writeKeyId: '1',
      rotated: 3,
      skipped: 0,
      failed: 2,
      rowsByKeyId: { '1': 2, gone: 1 },
    });
    expect(table[1]?.bankAccountCipher).toBe(gone.bankAccountCipher);
    expect(table[2]?.bankAccountCipher).toBe('not-a-cipher');
    // The log names the employee and the field, never a value or a cipher.
    const logged = errors.mock.calls.map(([message]) => String(message));
    expect(logged).toEqual([
      `The BANK_ACCOUNT value of employee ${gone.userId} could not be decrypted; it was left as it is.`,
      `The BANK_ACCOUNT value of employee ${table[2]?.userId} could not be decrypted; it was left as it is.`,
    ]);
    errors.mockRestore();
  });

  it('skips a row written by someone else during the run and counts it under its old key', async () => {
    const { service, table, updateMany } = rotateSetup([
      stored(1, oldRing),
      stored(2, oldRing),
    ]);
    const first = table[0]!;
    const original = updateMany.getMockImplementation()!;
    updateMany.mockImplementationOnce((args) => {
      // A PATCH lands between the read and the update.
      first.panCipher = encryptField(
        ring,
        'ZZZZZ9999Z',
        `employee_identities.panCipher.${first.userId}`,
      );
      return original(args);
    });

    const report = await service.rotateKeys();

    expect(report).toEqual({
      writeKeyId: '1',
      rotated: 3,
      skipped: 1,
      failed: 0,
      rowsByKeyId: { '1': 1, old: 1 },
    });
    expect(keyIdOf(first.aadhaarCipher ?? '')).toBe('old');
  });
});
