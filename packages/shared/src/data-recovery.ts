import type { Role } from "./roles.js";

/** Who exports data in bulk, takes a backup and runs a restore test: the Owner only (T-868, F-135, D-264). The API's `@Roles` and the Settings section read this. */
export const DATA_RECOVERY_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canManageDataRecovery(role: Role): boolean {
  return DATA_RECOVERY_ROLES.some((r) => r === role);
}

/** The most rows one export file holds. A bigger match is refused with a sentence, never cut short (D-264). */
export const DATA_EXPORT_MAX_ROWS = 200_000;

/** The export covers every day by default: the first day a window can start on. */
export const DATA_EXPORT_FIRST_DAY = "2000-01-01";

/** Where a backup run is. Prisma enum `DataBackupStatus`. A backup that is `RUNNING` for over `DATA_BACKUP_STALE_MINUTES` is treated as dead and no longer blocks a new one. */
export const DATA_BACKUP_STATUSES = ["RUNNING", "DONE", "FAILED"] as const;
export type DataBackupStatus = (typeof DATA_BACKUP_STATUSES)[number];
export const DATA_BACKUP_STATUS_LABEL: Record<DataBackupStatus, string> = { RUNNING: "Running", DONE: "Done", FAILED: "Failed" };
export const DATA_BACKUP_STALE_MINUTES = 30;

/** What a backup holds. Prisma enum `DataBackupScope`: every agency (the platform operator's) or one agency's own rows (T-1621, D-821). */
export const DATA_BACKUP_SCOPES = ["PLATFORM", "AGENCY"] as const;
export type DataBackupScope = (typeof DATA_BACKUP_SCOPES)[number];

/** The result of a restore test. Prisma enum `RestoreTestResult`. */
export const RESTORE_TEST_RESULTS = ["PASSED", "FAILED"] as const;
export type RestoreTestResult = (typeof RESTORE_TEST_RESULTS)[number];
export const RESTORE_TEST_RESULT_LABEL: Record<RestoreTestResult, string> = { PASSED: "Passed", FAILED: "Failed" };
