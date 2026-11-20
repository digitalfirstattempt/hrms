import { randomUUID } from 'node:crypto';
import type { SensitiveListReadKind, SensitiveReadKind } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';

/**
 * Whose data a read opened: exactly one (CHECK `sensitive_reads_subject_check`). A job applicant's resume has no candidate
 * yet, so its row keeps the application's id in `recordId` and no subject. A client agreement download names the client
 * (T-2211f, D-22211f).
 */
export type SensitiveReadSubject =
  | { candidateId: string }
  | { employeeId: string }
  | { vendorId: string }
  | { clientId: string }
  | { jobApplicationId: string };

/** A second profile read of the same candidate by the same person within this many minutes writes no row (D-22154b). */
export const PROFILE_READ_WINDOW_MINUTES = 10;

/**
 * Writes the `sensitive_reads` row of one read of personal or pay data (T-2154, NEW-058, D-22154b). The service calls it
 * after the read found the row in the caller's scope and before it answers, so a read the client received is always
 * recorded and a refused one (404, 403) never is. The row is append-only and is the Audit Center source `sensitive-read`.
 * Never put the value read into it.
 */
export async function recordSensitiveRead(
  db: Pick<PrismaService, 'sensitiveRead'>,
  actorId: string,
  kind: Exclude<
    SensitiveReadKind,
    'AUDIT_EXPORT' | 'CANDIDATE_PROFILE' | SensitiveListReadKind
  >,
  subject: SensitiveReadSubject,
  recordId: string | null = null,
): Promise<void> {
  const data =
    'jobApplicationId' in subject
      ? { kind, actorId, recordId: subject.jobApplicationId }
      : { kind, actorId, recordId, ...subject };
  await db.sensitiveRead.create({ data });
}

/**
 * The `CANDIDATE_PROFILE` read (D-22154b). The candidate screen asks for the profile again on window focus and after every
 * edit, so a row is written only when the same person has no profile read of the same candidate in the last
 * `PROFILE_READ_WINDOW_MINUTES` (the database's clock): the trail says who opened whom and when, not how often a tab refetched.
 */
export async function recordCandidateProfileRead(
  db: Pick<PrismaService, '$executeRaw'>,
  actorId: string,
  candidateId: string,
): Promise<void> {
  await db.$executeRaw`INSERT INTO "sensitive_reads" ("id", "kind", "actorId", "candidateId")
    SELECT ${randomUUID()}::text, 'CANDIDATE_PROFILE'::"SensitiveReadKind", ${actorId}::text, ${candidateId}::text
    WHERE NOT EXISTS (SELECT 1 FROM "sensitive_reads" WHERE "actorId" = ${actorId} AND "candidateId" = ${candidateId}
      AND "kind" = 'CANDIDATE_PROFILE' AND "createdAt" > now() - make_interval(mins => ${PROFILE_READ_WINDOW_MINUTES}))`;
}

/**
 * The filters of a list or export read as stored (T-2211, D-22211): the validated query's keys that have a value, in
 * name order. Search text is kept (it says what was looked for); a value the answer carried never is.
 */
export function readFilters(
  query: object,
): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  const keys = Object.keys(query).sort((a, b) => a.localeCompare(b));
  for (const key of keys) {
    const value: unknown = Reflect.get(query, key);
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      out[key] = value;
    }
  }
  return out;
}

/**
 * The `sensitive_reads` row of one list or export read of many people's pay (T-2211, D-22211): one row with how many
 * people the answer carried (`rowCount`) and the filters it was asked with, never a row per person and never a value.
 * Called after the scoped read and before the answer, like `recordSensitiveRead`, so a refused read writes nothing.
 */
export async function recordSensitiveListRead(
  db: Pick<PrismaService, 'sensitiveRead'>,
  actorId: string,
  kind: SensitiveListReadKind,
  rowCount: number,
  query: object,
): Promise<void> {
  await db.sensitiveRead.create({
    data: { kind, actorId, rowCount, filters: readFilters(query) },
  });
}
