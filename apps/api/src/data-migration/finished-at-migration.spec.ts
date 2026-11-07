import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// T-1401, D-865: the backfill must not stamp a run that wrote no counts (it died mid-import or is still running).
describe('migration_run_finished_at backfill', () => {
  const sql = readFileSync(
    join(
      process.cwd(),
      'prisma/migrations/20261117040000_migration_run_finished_at/migration.sql',
    ),
    'utf8',
  );

  it('stamps only runs whose counts were written', () => {
    const update = sql
      .split('\n')
      .find((l) => l.startsWith('UPDATE "migration_runs"'));
    expect(update).toBe(
      'UPDATE "migration_runs" SET "finishedAt" = "updatedAt" WHERE "createdRows" + "skippedRows" + "failedRows" > 0;',
    );
  });
});
