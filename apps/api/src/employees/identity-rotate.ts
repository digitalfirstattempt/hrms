import { pathToFileURL } from 'node:url';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { MfaSecretRotation } from '../auth/mfa/mfa-secret-rotation.js';
import { VendorIdentityService } from '../vendors/vendor-identity.service.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import {
  EmployeeIdentityService,
  type KeyRotationReport,
} from './employee-identity.service.js';

/**
 * Identity key rotation (T-763, D-096): re-encrypts every employee Aadhaar, PAN and bank account
 * value that is not on the writing key (`FIELD_ENCRYPTION_KEY_ID`) and prints how many rows each
 * key id still holds. Run with `pnpm --filter @fa/api identity:rotate`. Safe to run again.
 *
 * It goes through `EmployeeIdentityService`, the only code that touches the crypto, in a Nest
 * context with the API's own config and database modules, so it reads the same env the API does
 * and refuses a bad key ring the same way. It prints counts and key ids only, never a value.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../../.env'],
    }),
    PrismaModule,
  ],
  providers: [
    EmployeeIdentityService,
    VendorIdentityService,
    MfaSecretRotation,
  ],
})
class IdentityRotateModule {}

/** Adds two rotation reports (employees and vendors share one key ring). */
export function mergeReports(
  a: KeyRotationReport,
  b: KeyRotationReport,
): KeyRotationReport {
  const rowsByKeyId = { ...a.rowsByKeyId };
  for (const [keyId, rows] of Object.entries(b.rowsByKeyId)) {
    rowsByKeyId[keyId] = (rowsByKeyId[keyId] ?? 0) + rows;
  }
  return {
    writeKeyId: a.writeKeyId,
    rotated: a.rotated + b.rotated,
    skipped: a.skipped + b.skipped,
    failed: a.failed + b.failed,
    rowsByKeyId,
  };
}

/** True when every value is on the writing key: the old keys can leave `FIELD_ENCRYPTION_KEYS`. */
export function rotationComplete(report: KeyRotationReport): boolean {
  return (
    report.failed === 0 &&
    report.skipped === 0 &&
    Object.entries(report.rowsByKeyId).every(
      ([keyId, rows]) => keyId === report.writeKeyId || rows === 0,
    )
  );
}

/** The report as printed lines: what was done, then rows per key id, then what to do next. */
export function formatRotationReport(report: KeyRotationReport): string[] {
  const keyIds = Object.keys(report.rowsByKeyId).sort();
  const lines = [
    `Writing key: ${report.writeKeyId}`,
    `Re-encrypted ${report.rotated} value(s); ${report.skipped} row(s) changed during the run and were skipped; ${report.failed} value(s) could not be decrypted.`,
    'Rows left per key id:',
    ...(keyIds.length === 0
      ? ['  (no stored values)']
      : keyIds.map(
          (keyId) =>
            `  ${keyId}: ${report.rowsByKeyId[keyId]}${keyId === report.writeKeyId ? ' (writing key)' : ''}`,
        )),
  ];
  if (rotationComplete(report)) {
    lines.push(
      'Done: every value is on the writing key. Keys other than it can be removed from FIELD_ENCRYPTION_KEYS.',
    );
  } else {
    lines.push(
      report.failed > 0
        ? 'Not done: some values could not be decrypted (see the errors above). Keep their keys in FIELD_ENCRYPTION_KEYS and fix them before removing any key.'
        : 'Not done: run the command again. Keep the old keys in FIELD_ENCRYPTION_KEYS until no row is left on them.',
    );
  }
  return lines;
}

async function main() {
  const app = await NestFactory.createApplicationContext(IdentityRotateModule, {
    logger: ['error', 'warn'],
  });
  try {
    const report = mergeReports(
      mergeReports(
        await app.get(EmployeeIdentityService).rotateKeys(),
        await app.get(VendorIdentityService).rotateKeys(),
      ),
      await app.get(MfaSecretRotation).rotateKeys(),
    );
    for (const line of formatRotationReport(report)) console.log(line);
    if (!rotationComplete(report)) process.exitCode = 1;
  } finally {
    await app.close();
  }
}

// Run only when executed directly (`pnpm identity:rotate`), not when a test imports the helpers.
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main();
}
