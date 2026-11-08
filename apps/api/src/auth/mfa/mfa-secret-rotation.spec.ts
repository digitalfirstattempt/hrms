import { randomBytes } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import {
  decryptField,
  encryptField,
  parseKeyRing,
} from '../../employees/identity/identity-crypto.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { MfaSecretRotation } from './mfa-secret-rotation.js';

const OLD = randomBytes(32).toString('base64');
const NEW = randomBytes(32).toString('base64');
const oldRing = parseKeyRing(`old:${OLD},1:${NEW}`, 'old');
const newRing = parseKeyRing(`old:${OLD},1:${NEW}`, '1');
const aad = (userId: string) => `users.mfaSecret.${userId}`;
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function setup(rows: { id: string; mfaSecretEnc: string | null }[]) {
  const table = rows.map((r) => ({ ...r }));
  const findMany = vi.fn(
    ({ where, take }: { where: { id?: { gt: string } }; take: number }) =>
      Promise.resolve(
        table
          .filter((r) => r.mfaSecretEnc !== null)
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
      where: { id: string; mfaSecretEnc: string };
      data: { mfaSecretEnc: string };
    }) => {
      const t = table.find(
        (r) => r.id === where.id && r.mfaSecretEnc === where.mfaSecretEnc,
      );
      if (t) t.mfaSecretEnc = data.mfaSecretEnc;
      return Promise.resolve({ count: t ? 1 : 0 });
    },
  );
  const config = {
    getOrThrow: (k: string) =>
      ({
        FIELD_ENCRYPTION_KEYS: `old:${OLD},1:${NEW}`,
        FIELD_ENCRYPTION_KEY_ID: '1',
      })[k],
  } as unknown as ConfigService;
  const service = new MfaSecretRotation(
    { user: { findMany, updateMany } } as unknown as PrismaService,
    config,
  );
  return { service, table, updateMany };
}

describe('MfaSecretRotation.rotateKeys', () => {
  it('moves secrets on an old key to the writing key and keeps the secret', async () => {
    const rows = [1, 2, 3].map((n) => ({
      id: id(n),
      mfaSecretEnc: encryptField(oldRing, `SECRET${n}`, aad(id(n))),
    }));
    const { service, table } = setup(rows);
    const report = await service.rotateKeys(2);
    expect(report).toEqual({
      writeKeyId: '1',
      rotated: 3,
      skipped: 0,
      failed: 0,
      rowsByKeyId: { '1': 3 },
    });
    for (const [i, row] of table.entries()) {
      expect(row.mfaSecretEnc?.startsWith('1.')).toBe(true);
      expect(decryptField(newRing, row.mfaSecretEnc!, aad(row.id))).toBe(
        `SECRET${i + 1}`,
      );
    }
  });

  it('leaves writing-key rows alone and ignores people with no secret', async () => {
    const own = encryptField(newRing, 'KEEP', aad(id(1)));
    const { service, updateMany } = setup([
      { id: id(1), mfaSecretEnc: own },
      { id: id(2), mfaSecretEnc: null },
    ]);
    const report = await service.rotateKeys();
    expect(report.rotated).toBe(0);
    expect(report.rowsByKeyId).toEqual({ '1': 1 });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('counts an undecryptable secret as failed and keeps its key id', async () => {
    const { service, table } = setup([
      { id: id(1), mfaSecretEnc: encryptField(oldRing, 'X', aad(id(9))) },
    ]);
    const before = table[0]!.mfaSecretEnc;
    const report = await service.rotateKeys();
    expect(report.failed).toBe(1);
    expect(report.rowsByKeyId).toEqual({ old: 1 });
    expect(table[0]!.mfaSecretEnc).toBe(before);
  });

  it('counts a row changed during the run as skipped', async () => {
    const { service, updateMany } = setup([
      { id: id(1), mfaSecretEnc: encryptField(oldRing, 'X', aad(id(1))) },
    ]);
    updateMany.mockResolvedValueOnce({ count: 0 });
    const report = await service.rotateKeys();
    expect(report.skipped).toBe(1);
    expect(report.rowsByKeyId).toEqual({ old: 1 });
  });
});
