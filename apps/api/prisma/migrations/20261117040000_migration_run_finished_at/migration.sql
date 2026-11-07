-- AlterTable
ALTER TABLE "migration_runs" ADD COLUMN "finishedAt" TIMESTAMP(3);

-- Only runs whose counts were written are stamped: the import wrote its counts last, so its updatedAt is when it finished (T-1401, D-865). A run with all-zero counts died before writing them or is still importing; it stays null and undo keeps refusing it.
UPDATE "migration_runs" SET "finishedAt" = "updatedAt" WHERE "createdRows" + "skippedRows" + "failedRows" > 0;
