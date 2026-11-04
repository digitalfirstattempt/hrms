-- CreateEnum
CREATE TYPE "DataBackupStatus" AS ENUM ('RUNNING', 'DONE', 'FAILED');

-- CreateEnum
CREATE TYPE "RestoreTestResult" AS ENUM ('PASSED', 'FAILED');

-- CreateTable
CREATE TABLE "data_export_events" (
    "id" TEXT NOT NULL,
    "dataset" TEXT NOT NULL,
    "fromDay" DATE NOT NULL,
    "toDay" DATE NOT NULL,
    "rowCount" INTEGER NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "data_export_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_backups" (
    "id" TEXT NOT NULL,
    "status" "DataBackupStatus" NOT NULL,
    "fileName" TEXT,
    "sizeBytes" INTEGER,
    "sha256" TEXT,
    "tableCount" INTEGER,
    "rowCount" INTEGER,
    "tables" JSONB,
    "error" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "data_backups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "restore_tests" (
    "id" TEXT NOT NULL,
    "backupId" TEXT NOT NULL,
    "result" "RestoreTestResult" NOT NULL,
    "tablesChecked" INTEGER NOT NULL,
    "rowsRestored" INTEGER NOT NULL,
    "problems" TEXT[],
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "restore_tests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "data_export_events_createdAt_idx" ON "data_export_events"("createdAt");

-- CreateIndex
CREATE INDEX "data_export_events_createdById_idx" ON "data_export_events"("createdById");

-- CreateIndex
CREATE INDEX "data_backups_createdAt_idx" ON "data_backups"("createdAt");

-- CreateIndex
CREATE INDEX "data_backups_createdById_idx" ON "data_backups"("createdById");

-- CreateIndex
CREATE INDEX "restore_tests_backupId_createdAt_idx" ON "restore_tests"("backupId", "createdAt");

-- CreateIndex
CREATE INDEX "restore_tests_createdAt_idx" ON "restore_tests"("createdAt");

-- CreateIndex
CREATE INDEX "restore_tests_createdById_idx" ON "restore_tests"("createdById");

-- AddForeignKey
ALTER TABLE "data_export_events" ADD CONSTRAINT "data_export_events_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_backups" ADD CONSTRAINT "data_backups_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "restore_tests" ADD CONSTRAINT "restore_tests_backupId_fkey" FOREIGN KEY ("backupId") REFERENCES "data_backups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "restore_tests" ADD CONSTRAINT "restore_tests_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A finished backup has its file, hash and manifest; a bulk export covers a real window and a non-negative count (T-868, D-265).
ALTER TABLE "data_backups" ADD CONSTRAINT "data_backups_done_has_file" CHECK ("status" <> 'DONE' OR ("fileName" IS NOT NULL AND "sha256" IS NOT NULL AND "tables" IS NOT NULL AND "sizeBytes" IS NOT NULL AND "rowCount" IS NOT NULL AND "tableCount" IS NOT NULL));
ALTER TABLE "data_export_events" ADD CONSTRAINT "data_export_events_window" CHECK ("fromDay" <= "toDay" AND "rowCount" >= 0);
ALTER TABLE "restore_tests" ADD CONSTRAINT "restore_tests_counts" CHECK ("tablesChecked" >= 0 AND "rowsRestored" >= 0);
