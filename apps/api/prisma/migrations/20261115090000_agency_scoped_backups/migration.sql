-- T-1621 (D-821): a backup is either the whole platform (the operator's) or one agency's rows. Additive; every existing row is PLATFORM.

-- CreateEnum
CREATE TYPE "DataBackupScope" AS ENUM ('PLATFORM', 'AGENCY');

-- AlterTable
ALTER TABLE "data_backups" ADD COLUMN     "scope" "DataBackupScope" NOT NULL DEFAULT 'PLATFORM';

-- DropIndex
DROP INDEX "data_backups_agencyId_idx";

-- CreateIndex
CREATE INDEX "data_backups_agencyId_scope_idx" ON "data_backups"("agencyId", "scope");
