import type { SensitiveReadKind } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';

/** Whose data a read opened: exactly one (CHECK `sensitive_reads_subject_check`). */
export type SensitiveReadSubject =
  { candidateId: string } | { employeeId: string } | { vendorId: string };

/**
 * Writes the `sensitive_reads` row of one read of personal or pay data (T-2154, NEW-058, D-22154b). The service calls it
 * after the read found the row in the caller's scope and before it answers, so a read the client received is always
 * recorded and a refused one (404, 403) never is. The row is append-only and is the Audit Center source `sensitive-read`.
 * Never put the value read into it.
 */
export async function recordSensitiveRead(
  db: Pick<PrismaService, 'sensitiveRead'>,
  actorId: string,
  kind: Exclude<SensitiveReadKind, 'AUDIT_EXPORT'>,
  subject: SensitiveReadSubject,
  recordId: string | null = null,
): Promise<void> {
  await db.sensitiveRead.create({
    data: { kind, actorId, recordId, ...subject },
  });
}
