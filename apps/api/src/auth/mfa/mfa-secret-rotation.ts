import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { KeyRotationReport } from '../../employees/employee-identity.service.js';
import {
  decryptField,
  encryptField,
  IdentityDecryptError,
  keyIdOf,
  type KeyRing,
} from '../../employees/identity/identity-crypto.js';
import { fieldKeyRing } from '../../employees/identity/identity-keys.js';
import { PrismaService } from '../../prisma/prisma.service.js';

const ROTATE_BATCH = 100;
/** Must match `SECRET_AAD` in `mfa.service.ts`. */
const SECRET_AAD = (userId: string) => `users.mfaSecret.${userId}`;

/**
 * Key rotation for `users.mfaSecretEnc` (T-866c, D-921): the same rules as the identity services'
 * `rotateKeys`, so `identity:rotate` can retire an old key from `FIELD_ENCRYPTION_KEYS` once no
 * secret is left on it. Only the encrypted secret is touched; `mfaLastStep`, `mfaEnabledAt` and
 * every other column stay as they are.
 */
@Injectable()
export class MfaSecretRotation {
  private readonly logger = new Logger(MfaSecretRotation.name);
  private readonly ring: KeyRing;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.ring = fieldKeyRing(config);
  }

  async rotateKeys(batchSize = ROTATE_BATCH): Promise<KeyRotationReport> {
    const writeKeyId = this.ring.writeKeyId;
    const report: KeyRotationReport = {
      writeKeyId,
      rotated: 0,
      skipped: 0,
      failed: 0,
      rowsByKeyId: {},
    };
    const count = (keyId: string) => {
      report.rowsByKeyId[keyId] = (report.rowsByKeyId[keyId] ?? 0) + 1;
    };
    let after: string | undefined;
    for (;;) {
      const rows = await this.prisma.user.findMany({
        where: {
          mfaSecretEnc: { not: null },
          ...(after === undefined ? {} : { id: { gt: after } }),
        },
        orderBy: { id: 'asc' },
        take: batchSize,
        select: { id: true, mfaSecretEnc: true },
      });
      for (const row of rows) {
        const stored = row.mfaSecretEnc;
        if (stored === null) continue;
        const keyId = keyIdOf(stored);
        if (keyId === writeKeyId) {
          count(keyId);
          continue;
        }
        let next: string;
        try {
          const aad = SECRET_AAD(row.id);
          next = encryptField(
            this.ring,
            decryptField(this.ring, stored, aad),
            aad,
          );
        } catch (error) {
          if (!(error instanceof IdentityDecryptError)) throw error;
          report.failed += 1;
          if (keyId !== null) count(keyId);
          this.logger.error(
            `The second-factor secret of user ${row.id} could not be decrypted; it was left as it is.`,
          );
          continue;
        }
        const { count: changed } = await this.prisma.user.updateMany({
          where: { id: row.id, mfaSecretEnc: stored },
          data: { mfaSecretEnc: next },
        });
        if (changed === 1) {
          report.rotated += 1;
          count(writeKeyId);
        } else {
          report.skipped += 1;
          if (keyId !== null) count(keyId);
        }
      }
      if (rows.length < batchSize) return report;
      after = rows[rows.length - 1]?.id;
    }
  }
}
