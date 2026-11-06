-- DropIndex
DROP INDEX "migration_records_entity_externalId_key";

-- AlterTable
ALTER TABLE "migration_records" ADD COLUMN     "releasedAt" TIMESTAMP(3),
ADD COLUMN     "settledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "migration_runs" ADD COLUMN     "undoneAt" TIMESTAMP(3),
ADD COLUMN     "undoneById" TEXT,
ADD COLUMN     "undoneReason" TEXT,
ADD COLUMN     "undoneRows" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "migration_records_entity_externalId_key" ON "migration_records"("entity", "externalId") WHERE ("releasedAt" IS NULL);

-- CreateIndex
CREATE INDEX "migration_runs_undoneById_idx" ON "migration_runs"("undoneById");

-- AddForeignKey
ALTER TABLE "migration_runs" ADD CONSTRAINT "migration_runs_undoneById_fkey" FOREIGN KEY ("undoneById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A link written before undo existed is stamped with its own last write: the link row is created right after the record's
-- last write of the import and was never updated since (T-1031, D-501).
UPDATE "migration_records" SET "settledAt" = "updatedAt";

-- An undone run has when, who, why and how many records, all four; any other run has none (T-1031, D-500).
ALTER TABLE "migration_runs" ADD CONSTRAINT "migration_runs_undone_complete" CHECK (
  ("undoneAt" IS NULL AND "undoneById" IS NULL AND "undoneReason" IS NULL AND "undoneRows" IS NULL)
  OR ("undoneAt" IS NOT NULL AND "undoneById" IS NOT NULL AND char_length("undoneReason") BETWEEN 1 AND 500 AND "undoneRows" >= 0)
);
