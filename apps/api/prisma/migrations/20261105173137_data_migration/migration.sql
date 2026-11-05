-- CreateEnum
CREATE TYPE "MigrationEntity" AS ENUM ('CLIENT', 'REQUIREMENT', 'CANDIDATE');

-- CreateTable
CREATE TABLE "migration_runs" (
    "id" TEXT NOT NULL,
    "entity" "MigrationEntity" NOT NULL,
    "fileName" TEXT NOT NULL,
    "headers" TEXT[],
    "sourceRows" INTEGER NOT NULL,
    "createdRows" INTEGER NOT NULL,
    "skippedRows" INTEGER NOT NULL,
    "failedRows" INTEGER NOT NULL,
    "outcomes" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "migration_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "migration_records" (
    "id" TEXT NOT NULL,
    "entity" "MigrationEntity" NOT NULL,
    "externalId" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "migration_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "migration_runs_entity_createdAt_idx" ON "migration_runs"("entity", "createdAt");

-- CreateIndex
CREATE INDEX "migration_runs_createdById_idx" ON "migration_runs"("createdById");

-- CreateIndex
CREATE INDEX "migration_records_runId_idx" ON "migration_records"("runId");

-- CreateIndex
CREATE INDEX "migration_records_recordId_idx" ON "migration_records"("recordId");

-- CreateIndex
CREATE UNIQUE INDEX "migration_records_entity_externalId_key" ON "migration_records"("entity", "externalId");

-- AddForeignKey
ALTER TABLE "migration_runs" ADD CONSTRAINT "migration_runs_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "migration_records" ADD CONSTRAINT "migration_records_runId_fkey" FOREIGN KEY ("runId") REFERENCES "migration_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
