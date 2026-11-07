-- AlterTable
ALTER TABLE "migration_runs" ADD COLUMN "finishedAt" TIMESTAMP(3);

-- Runs that exist already ended: the import wrote its counts last, so its own updatedAt is when it finished (T-1401, D-865).
UPDATE "migration_runs" SET "finishedAt" = "updatedAt";
