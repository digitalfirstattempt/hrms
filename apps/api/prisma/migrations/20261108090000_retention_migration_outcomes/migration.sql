-- AlterEnum
ALTER TYPE "RetentionClass" ADD VALUE 'MIGRATION_OUTCOMES';

-- AlterTable
ALTER TABLE "migration_runs" ADD COLUMN "outcomesPurgedAt" TIMESTAMP(3);
