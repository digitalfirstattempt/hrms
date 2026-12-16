import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DATA_BACKUP_STALE_MINUTES,
  type DataBackupScope,
  type DataBackupStatus,
} from '@fa/shared';
import { isPlatformOperator } from '../common/agency.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { PaginationQuery, pageArgs } from '../common/pagination.query.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  RestoreTestDone,
  fileSha256,
  restoreInScratch,
  writeBackup,
  type TableManifest,
} from './backup-file.js';
import type {
  DataBackupPage,
  DataBackupResponse,
  RestoreTestPage,
  RestoreTestResponse,
} from './dto/data-recovery.response.js';
import { LimitsService } from '../limits/limits.service.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId' | 'platformAdmin'>;

const PLATFORM = 'PLATFORM' satisfies DataBackupScope;
const AGENCY = 'AGENCY' satisfies DataBackupScope;

const PLATFORM_ONLY =
  'Backups copy the whole platform, so only the platform operator can take and test them.';

const LONG_TRANSACTION = {
  isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  timeout: 600_000,
  maxWait: 10_000,
} as const;

const BACKUP_SELECT = {
  id: true,
  status: true,
  fileName: true,
  sizeBytes: true,
  tableCount: true,
  rowCount: true,
  error: true,
  createdAt: true,
  finishedAt: true,
  createdBy: { select: { name: true } },
  tests: {
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: 1,
    select: { result: true, createdAt: true },
  },
} satisfies Prisma.DataBackupSelect;

type BackupRow = Prisma.DataBackupGetPayload<{ select: typeof BACKUP_SELECT }>;

function backupResponse(row: BackupRow): DataBackupResponse {
  const [test] = row.tests;
  return {
    id: row.id,
    status: row.status,
    fileName: row.fileName,
    sizeBytes: row.sizeBytes,
    tableCount: row.tableCount,
    rowCount: row.rowCount,
    error: row.error,
    byName: row.createdBy.name,
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    lastTest: test
      ? { result: test.result, at: test.createdAt.toISOString() }
      : null,
  };
}

/**
 * Backups and restore tests (T-868, F-135, D-265, D-266). A backup is a snapshot of every table of every agency, so it is a
 * platform operation (T-1500, D-781): only the platform operator (`isPlatformOperator`) lists, takes and tests one, and the
 * rows carry the operator's agency. An agency's own data leaves through its exports (`DataExportsService`), which are scoped.
 * The operator starts a backup: every table is read under one
 * repeatable-read snapshot into a gzip file in `BACKUP_DIR` (`backup-file.ts`) and a `data_backups` row keeps its size,
 * SHA-256 and a per-table manifest. The file never leaves the server through the API. A restore test reads that file back
 * into scratch tables of a transaction that is always rolled back, then compares each table with the manifest.
 *
 * Agency backups (T-1621, D-821): any agency's Owner takes and restore-tests a backup of only their own agency (`scope` AGENCY,
 * `writeBackup` filters every table through its agency), listed and tested by the caller's agency alone. The restore test also
 * checks that no row of another agency came back.
 */
@Injectable()
export class DataBackupsService {
  private readonly logger = new Logger(DataBackupsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly limits: LimitsService,
  ) {}

  async list(
    caller: Caller,
    query: PaginationQuery,
    scope: DataBackupScope = PLATFORM,
  ): Promise<DataBackupPage> {
    this.assertScope(caller, scope);
    const where = { agencyId: caller.agencyId, scope };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.dataBackup.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        select: BACKUP_SELECT,
        ...pageArgs(query),
      }),
      this.prisma.dataBackup.count({ where }),
    ]);
    return {
      items: rows.map(backupResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Takes a backup now. 409 while another is running. A run that fails is returned as a FAILED row with a sentence, not a 500. */
  async run(
    caller: Caller,
    scope: DataBackupScope = PLATFORM,
  ): Promise<DataBackupResponse> {
    this.assertScope(caller, scope);
    // Read the setting first: a missing one must fail before a RUNNING row is written, or that row blocks every backup
    // of the scope with a 409 until the stale window passes.
    const dir = this.config.getOrThrow<string>('BACKUP_DIR');
    const started = await this.prisma.$transaction(async (tx) => {
      const lockKey =
        scope === AGENCY ? `data_backup:${caller.agencyId}` : 'data_backup';
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
      const since = new Date(Date.now() - DATA_BACKUP_STALE_MINUTES * 60_000);
      const running = await tx.dataBackup.findFirst({
        where: {
          ...(scope === AGENCY
            ? { agencyId: caller.agencyId, scope }
            : { scope }),
          status: 'RUNNING' satisfies DataBackupStatus,
          createdAt: { gt: since },
        },
        select: { id: true },
      });
      if (running) {
        throw new ConflictException(
          'A backup is already running. Wait for it to finish.',
        );
      }
      // The size is known only once the file is written: a full agency cannot start one, and the finished size counts
      // from then on (T-1572, D-836).
      // Platform backups cover every agency and are not agency storage.
      if (scope === AGENCY) {
        await this.limits.assertWithin(tx, caller.agencyId, 'STORAGE_BYTES', 1);
      }
      return tx.dataBackup.create({
        data: {
          status: 'RUNNING',
          scope,
          agencyId: caller.agencyId,
          createdById: caller.id,
        },
        select: { id: true },
      });
    });

    const fileName = `backup-${new Date().toISOString().replaceAll(':', '-')}-${started.id.slice(0, 8)}.ndjson.gz`;
    const path = join(dir, fileName);
    const partial = `${path}.part`;
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const manifest = await this.prisma.$transaction(
        (tx) =>
          writeBackup(
            tx,
            partial,
            scope === AGENCY ? caller.agencyId : undefined,
          ),
        LONG_TRANSACTION,
      );
      await rename(partial, path);
      const [sha256, { size }] = await Promise.all([
        fileSha256(path),
        stat(path),
      ]);
      await this.prisma.dataBackup.update({
        where: { id: started.id },
        data: {
          status: 'DONE',
          fileName,
          sizeBytes: size,
          sha256,
          tableCount: manifest.length,
          rowCount: manifest.reduce((sum, t) => sum + t.rows, 0),
          tables: manifest,
          finishedAt: new Date(),
        },
      });
    } catch (error) {
      this.logger.error(
        `Backup ${started.id} failed`,
        error instanceof Error ? error.stack : String(error),
      );
      // The file may already be renamed when a later step fails: a FAILED row has no file, so none is left to count.
      // Cleanup is best effort: a failing step is logged by error name and never hides the original error.
      const removed = await Promise.allSettled([
        rm(partial, { force: true }),
        rm(path, { force: true }),
      ]);
      for (const one of removed) {
        if (one.status === 'rejected') {
          this.logger.error(
            `Backup ${started.id} cleanup failed: ${errorName(one.reason)}`,
          );
        }
      }
      try {
        await this.prisma.dataBackup.update({
          where: { id: started.id },
          data: {
            status: 'FAILED',
            error:
              'The backup could not be written. The server log has the reason.',
            finishedAt: new Date(),
          },
        });
      } catch (updateError) {
        this.logger.error(
          `Backup ${started.id} could not be marked FAILED: ${errorName(updateError)}`,
        );
        throw error;
      }
    }
    return this.one(started.id);
  }

  async tests(
    caller: Caller,
    query: PaginationQuery,
    scope: DataBackupScope = PLATFORM,
  ): Promise<RestoreTestPage> {
    this.assertScope(caller, scope);
    const where = { backup: { agencyId: caller.agencyId, scope } };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.restoreTest.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        select: {
          id: true,
          backupId: true,
          result: true,
          tablesChecked: true,
          rowsRestored: true,
          problems: true,
          createdAt: true,
          backup: { select: { createdAt: true } },
          createdBy: { select: { name: true } },
        },
        ...pageArgs(query),
      }),
      this.prisma.restoreTest.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        backupId: r.backupId,
        backupCreatedAt: r.backup.createdAt.toISOString(),
        result: r.result,
        tablesChecked: r.tablesChecked,
        rowsRestored: r.rowsRestored,
        problems: r.problems,
        byName: r.createdBy.name,
        createdAt: r.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Restore-tests one finished backup. 404 for an unknown id, 409 for a backup that is not finished. A bad file is a FAILED test, not an error. */
  async test(
    caller: Caller,
    backupId: string,
    scope: DataBackupScope = PLATFORM,
  ): Promise<RestoreTestResponse> {
    this.assertScope(caller, scope);
    const backup = await this.prisma.dataBackup.findFirst({
      where: { id: backupId, agencyId: caller.agencyId, scope },
      select: {
        id: true,
        status: true,
        fileName: true,
        sha256: true,
        tables: true,
        createdAt: true,
      },
    });
    if (!backup) throw new NotFoundException('There is no such backup.');
    if (backup.status !== 'DONE' || !backup.fileName || !backup.sha256) {
      throw new ConflictException('Only a finished backup can be tested.');
    }
    const hasManifest = Array.isArray(backup.tables);
    const manifest = hasManifest ? (backup.tables as TableManifest[]) : [];
    const path = join(
      this.config.getOrThrow<string>('BACKUP_DIR'),
      backup.fileName,
    );

    let rowsRestored = 0;
    let problems: string[] = [];
    const sha = await fileSha256(path).catch(() => null);
    if (sha === null) {
      problems = ['The backup file is missing from the backup folder.'];
    } else if (sha !== backup.sha256) {
      problems = [
        'The backup file has changed since it was written: its hash differs.',
      ];
    } else if (!hasManifest) {
      problems = ['The backup has no table list to check the file against.'];
    } else {
      try {
        await this.prisma.$transaction(
          (tx) =>
            restoreInScratch(
              tx,
              path,
              manifest,
              scope === AGENCY ? caller.agencyId : undefined,
            ),
          LONG_TRANSACTION,
        );
      } catch (error) {
        if (error instanceof RestoreTestDone) {
          rowsRestored = error.rowsRestored;
          problems = error.problems;
        } else {
          this.logger.error(
            `Restore test of ${backup.id} failed`,
            error instanceof Error ? error.stack : String(error),
          );
          problems = [
            'The file could not be read back. The server log has the reason.',
          ];
        }
      }
    }
    const test = await this.prisma.restoreTest.create({
      data: {
        backupId: backup.id,
        result: problems.length === 0 ? 'PASSED' : 'FAILED',
        tablesChecked: manifest.length,
        rowsRestored,
        problems,
        createdById: caller.id,
      },
      select: {
        id: true,
        backupId: true,
        result: true,
        tablesChecked: true,
        rowsRestored: true,
        problems: true,
        createdAt: true,
        createdBy: { select: { name: true } },
      },
    });
    return {
      id: test.id,
      backupId: test.backupId,
      backupCreatedAt: backup.createdAt.toISOString(),
      result: test.result,
      tablesChecked: test.tablesChecked,
      rowsRestored: test.rowsRestored,
      problems: test.problems,
      byName: test.createdBy.name,
      createdAt: test.createdAt.toISOString(),
    };
  }

  /** A platform backup is the operator's; an agency backup is any Owner's, always of their own agency (T-1621, D-821). */
  private assertScope(caller: Caller, scope: DataBackupScope): void {
    if (scope === PLATFORM && !isPlatformOperator(caller))
      throw new ForbiddenException(PLATFORM_ONLY);
  }

  private async one(id: string): Promise<DataBackupResponse> {
    return backupResponse(
      await this.prisma.dataBackup.findUniqueOrThrow({
        where: { id },
        select: BACKUP_SELECT,
      }),
    );
  }
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown';
}
