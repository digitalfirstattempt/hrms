import { randomBytes } from 'node:crypto';
import {
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../prisma/prisma.service.js';
import { EmployeeIdentityService } from './employee-identity.service.js';
import { encryptField, parseKeyRing } from './identity/identity-crypto.js';

const KEY = randomBytes(32).toString('base64');
const EMP = '00000000-0000-4000-8000-0000000000e1';
const owner = {
  id: '00000000-0000-4000-8000-000000000001',
  role: 'BOSS' as const,
};
const accounts = {
  id: '00000000-0000-4000-8000-000000000002',
  role: 'ACCOUNTS' as const,
};
const manager = {
  id: '00000000-0000-4000-8000-000000000003',
  role: 'MANAGER' as const,
};
const self = { id: EMP, role: 'RECRUITER' as const };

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
