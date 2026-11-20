import type { Role } from "./roles.js";

/**
 * The operational data the app deletes by age (T-869, F-136, D-207). Prisma enum `RetentionClass`.
 * Business records (candidates, clients, invoices, payroll ...) are never on this list: they are archived, not deleted.
 */
export const RETENTION_CLASSES = ["LOGIN_RECORDS", "ENDED_SESSIONS", "READ_NOTIFICATIONS", "AUTOMATION_RUNS", "WEBHOOK_DELIVERIES", "VENDOR_ONBOARDING_DRAFTS", "MIGRATION_OUTCOMES", "SENSITIVE_READS"] as const;
export type RetentionClass = (typeof RETENTION_CLASSES)[number];

export const RETENTION_CLASS_LABEL: Record<RetentionClass, string> = {
  LOGIN_RECORDS: "Sign-in records",
  ENDED_SESSIONS: "Ended device sessions",
  READ_NOTIFICATIONS: "Read notifications",
  AUTOMATION_RUNS: "Automation run log",
  WEBHOOK_DELIVERIES: "Webhook delivery log",
  VENDOR_ONBOARDING_DRAFTS: "Ended vendor drafts",
  MIGRATION_OUTCOMES: "Data migration imports (details cleared)",
  SENSITIVE_READS: "Sensitive data read log",
};

export const RETENTION_CLASS_DESCRIPTION: Record<RetentionClass, string> = {
  LOGIN_RECORDS: "Each attempt to sign in: who, when, from where and whether it worked.",
  ENDED_SESSIONS: "Devices that were signed out or whose sign-in expired.",
  READ_NOTIFICATIONS: "Bell notices a person has opened. Unread notices are never deleted.",
  AUTOMATION_RUNS: "Each time a workflow rule ran, with the approvals it asked for. A run with an approval still waiting is never deleted.",
  WEBHOOK_DELIVERIES: "Each webhook sent to an outside system, with its result. Only deliveries that were delivered or have failed for good are deleted; one still waiting to be sent or retried never is.",
  VENDOR_ONBOARDING_DRAFTS: "Add-vendor drafts that were submitted, discarded or expired. A draft that is still open is never deleted, and a submitted draft's vendor is kept.",
  MIGRATION_OUTCOMES: "The result of each row of a data migration import, and the failed rows' own cells. Only these details are cleared: the import's counts, its links to the new records and its undo stay.",
  SENSITIVE_READS: "Each time someone opened a candidate profile, downloaded a resume, KYC document, agreement or offer letter, or viewed a salary or payslip, and each audit log export. Only the record of the read is deleted, never the data that was read.",
};

/**
 * What a purge does to a class and what it counts: every class deletes rows except `MIGRATION_OUTCOMES`, which clears the
 * row details of an import and keeps the import (T-1060, D-560). The one source of the verb the Settings page, the toast and the
 * Audit Center print.
 */
export const RETENTION_CLASS_ACTION = {
  LOGIN_RECORDS: { verb: "deleted", unit: "row" },
  ENDED_SESSIONS: { verb: "deleted", unit: "row" },
  READ_NOTIFICATIONS: { verb: "deleted", unit: "row" },
  AUTOMATION_RUNS: { verb: "deleted", unit: "row" },
  WEBHOOK_DELIVERIES: { verb: "deleted", unit: "row" },
  VENDOR_ONBOARDING_DRAFTS: { verb: "deleted", unit: "row" },
  MIGRATION_OUTCOMES: { verb: "cleared", unit: "import" },
  SENSITIVE_READS: { verb: "deleted", unit: "row" },
} as const satisfies Record<RetentionClass, { verb: "deleted" | "cleared"; unit: "row" | "import" }>;

/** "3 rows deleted", "1 import cleared": what a purge did to `count` items of the class. */
export function retentionCountPhrase(dataClass: RetentionClass, count: number): string {
  const { verb, unit } = RETENTION_CLASS_ACTION[dataClass];
  return `${count} ${count === 1 ? unit : `${unit}s`} ${verb}`;
}

/** The sentence after a purge: the counts of every class that did something, grouped by what was done ("5 rows deleted, 2 imports cleared."), or null when nothing was. */
export function retentionPurgedSentence(done: readonly { dataClass: RetentionClass; deleted: number }[]): string | null {
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const { dataClass } of done) {
    const { verb, unit } = RETENTION_CLASS_ACTION[dataClass];
    const key = `${verb}:${unit}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const total = done.reduce((sum, item) => {
      const a = RETENTION_CLASS_ACTION[item.dataClass];
      return a.verb === verb && a.unit === unit ? sum + item.deleted : sum;
    }, 0);
    if (total > 0) parts.push(retentionCountPhrase(dataClass, total));
  }
  return parts.length === 0 ? null : `${parts.join(", ")}.`;
}

/** How long a class is kept, in days, when the Owner has not set a policy. `days` is the age counted from when the row was written (a session: from when it ended; a notification: from when it was read; a webhook delivery: from when it was delivered or failed for good; a vendor draft: from when it was submitted, discarded or expired; a migration import's row details: from when the import started). */
export const RETENTION_DEFAULT_DAYS: Record<RetentionClass, number> = {
  LOGIN_RECORDS: 90,
  ENDED_SESSIONS: 30,
  READ_NOTIFICATIONS: 180,
  AUTOMATION_RUNS: 180,
  WEBHOOK_DELIVERIES: 90,
  VENDOR_ONBOARDING_DRAFTS: 90,
  MIGRATION_OUTCOMES: 90,
  SENSITIVE_READS: 365,
};

/** The shortest keep time per class: a sign-in record under 30 days, or a read log under 180, would leave no trail for a security review. */
export const RETENTION_MIN_DAYS: Record<RetentionClass, number> = {
  LOGIN_RECORDS: 30,
  ENDED_SESSIONS: 7,
  READ_NOTIFICATIONS: 30,
  AUTOMATION_RUNS: 30,
  WEBHOOK_DELIVERIES: 7,
  VENDOR_ONBOARDING_DRAFTS: 7,
  MIGRATION_OUTCOMES: 7,
  SENSITIVE_READS: 180,
};

export const RETENTION_MAX_DAYS = 3650;

/** Who reads and changes the retention policies and runs a purge: the Owner only (the `settings` Owner sections and the API's `@Roles` read this). */
export const RETENTION_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canManageRetention(role: Role): boolean {
  return RETENTION_ROLES.some((r) => r === role);
}

/** What started a purge: the hourly job, or the Owner pressing "Delete expired data now". Prisma enum `RetentionTrigger`. */
export const RETENTION_TRIGGERS = ["AUTO", "MANUAL"] as const;
export type RetentionTrigger = (typeof RETENTION_TRIGGERS)[number];

export const RETENTION_TRIGGER_LABEL: Record<RetentionTrigger, string> = {
  AUTO: "Automatic",
  MANUAL: "Owner",
};

/** The sentence the API answers 400 with, or null when `days` is a valid keep time for the class. */
export function retentionDaysError(dataClass: RetentionClass, days: unknown): string | null {
  const min = RETENTION_MIN_DAYS[dataClass];
  if (typeof days !== "number" || !Number.isInteger(days) || days < min || days > RETENTION_MAX_DAYS) {
    return `Keep ${RETENTION_CLASS_LABEL[dataClass].toLowerCase()} for a whole number of days from ${min} to ${RETENTION_MAX_DAYS}.`;
  }
  return null;
}

export function isRetentionClass(value: string): value is RetentionClass {
  return RETENTION_CLASSES.some((c) => c === value);
}
