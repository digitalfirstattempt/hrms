import type { RetentionClass } from '@fa/shared';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';

/**
 * The rows of each class that are past `days`, as one `WHERE` the count and the delete share, so the number the Owner
 * sees is the number deleted. Age is measured by the database's `now()`, never this process's clock, so a skewed or faked
 * clock can never delete a live row (D-175). A session's age runs from when it ended, a notification's from when it was
 * read, a webhook delivery's from when it finished, a vendor draft's from when it was submitted, discarded or expired, a migration import's row details from when the import started; unread notices, live sessions, unfinished deliveries, open drafts and details already cleared have no age and are never matched.
 *
 * The keep time is the agency's own (T-1500, D-780), so only rows of that agency match: a row reaches its agency through the
 * person it belongs to (`ofAgency`). A sign-in record with no person (an unknown email) belongs to the platform agency.
 */
export function expiredWhere(
  dataClass: RetentionClass,
  days: number,
  agencyId: string,
): { table: Prisma.Sql; where: Prisma.Sql } {
  const cutoff = Prisma.sql`now() - make_interval(days => ${days})`;
  const people = Prisma.sql`SELECT "id" FROM "users" WHERE "agencyId" = ${agencyId}`;
  const ofAgency = (column: string) =>
    Prisma.sql`${Prisma.raw(`"${column}"`)} IN (${people})`;
  switch (dataClass) {
    case 'LOGIN_RECORDS':
      return {
        table: Prisma.raw('"login_records"'),
        where: Prisma.sql`"createdAt" < ${cutoff} AND (${ofAgency('userId')} OR ("userId" IS NULL AND ${agencyId} = ${PLATFORM_AGENCY_ID}))`,
      };
    case 'ENDED_SESSIONS':
      return {
        table: Prisma.raw('"user_sessions"'),
        where: Prisma.sql`("revokedAt" < ${cutoff} OR "expiresAt" < ${cutoff}) AND ${ofAgency('userId')}`,
      };
    case 'READ_NOTIFICATIONS':
      return {
        table: Prisma.raw('"notifications"'),
        where: Prisma.sql`"readAt" IS NOT NULL AND "readAt" < ${cutoff} AND ${ofAgency('userId')}`,
      };
    case 'AUTOMATION_RUNS':
      // T-1001: a run is matched only when every approval it asked for was decided before the cutoff, so an approval pending
      // for months and decided yesterday keeps its run, and an approver never opens a decision whose run is gone.
      return {
        table: Prisma.raw('"automation_runs"'),
        where: Prisma.sql`"createdAt" < ${cutoff} AND "ruleId" IN (SELECT r."id" FROM "automation_rules" r WHERE r."createdById" IN (${people})) AND NOT EXISTS (SELECT 1 FROM "automation_approvals" a WHERE a."runId" = "automation_runs"."id" AND (a."status" = 'PENDING' OR a."decidedAt" IS NULL OR a."decidedAt" >= ${cutoff}))`,
      };
    case 'WEBHOOK_DELIVERIES':
      // T-988: only a finished delivery has an age. `updatedAt` is when it reached DELIVERED or FAILED (nothing writes a finished
      // row again; an Owner's retry turns a FAILED row PENDING first), so PENDING rows, retried or in flight, never match.
      return {
        table: Prisma.raw('"webhook_deliveries"'),
        where: Prisma.sql`"status" IN ('DELIVERED', 'FAILED') AND "updatedAt" < ${cutoff} AND "integrationId" IN (SELECT i."id" FROM "integrations" i WHERE i."createdById" IN (${people}))`,
      };
    case 'VENDOR_ONBOARDING_DRAFTS':
      // T-1190: a draft ends when it is submitted, discarded or (neither) idles past `expiresAt`; the CHECKs forbid both
      // `submittedAt` and `discardedAt`. An open draft's `expiresAt` is in the future, so its end time is never before the cutoff.
      return {
        table: Prisma.raw('"vendor_onboarding_drafts"'),
        where: Prisma.sql`COALESCE("submittedAt", "discardedAt", "expiresAt") < ${cutoff} AND ${ofAgency('ownerId')}`,
      };
    case 'MIGRATION_OUTCOMES':
      // T-1060: a run is matched while it still holds row details. A run whose `outcomes` is `[]` (still importing, or one that stopped
      // before it saved any) has nothing to clear; `<>` is type-safe for any JSON value, where `jsonb_array_length` raises on a scalar or object and keeps its "incomplete" flag; a cleared run is never matched again.
      return {
        table: Prisma.raw('"migration_runs"'),
        where: Prisma.sql`"outcomesPurgedAt" IS NULL AND "outcomes" <> '[]'::jsonb AND "createdAt" < ${cutoff} AND ${ofAgency('createdById')}`,
      };
    case 'SENSITIVE_READS':
      // T-2154 (D-22154b): the read log is append-only, so `purgeClass` lets this delete past the trigger in its own
      // transaction (`APPEND_ONLY_RETENTION_CLASSES`). A read belongs to the agency of the person who made it.
      return {
        table: Prisma.raw('"sensitive_reads"'),
        where: Prisma.sql`"createdAt" < ${cutoff} AND ${ofAgency('actorId')}`,
      };
  }
}

/**
 * Classes whose table is append-only (`APPEND_ONLY_TABLES`, D-22154): the purge transaction sets `fa.audit_log_bypass` to
 * `delete` for itself (`set_config(..., true)`), the one place the API deletes log rows, and only by age.
 */
export const APPEND_ONLY_RETENTION_CLASSES: readonly RetentionClass[] = [
  'SENSITIVE_READS',
];

/** Rows one delete statement removes, so a large backlog is deleted in bounded steps and never in one lock-holding statement. */
export const RETENTION_BATCH = 5000;

/**
 * One bounded purge of expired rows; the caller repeats it until it touches none. An automation run's decided approvals go
 * in the same statement (their foreign key has no cascade) and the answer counts runs only. A migration run is never deleted
 * (its counts, headers and record links stay): only `outcomes` is emptied and `outcomesPurgedAt` set, which takes the row out of
 * `expiredWhere`, so the loop ends.
 */
export function purgeBatch(
  dataClass: RetentionClass,
  days: number,
  agencyId: string,
): Prisma.Sql {
  const { table, where } = expiredWhere(dataClass, days, agencyId);
  if (dataClass === 'AUTOMATION_RUNS') {
    return Prisma.sql`WITH batch AS (SELECT "id" FROM ${table} WHERE ${where} LIMIT ${RETENTION_BATCH}),
      gone AS (DELETE FROM "automation_approvals" WHERE "runId" IN (SELECT "id" FROM batch))
      DELETE FROM ${table} WHERE "id" IN (SELECT "id" FROM batch)`;
  }
  if (dataClass === 'MIGRATION_OUTCOMES') {
    return Prisma.sql`UPDATE ${table} SET "outcomes" = '[]'::jsonb, "outcomesPurgedAt" = now(), "updatedAt" = now() WHERE ctid IN (SELECT ctid FROM ${table} WHERE ${where} LIMIT ${RETENTION_BATCH})`;
  }
  return Prisma.sql`DELETE FROM ${table} WHERE ctid IN (SELECT ctid FROM ${table} WHERE ${where} LIMIT ${RETENTION_BATCH})`;
}
