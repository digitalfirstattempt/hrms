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
    user: { findFirst: vi.fn().mockResolvedValue({ id: EMP }) },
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
      prisma.user.findFirst.mockClear();
      await expect(service.read(manager, EMP)).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
    });

    it('404s an unknown person for an allowed caller', async () => {
      const { service, prisma } = setup(row());
      prisma.user.findFirst.mockResolvedValue(null);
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
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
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

describe('EmployeeIdentityService gaps', () => {
  const OTHER = '00000000-0000-4000-8000-0000000000e2';
  const AGENCY = owner.agencyId;
  const otherCipher = (column: string, plain: string, userId = OTHER) =>
    encryptField(ring, plain, `employee_identities.${column}.${userId}`);

  /** A `setup()` whose transaction also has `findMany`, for the bulk reveals. */
  function bulk(rows: Record<string, unknown>[]) {
    const made = setup(null);
    const findMany = vi.fn().mockResolvedValue(rows);
    made.tx.employeeIdentity = {
      ...made.tx.employeeIdentity,
      findMany,
    } as typeof made.tx.employeeIdentity;
    return { ...made, findMany };
  }

  describe('access gate on update', () => {
    it('Accounts cannot write their own, and the sentence says so', async () => {
      const { service, prisma } = setup(row());
      await expect(
        service.update({ ...accounts, id: EMP }, EMP, { bankName: 'X' }),
      ).rejects.toThrow(
        new ForbiddenException(
          "You can't change your own identity and bank details.",
        ),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('Accounts may write someone else; a Manager and a Recruiter may not write anyone else', async () => {
      const { service, prisma } = setup(row());
      await expect(
        service.update(accounts, OTHER, { bankName: 'X' }),
      ).resolves.toMatchObject({ bankName: 'X' });
      prisma.$transaction.mockClear();
      for (const caller of [manager, self]) {
        await expect(
          service.update(caller, OTHER, { bankName: 'X' }),
        ).rejects.toThrow(
          new ForbiddenException(
            "You do not have permission to change this person's identity and bank details.",
          ),
        );
      }
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('a Recruiter editing their own is refused with the own-record sentence', async () => {
      const { service, prisma } = setup(row());
      await expect(
        service.update(self, EMP, { bankName: 'X' }),
      ).rejects.toThrow(
        new ForbiddenException(
          "You can't change your own identity and bank details.",
        ),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('locks the person inside the caller agency, skipping archived people', async () => {
      const { service, tx } = setup(row());
      await service.update(owner, EMP, { bankName: 'New bank' });
      const strings = tx.$queryRaw.mock.calls[0]?.[0] as readonly string[];
      expect(strings.join('?')).toContain('"agencyId" = ?');
      expect(strings.join('?')).toContain('"archivedAt" IS NULL');
      expect(strings.join('?')).toContain('FOR UPDATE');
      expect(tx.$queryRaw.mock.calls[0]?.slice(1)).toEqual([EMP, AGENCY]);
    });

    it('a person of another agency or an archived one is a 404 and nothing is written', async () => {
      const { service, tx } = setup(row());
      tx.$queryRaw.mockResolvedValueOnce([]);
      await expect(
        service.update(owner, OTHER, { bankName: 'X' }),
      ).rejects.toThrow(new NotFoundException('This person was not found.'));
      expect(tx.employeeIdentity.upsert).not.toHaveBeenCalled();
      expect(tx.employeeIdentityEvent.createMany).not.toHaveBeenCalled();
    });
  });

  describe('update with no real change', () => {
    it('returns the masked stored values and writes nothing when every value is the same', async () => {
      const { service, tx } = setup(row());
      const out = await service.update(owner, EMP, {
        aadhaar: '234567890123',
        pan: 'ABCDE1234F',
        bankName: 'Example Bank',
        ifsc: 'HDFC0001234',
      });
      expect(tx.employeeIdentity.upsert).not.toHaveBeenCalled();
      expect(tx.employeeIdentityEvent.createMany).not.toHaveBeenCalled();
      expect(out.aadhaar).toBe('XXXX XXXX 0123');
      expect(out.bankName).toBe('Example Bank');
    });

    it('an empty body on a person with nothing stored returns all null', async () => {
      const { service, tx } = setup(null);
      const out = await service.update(owner, EMP, {});
      expect(tx.employeeIdentity.upsert).not.toHaveBeenCalled();
      expect(out).toEqual({
        aadhaar: null,
        pan: null,
        bankAccount: null,
        uan: null,
        esicNumber: null,
        bankName: null,
        ifsc: null,
        accountHolderName: null,
        updatedAt: null,
      });
    });

    it('clearing an empty secret or plain field is not a change', async () => {
      const { service, tx } = setup(row({ panCipher: null, bankName: null }));
      await service.update(owner, EMP, { pan: null, bankName: null });
      expect(tx.employeeIdentity.upsert).not.toHaveBeenCalled();
    });
  });

  describe('update changes', () => {
    it('clears a stored plain field with null and logs it as BANK_NAME', async () => {
      const { service, tx } = setup(row());
      await service.update(owner, EMP, { bankName: null });
      expect(tx.employeeIdentity.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: EMP },
          update: { bankName: null, updatedById: owner.id },
        }),
      );
      expect(tx.employeeIdentityEvent.createMany).toHaveBeenCalledWith({
        data: [
          {
            employeeId: EMP,
            field: 'BANK_NAME',
            kind: 'CHANGED',
            actorId: owner.id,
          },
        ],
      });
    });

    it('logs only the fields that differ, naming the actor from the session', async () => {
      const { service, tx } = setup(row());
      await service.update(owner, EMP, {
        pan: 'ABCDE1234F', // same
        uan: '999999999999', // changed
        ifsc: 'ICIC0000001', // changed
        accountHolderName: 'Deepa', // same
      });
      const data = tx.employeeIdentityEvent.createMany.mock.calls[0]?.[0]
        .data as { field: string; actorId: string }[];
      expect(data.map((d) => d.field)).toEqual(['UAN', 'IFSC']);
      expect(data.every((d) => d.actorId === owner.id)).toBe(true);
    });

    it('stores a changed secret encrypted under its own row and column, never in plain', async () => {
      const { service, tx } = setup(null);
      await service.update(owner, EMP, { pan: 'ABCDE1234F' });
      const args = tx.employeeIdentity.upsert.mock.calls[0]?.[0];
      expect(args.create.userId).toBe(EMP);
      expect(JSON.stringify(args)).not.toContain('ABCDE1234F');
      expect(
        decryptField(
          ring,
          args.create.panCipher,
          `employee_identities.panCipher.${EMP}`,
        ),
      ).toBe('ABCDE1234F');
    });

    it('an unreadable value elsewhere fails the whole transaction with 500 (the writes roll back with it)', async () => {
      // The re-read masks all five values. This pins today's behaviour (see the deferred note).
      const { service, tx } = setup(row({ panCipher: 'not-a-cipher' }));
      tx.employeeIdentity.upsert.mockImplementationOnce(({ update }) =>
        Promise.resolve({
          ...row({ panCipher: 'not-a-cipher' }),
          ...update,
        }),
      );
      const errors = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      await expect(
        service.update(owner, EMP, { bankName: 'Other bank' }),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
      // Both writes ran inside the transaction callback that threw, so the database rolls them back.
      expect(tx.employeeIdentity.upsert).toHaveBeenCalledTimes(1);
      errors.mockRestore();
    });

    it('a non-decrypt error from the comparison is not swallowed as "different"', async () => {
      const { service } = setup(row());
      const spy = vi
        .spyOn(service as unknown as { sameValue: () => boolean }, 'sameValue')
        .mockImplementation(() => {
          throw new RangeError('boom');
        });
      await expect(
        service.update(owner, EMP, { pan: 'ABCDE1234F' }),
      ).rejects.toBeInstanceOf(RangeError);
      spy.mockRestore();
    });
  });

  describe('reveal', () => {
    it('writes no log row and returns no value when the stored value cannot be read', async () => {
      const { service, tx } = setup(row({ panCipher: 'not-a-cipher' }));
      const errors = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      await expect(service.reveal(owner, EMP, 'PAN')).rejects.toBeInstanceOf(
        InternalServerErrorException,
      );
      expect(tx.employeeIdentityEvent.create).not.toHaveBeenCalled();
      errors.mockRestore();
    });

    it('logs the event with the field and the actor, and returns the plain value', async () => {
      const { service, tx } = setup(row());
      await expect(service.reveal(accounts, EMP, 'PAN')).resolves.toEqual({
        field: 'PAN',
        value: 'ABCDE1234F',
      });
      expect(tx.employeeIdentityEvent.create).toHaveBeenCalledWith({
        data: {
          employeeId: EMP,
          field: 'PAN',
          kind: 'REVEALED',
          actorId: accounts.id,
        },
      });
    });
  });

  describe('read', () => {
    it('checks access before any lookup, then looks the person up inside the agency', async () => {
      const { service, prisma } = setup(row());
      await expect(service.read(manager, EMP)).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
      await service.read(owner, EMP);
      expect(prisma.user.findFirst).toHaveBeenCalledWith({
        where: { id: EMP, agencyId: AGENCY },
        select: { id: true },
      });
    });

    it('a person of another agency is a 404 for the Owner', async () => {
      const { service, prisma } = setup(row());
      prisma.user.findFirst.mockResolvedValueOnce(null);
      await expect(service.read(owner, OTHER)).rejects.toThrow(
        new NotFoundException('This person was not found.'),
      );
    });

    it('masks Aadhaar, PAN, UAN and bank account to the last four characters', async () => {
      const { service } = setup(row());
      const out = await service.read(self, EMP);
      expect(out.aadhaar).toBe('XXXX XXXX 0123');
      expect(out.pan).toBe('XXXXXX234F');
      expect(out.uan).toBe('XXXXXXXX6789');
      expect(out.bankAccount).toBe('XXXXXX1234');
      expect(JSON.stringify(out)).not.toContain('234567890123');
    });
  });

  describe('revealPayees', () => {
    const payee = (userId: string, over: Record<string, unknown> = {}) => ({
      userId,
      aadhaarCipher: null,
      panCipher: null,
      uanCipher: null,
      esicNumberCipher: null,
      bankAccountCipher: otherCipher(
        'bankAccountCipher',
        '12345678901234',
        userId,
      ),
      bankName: 'Example Bank',
      ifsc: 'HDFC0001234',
      accountHolderName: 'Deepa',
      updatedAt: new Date('2026-10-29T10:00:00Z'),
      ...over,
    });

    it.each([manager, self])('403s %#, with no query', async (caller) => {
      const { service, prisma } = bulk([]);
      await expect(service.revealPayees(caller, [EMP])).rejects.toThrow(
        new ForbiddenException(
          "You do not have permission to see this person's identity and bank details.",
        ),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('returns an empty map for no ids without opening a transaction', async () => {
      const { service, prisma } = bulk([]);
      expect(await service.revealPayees(owner, [])).toEqual(new Map());
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('asks only for people with an account and an IFSC, inside the caller agency', async () => {
      const { service, findMany } = bulk([]);
      await service.revealPayees(accounts, [EMP, OTHER]);
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: { in: [EMP, OTHER] },
            user: { agencyId: AGENCY },
            bankAccountCipher: { not: null },
            ifsc: { not: null },
          },
        }),
      );
    });

    it('reveals the full account number with one REVEALED row per payee, and none for people left out', async () => {
      const { service, tx } = bulk([
        payee(EMP),
        payee(OTHER, { bankName: null, accountHolderName: null }),
        payee('00000000-0000-4000-8000-0000000000e3', { ifsc: null }),
      ]);
      const map = await service.revealPayees(accounts, [EMP, OTHER]);
      expect([...map.keys()]).toEqual([EMP, OTHER]);
      expect(map.get(EMP)).toEqual({
        accountNumber: '12345678901234',
        ifsc: 'HDFC0001234',
        bankName: 'Example Bank',
        accountHolderName: 'Deepa',
      });
      expect(map.get(OTHER)).toMatchObject({
        bankName: null,
        accountHolderName: null,
      });
      expect(tx.employeeIdentityEvent.createMany).toHaveBeenCalledWith({
        data: [EMP, OTHER].map((employeeId) => ({
          employeeId,
          field: 'BANK_ACCOUNT',
          kind: 'REVEALED',
          actorId: accounts.id,
        })),
      });
    });

    it('gives nothing and logs nothing when one value cannot be read', async () => {
      const { service, tx } = bulk([
        payee(EMP),
        payee(OTHER, { bankAccountCipher: 'not-a-cipher' }),
      ]);
      const errors = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      await expect(
        service.revealPayees(owner, [EMP, OTHER]),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
      expect(tx.employeeIdentityEvent.createMany).not.toHaveBeenCalled();
      errors.mockRestore();
    });
  });

  describe('revealStatutoryIds', () => {
    it('403s other roles and answers an empty map for no ids', async () => {
      const { service, prisma } = bulk([]);
      await expect(service.revealStatutoryIds(self, [EMP])).rejects.toThrow(
        ForbiddenException,
      );
      expect(await service.revealStatutoryIds(owner, [])).toEqual(new Map());
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('asks for people with a UAN or an ESIC number, inside the caller agency', async () => {
      const { service, findMany } = bulk([]);
      await service.revealStatutoryIds(owner, [EMP]);
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: { in: [EMP] },
            user: { agencyId: AGENCY },
            OR: [
              { uanCipher: { not: null } },
              { esicNumberCipher: { not: null } },
            ],
          },
        }),
      );
    });

    it('logs one event per value revealed, with the other value null when it is not stored', async () => {
      const { service, tx } = bulk([
        { ...row({ esicNumberCipher: null }), userId: EMP },
      ]);
      const map = await service.revealStatutoryIds(accounts, [EMP]);
      expect(map.get(EMP)).toEqual({ uan: '100123456789', esicNumber: null });
      expect(tx.employeeIdentityEvent.createMany).toHaveBeenCalledWith({
        data: [
          {
            employeeId: EMP,
            field: 'UAN',
            kind: 'REVEALED',
            actorId: accounts.id,
          },
        ],
      });
    });

    it('two values for one person log two events', async () => {
      const { service, tx } = bulk([{ ...row(), userId: EMP }]);
      await service.revealStatutoryIds(owner, [EMP]);
      expect(
        tx.employeeIdentityEvent.createMany.mock.calls[0]?.[0].data.map(
          (d: { field: string }) => d.field,
        ),
      ).toEqual(['UAN', 'ESIC_NUMBER']);
    });
  });

  describe('rotateKeys edge cases', () => {
    it('a value with no key id counts as failed and adds no key id', async () => {
      const findMany = vi.fn().mockResolvedValueOnce([
        {
          id: 'r1',
          userId: EMP,
          aadhaarCipher: 'garbage',
          panCipher: null,
          bankAccountCipher: null,
          uanCipher: null,
          esicNumberCipher: null,
          updatedAt: new Date(),
        },
      ]);
      const updateMany = vi.fn();
      const config = {
        getOrThrow: (key: string) =>
          ({ FIELD_ENCRYPTION_KEYS: `1:${KEY}`, FIELD_ENCRYPTION_KEY_ID: '1' })[
            key
          ],
      } as unknown as ConfigService;
      const service = new EmployeeIdentityService(
        {
          employeeIdentity: { findMany, updateMany },
        } as unknown as PrismaService,
        config,
      );
      const errors = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const report = await service.rotateKeys();
      expect(report).toEqual({
        writeKeyId: '1',
        rotated: 0,
        skipped: 0,
        failed: 1,
        rowsByKeyId: {},
      });
      expect(updateMany).not.toHaveBeenCalled();
      errors.mockRestore();
    });
  });
});

describe('EmployeeIdentityService more cases', () => {
  const OTHER = '00000000-0000-4000-8000-0000000000e2';
  const otherCipher = (column: string, plain: string, userId = OTHER) =>
    encryptField(ring, plain, `employee_identities.${column}.${userId}`);

  function bulk(rows: Record<string, unknown>[]) {
    const made = setup(null);
    const findMany = vi.fn().mockResolvedValue(rows);
    made.tx.employeeIdentity = {
      ...made.tx.employeeIdentity,
      findMany,
    } as typeof made.tx.employeeIdentity;
    return { ...made, findMany };
  }

  const identityRow = (userId: string, over: Record<string, unknown> = {}) => ({
    userId,
    aadhaarCipher: null,
    panCipher: null,
    uanCipher: null,
    esicNumberCipher: null,
    bankAccountCipher: null,
    bankName: null,
    ifsc: null,
    accountHolderName: null,
    updatedAt: new Date('2026-10-29T10:00:00Z'),
    ...over,
  });

  describe('revealPayees', () => {
    it('leaves out a row with no account cipher and writes no event for it', async () => {
      const { service, tx } = bulk([
        identityRow(EMP, {
          ifsc: 'HDFC0001234',
          bankAccountCipher: null,
        }),
        identityRow(OTHER, {
          ifsc: 'HDFC0001234',
          bankAccountCipher: otherCipher('bankAccountCipher', '9999999999'),
        }),
      ]);
      const map = await service.revealPayees(owner, [EMP, OTHER]);
      expect([...map.keys()]).toEqual([OTHER]);
      expect(tx.employeeIdentityEvent.createMany).toHaveBeenCalledWith({
        data: [
          {
            employeeId: OTHER,
            field: 'BANK_ACCOUNT',
            kind: 'REVEALED',
            actorId: owner.id,
          },
        ],
      });
    });

    it('returns an empty map and logs no reveal when no row matches', async () => {
      const { service, tx } = bulk([]);
      expect(await service.revealPayees(owner, [EMP])).toEqual(new Map());
      expect(tx.employeeIdentityEvent.createMany).toHaveBeenCalledWith({
        data: [],
      });
    });
  });

  describe('revealStatutoryIds', () => {
    it('returns the ESIC number alone, with a null UAN and one ESIC_NUMBER event', async () => {
      const { service, tx } = bulk([
        identityRow(EMP, {
          esicNumberCipher: cipher('esicNumberCipher', '1234567890'),
        }),
      ]);
      const map = await service.revealStatutoryIds(owner, [EMP]);
      expect(map.get(EMP)).toEqual({ uan: null, esicNumber: '1234567890' });
      expect(tx.employeeIdentityEvent.createMany).toHaveBeenCalledWith({
        data: [
          {
            employeeId: EMP,
            field: 'ESIC_NUMBER',
            kind: 'REVEALED',
            actorId: owner.id,
          },
        ],
      });
    });

    it('is a 500 and logs no event when a stored value cannot be read', async () => {
      const { service, tx } = bulk([
        identityRow(EMP, { uanCipher: 'not-a-cipher' }),
      ]);
      const errors = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      await expect(
        service.revealStatutoryIds(owner, [EMP]),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
      expect(tx.employeeIdentityEvent.createMany).not.toHaveBeenCalled();
      expect(String(errors.mock.calls[0]?.[0])).not.toContain('not-a-cipher');
      errors.mockRestore();
    });
  });

  describe('update comparisons', () => {
    it('keeps a stored Aadhaar that decrypts to the same plain value, with no write and no event', async () => {
      const { service, tx } = setup(row());
      const out = await service.update(owner, EMP, { aadhaar: '234567890123' });
      expect(out.aadhaar).toBe('XXXX XXXX 0123');
      expect(tx.employeeIdentity.upsert).not.toHaveBeenCalled();
      expect(tx.employeeIdentityEvent.createMany).not.toHaveBeenCalled();
    });

    it('replaces a PAN whose stored cipher has an unknown key id, logging CHANGED bound to its row and column', async () => {
      const lost = parseKeyRing(
        `gone:${randomBytes(32).toString('base64')}`,
        'gone',
      );
      const { service, tx } = setup(
        row({
          panCipher: encryptField(
            lost,
            'ABCDE1234F',
            `employee_identities.panCipher.${EMP}`,
          ),
        }),
      );
      await service.update(owner, EMP, { pan: 'ABCDE1234F' });
      const { update } = tx.employeeIdentity.upsert.mock.calls[0]![0];
      expect(keyIdOf(update.panCipher)).toBe('1');
      expect(
        decryptField(
          ring,
          update.panCipher,
          `employee_identities.panCipher.${EMP}`,
        ),
      ).toBe('ABCDE1234F');
      expect(tx.employeeIdentityEvent.createMany).toHaveBeenCalledWith({
        data: [
          { employeeId: EMP, field: 'PAN', kind: 'CHANGED', actorId: owner.id },
        ],
      });
    });

    it('treats null against a stored null plain field as no change, and null against a stored value as one change', async () => {
      const same = setup(row({ bankName: null }));
      await same.service.update(owner, EMP, { bankName: null });
      expect(same.tx.employeeIdentity.upsert).not.toHaveBeenCalled();
      const clear = setup(row({ bankName: 'HDFC' }));
      await clear.service.update(owner, EMP, { bankName: null });
      expect(clear.tx.employeeIdentity.upsert.mock.calls[0]![0].update).toEqual(
        { bankName: null, updatedById: owner.id },
      );
      expect(
        clear.tx.employeeIdentityEvent.createMany.mock.calls[0]![0].data,
      ).toEqual([
        {
          employeeId: EMP,
          field: 'BANK_NAME',
          kind: 'CHANGED',
          actorId: owner.id,
        },
      ]);
    });
  });

  describe('rotateKeys', () => {
    const OLD = randomBytes(32).toString('base64');
    const oldRing = parseKeyRing(`old:${OLD},1:${KEY}`, 'old');
    const config = {
      getOrThrow: (key: string) =>
        ({
          FIELD_ENCRYPTION_KEYS: `old:${OLD},1:${KEY}`,
          FIELD_ENCRYPTION_KEY_ID: '1',
        })[key],
    } as unknown as ConfigService;
    const oldCipher = (column: string, plain: string, userId: string) =>
      encryptField(oldRing, plain, `employee_identities.${column}.${userId}`);
    const emptyRow = (id: string, userId: string, over = {}) => ({
      id,
      userId,
      aadhaarCipher: null,
      panCipher: null,
      bankAccountCipher: null,
      uanCipher: null,
      esicNumberCipher: null,
      updatedAt: new Date('2026-10-01T10:00:00Z'),
      ...over,
    });
    const build = (findMany: ReturnType<typeof vi.fn>) => {
      const updateMany = vi.fn().mockResolvedValue({ count: 1 });
      const service = new EmployeeIdentityService(
        {
          employeeIdentity: { findMany, updateMany },
        } as unknown as PrismaService,
        config,
      );
      return { service, updateMany };
    };

    it('keeps the rest of a row rotated when one of its values cannot be decrypted', async () => {
      const lost = parseKeyRing(
        `gone:${randomBytes(32).toString('base64')}`,
        'gone',
      );
      const aadhaar = oldCipher('aadhaarCipher', '234567890123', EMP);
      const pan = encryptField(
        lost,
        'ABCDE1234F',
        `employee_identities.panCipher.${EMP}`,
      );
      const findMany = vi
        .fn()
        .mockResolvedValueOnce([
          emptyRow('r1', EMP, { aadhaarCipher: aadhaar, panCipher: pan }),
        ]);
      const { service, updateMany } = build(findMany);
      const errors = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const report = await service.rotateKeys();
      expect(report).toMatchObject({ rotated: 1, failed: 1, skipped: 0 });
      expect(report.rowsByKeyId).toEqual({ gone: 1, '1': 1 });
      const call = updateMany.mock.calls[0]![0];
      expect(Object.keys(call.data).sort()).toEqual([
        'aadhaarCipher',
        'updatedAt',
      ]);
      expect(call.where).toEqual({
        id: 'r1',
        aadhaarCipher: aadhaar,
        panCipher: pan,
        bankAccountCipher: null,
        uanCipher: null,
        esicNumberCipher: null,
      });
      errors.mockRestore();
    });

    it('walks every row with a batch of one, reading until an empty batch', async () => {
      const rows = ['r1', 'r2', 'r3'].map((id, i) =>
        emptyRow(id, `00000000-0000-4000-8000-00000000010${i}`),
      );
      const findMany = vi
        .fn()
        .mockResolvedValueOnce([rows[0]])
        .mockResolvedValueOnce([rows[1]])
        .mockResolvedValueOnce([rows[2]])
        .mockResolvedValueOnce([]);
      const { service } = build(findMany);
      await service.rotateKeys(1);
      expect(findMany).toHaveBeenCalledTimes(4);
      expect(findMany.mock.calls.map(([a]) => a.where)).toEqual([
        {},
        { id: { gt: 'r1' } },
        { id: { gt: 'r2' } },
        { id: { gt: 'r3' } },
      ]);
      expect(findMany.mock.calls[0]![0]).toMatchObject({
        orderBy: { id: 'asc' },
        take: 1,
      });
    });

    it('rethrows an error that is not a decrypt failure and writes nothing for that row', async () => {
      const findMany = vi.fn().mockResolvedValueOnce([
        emptyRow('r1', EMP, {
          aadhaarCipher: oldCipher('aadhaarCipher', '234567890123', EMP),
        }),
      ]);
      const { service, updateMany } = build(findMany);
      // The writing key is missing from the ring: encryption throws a plain Error.
      (
        service as unknown as { ring: { keys: Map<string, Buffer> } }
      ).ring.keys.delete('1');
      await expect(service.rotateKeys()).rejects.toThrow(
        'The writing key is not in the key ring.',
      );
      expect(updateMany).not.toHaveBeenCalled();
    });
  });
});

describe('EmployeeIdentityService extra rules (r2-22)', () => {
  const OTHER = '00000000-0000-4000-8000-0000000000e2';

  /** A ring whose lookup fails with a plain error, so `decryptField` throws something that is not a decrypt failure. */
  const breakRing = (service: EmployeeIdentityService) => {
    (service as unknown as { ring: { keys: unknown } }).ring.keys = {
      get: () => {
        throw new RangeError('ring broke');
      },
    };
  };

  it('reveal rethrows an error that is not a decrypt failure, logs nothing and writes no event', async () => {
    const { service, tx } = setup(row());
    breakRing(service);
    const errors = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    await expect(service.reveal(owner, EMP, 'PAN')).rejects.toBeInstanceOf(
      RangeError,
    );
    expect(errors).not.toHaveBeenCalled();
    expect(tx.employeeIdentityEvent.create).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('update rethrows an error that is not a decrypt failure from the comparison and writes nothing', async () => {
    const { service, tx } = setup(row());
    breakRing(service);
    await expect(
      service.update(owner, EMP, { pan: 'ABCDE1234F' }),
    ).rejects.toBeInstanceOf(RangeError);
    expect(tx.employeeIdentity.upsert).not.toHaveBeenCalled();
    expect(tx.employeeIdentityEvent.createMany).not.toHaveBeenCalled();
  });

  it('logs only which field could not be read, never the stored text, and answers with a sentence', async () => {
    const bad = 'not-a-cipher-7f3a';
    const { service } = setup(row({ panCipher: bad }));
    const errors = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const failure = await service.reveal(owner, EMP, 'PAN').catch((e) => e);
    expect(failure).toBeInstanceOf(InternalServerErrorException);
    expect(String((failure as Error).message)).not.toContain(bad);
    expect(errors).toHaveBeenCalledTimes(1);
    expect(errors).toHaveBeenCalledWith(
      'A stored PAN value could not be decrypted.',
    );
    errors.mockRestore();
  });

  it('update explains an own-record write with the own sentence and another person with the general one', async () => {
    const { service } = setup(row());
    await expect(
      service.update(self, EMP, { bankName: 'X' }),
    ).rejects.toMatchObject({
      message: "You can't change your own identity and bank details.",
    });
    await expect(
      service.update(manager, OTHER, { bankName: 'X' }),
    ).rejects.toMatchObject({
      message:
        "You do not have permission to change this person's identity and bank details.",
    });
    // Anyone may read their own record, so a Manager writing their own gets the own-record sentence.
    await expect(
      service.update(manager, manager.id, { bankName: 'X' }),
    ).rejects.toMatchObject({
      message: "You can't change your own identity and bank details.",
    });
  });

  it('revealPayees leaves out a row that has an account cipher but no IFSC, with no event for it', async () => {
    const { service, tx } = setup(null);
    const findMany = vi.fn().mockResolvedValue([
      {
        userId: OTHER,
        aadhaarCipher: null,
        panCipher: null,
        uanCipher: null,
        esicNumberCipher: null,
        bankAccountCipher: encryptField(
          ring,
          '9999999999',
          `employee_identities.bankAccountCipher.${OTHER}`,
        ),
        bankName: null,
        ifsc: null,
        accountHolderName: null,
        updatedAt: new Date('2026-10-29T10:00:00Z'),
      },
    ]);
    tx.employeeIdentity = {
      ...tx.employeeIdentity,
      findMany,
    } as typeof tx.employeeIdentity;
    const map = await service.revealPayees(owner, [OTHER]);
    expect(map.size).toBe(0);
    expect(tx.employeeIdentityEvent.createMany).toHaveBeenCalledWith({
      data: [],
    });
  });

  it('revealPayees and revealStatutoryIds read only the caller agency and the ids asked for', async () => {
    const { service, tx } = setup(null);
    const findMany = vi.fn().mockResolvedValue([]);
    tx.employeeIdentity = {
      ...tx.employeeIdentity,
      findMany,
    } as typeof tx.employeeIdentity;
    await service.revealPayees(accounts, [EMP, OTHER]);
    await service.revealStatutoryIds(accounts, [EMP]);
    for (const call of findMany.mock.calls) {
      const where = call[0].where;
      expect(where.user).toEqual({ agencyId: accounts.agencyId });
      expect(where.userId).toEqual({ in: expect.any(Array) });
    }
    expect(findMany.mock.calls[0]![0].where.userId).toEqual({
      in: [EMP, OTHER],
    });
  });

  it('a Manager cannot reveal another person, and it is refused before any lookup', async () => {
    const { service, prisma } = setup(row());
    await expect(service.reveal(manager, EMP, 'PAN')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
